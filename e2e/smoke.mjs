import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const packaged = new URL('../.acde/backend/src/server.js', import.meta.url)
const { default: app } = await import(existsSync(packaged) ? packaged.href : '../src/server.js')
const sample = new URL('../public/sample.mp4', import.meta.url)
const ffprobe = existsSync(packaged) ? '../.acde/web/vendor/ffprobe' : '../public/vendor/ffprobe'

const request = (path, options) => app.fetch(new Request('http://acde.local' + path, options))
const post = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
async function json(path, options) {
  const response = await request(path, options)
  assert.ok(response.ok, await response.clone().text())
  return response.json()
}

const reopen = process.argv[2] === 'reopen'
const workspace = await json('/api/workspace')
let input
if (reopen) {
  assert.equal(workspace.format, 'mp4')
  assert.equal(workspace.source.label, '验收样例.mp4')
  assert.equal(workspace.results.length, 3)
  for (const { id, ext } of workspace.results) {
    const previous = await request('/api/output/' + id + '/' + ext)
    assert.equal(previous.status, 200)
    assert.ok((await previous.arrayBuffer()).byteLength > 0)
  }
  input = await json('/api/inspect?id=' + workspace.source.id)
  console.log('The source, format setting and all three outputs survived a backend restart.')
} else {
  assert.equal(workspace.format, 'mov')
  input = await json('/api/source?name=' + encodeURIComponent('验收样例.mp4'), { method: 'POST', body: Bun.file(sample) })
  assert.equal(input.videoCodec, 'h264')
  await json('/api/format', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"format":"mp4"}',
  })
}
const fixture = input
assert.ok(fixture.duration > 3 && fixture.width > 0 && fixture.videoCodec)
assert.equal(fixture.audioCodec, 'aac')
const clipEndpoint = '/api/clips?id=' + input.id
const ranges = [
  { name: '开场', start: 0, end: 1 },
  { name: '转场', start: 2, end: 4 },
]
if (!reopen) {
  for (const range of ranges) await json(clipEndpoint, post(range))
  assert.equal((await request(clipEndpoint, post({ name: '无效', start: 4, end: 7 }))).status, 422)
}
const clips = (await json(clipEndpoint)).items
assert.deepEqual(clips.map(({ name, start, end }) => ({ name, start, end })), ranges)
const preview = await request('/api/source-preview?id=' + input.id, { headers: { Range: 'bytes=0-127' } })
assert.equal(preview.status, 206)
assert.equal((await preview.arrayBuffer()).byteLength, 128)
const invalidTarget = await request('/api/jobs', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ mode: 'convert', format: 'mov', sourceId: 'sample', targetMB: 0.01 }),
})
assert.equal(invalidTarget.status, 422)
assert.match((await invalidTarget.json()).error, /目标体积太小/)

for (const operation of [
  { mode: 'convert', format: 'mov', sourceId: 'sample', ...(reopen ? { targetMB: 0.2 } : {}) },
  { mode: 'trim', start: 1, end: 3, sourceId: input.id },
  { mode: 'audio', sourceId: input.id },
  ...(reopen ? clips.map(({ id }) => ({ mode: 'trim', sourceId: input.id, clipId: id })) : []),
]) {
  const { id, ext } = await json('/api/jobs', post(operation))
  let job
  const progress = new Set()
  for (let attempt = 0; attempt < 180; attempt++) {
    job = await json('/api/job/' + id)
    assert.notEqual(job.state, 'error', job.error)
    if (job.state === 'done') break
    if (job.percent > 0) progress.add(job.percent)
    await Bun.sleep(150)
  }
  assert.equal(job.state, 'done')
  assert.equal(job.percent, 100)
  const path = '/api/output/' + id + '/' + ext
  const partial = await request(path, { headers: { Range: 'bytes=0-127' } })
  assert.equal(partial.status, 206)
  assert.equal((await partial.arrayBuffer()).byteLength, 128)
  const complete = await request(path + '?save')
  assert.equal(complete.status, 200)
  assert.ok(complete.headers.get('content-disposition').includes(ext))
  const bytes = await complete.arrayBuffer()
  assert.equal(bytes.byteLength, job.bytes)
  const probe = Bun.spawnSync([
    fileURLToPath(new URL(ffprobe, import.meta.url)), '-v', 'error', '-show_streams', '-show_format', '-of', 'json', 'pipe:0',
  ], { stdin: new Uint8Array(bytes) })
  assert.equal(probe.exitCode, 0, probe.stderr.toString())
  const data = JSON.parse(probe.stdout.toString())
  if (operation.mode === 'convert') {
    assert.ok(progress.size >= 2, 'Expected at least two different intermediate percentages')
    assert.equal(job.input.container, 'MP4')
    assert.equal(job.result.container, 'MOV')
    assert.equal(data.format.tags.major_brand.trim(), 'qt')
    assert.ok(data.streams.some((stream) => stream.codec_name === 'h264'))
    assert.ok(job.input.bytes > 0 && job.result.bytes === bytes.byteLength)
    if (reopen) {
      assert.equal(job.target.limit, 200_000)
      assert.ok(bytes.byteLength <= job.target.limit)
    }
  }
  if (operation.mode === 'trim') {
    const range = clips.find(({ id }) => id === operation.clipId)
    assert.ok(Math.abs(job.result.duration - (range ? range.end - range.start : 2)) < 0.15)
    if (range) assert.equal(job.clipName, range.name)
    assert.ok(data.streams.some((stream) => stream.codec_type === 'video'))
  }
  if (operation.mode === 'audio') {
    assert.equal(data.streams.length, 1)
    assert.equal(data.streams[0].codec_name, 'mp3')
  }
  console.log(operation.mode, ext, bytes.byteLength, [...progress])
}
assert.equal((await json('/api/workspace')).results.length, reopen ? 8 : 3)
if (reopen) {
  const trimmed = (await json(clipEndpoint, post({ remove: clips[0].id }))).items
  assert.deepEqual(trimmed, [clips[1]])
  console.log('Both clip ranges survived a restart and exported with the expected names and durations.')
}
