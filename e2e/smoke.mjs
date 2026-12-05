import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const packaged = new URL('../.acde/backend/src/server.js', import.meta.url)
const { default: app } = await import(existsSync(packaged) ? packaged.href : '../src/server.js')
const sample = new URL('../public/sample.mp4', import.meta.url)
const ffprobe = existsSync(packaged) ? '../.acde/web/vendor/ffprobe' : '../public/vendor/ffprobe'

const request = (path, options) => app.fetch(new Request('http://acde.local' + path, options))
async function json(path, options) {
  const response = await request(path, options)
  assert.ok(response.ok, await response.clone().text())
  return response.json()
}

const fixture = await json('/api/inspect')
const input = await json('/api/source', { method: 'POST', body: Bun.file(sample) })
assert.deepEqual({ ...input, id: 'sample' }, fixture)
assert.ok(fixture.duration > 3 && fixture.width > 0 && fixture.videoCodec)

for (const operation of [
  { mode: 'convert', format: 'webm', sourceId: 'sample' },
  { mode: 'trim', start: 1, end: 3, sourceId: input.id },
  { mode: 'audio', sourceId: input.id },
]) {
  const { id, ext } = await json('/api/jobs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(operation),
  })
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
    assert.equal(job.result.videoCodec, 'vp9')
    assert.ok(data.streams.some((stream) => stream.codec_name === 'vp9'))
    assert.ok(job.input.bytes > 0 && job.result.bytes === bytes.byteLength)
  }
  if (operation.mode === 'trim') {
    assert.ok(Math.abs(job.result.duration - 2) < 0.15)
    assert.ok(data.streams.some((stream) => stream.codec_type === 'video'))
  }
  if (operation.mode === 'audio') {
    assert.equal(data.streams.length, 1)
    assert.equal(data.streams[0].codec_name, 'mp3')
  }
  console.log(operation.mode, ext, bytes.byteLength, [...progress])
}
