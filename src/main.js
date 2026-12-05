const byId = (id) => document.getElementById(id)
const file = byId('source-file')
const sample = byId('sample')
const sourceStatus = byId('source-status')
const sourceInfo = byId('source-info')
const operations = byId('operations')
const start = byId('start')
const end = byId('end')
const extract = byId('extract')
const progress = byId('progress')
const jobStatus = byId('job-status')
const preview = byId('preview')
const video = byId('video')
const audio = byId('audio')
const play = byId('play')
const save = byId('save')
const comparison = byId('comparison')
const rows = byId('comparison-rows')
let source
let player
let busy = false

async function request(path, options) {
  const response = await fetch(path, options)
  const body = await response.json()
  if (!response.ok) throw new Error(body.error)
  return body
}

function displaySource(info, label) {
  source = info
  sourceStatus.textContent = label
  byId('duration').textContent = info.duration.toFixed(2) + ' 秒'
  byId('resolution').textContent = info.width + ' × ' + info.height
  byId('video-codec').textContent = info.videoCodec
  byId('audio-codec').textContent = info.audioCodec ?? '无音轨'
  end.max = Math.floor(info.duration * 100) / 100
  start.value = Math.min(1, Math.floor(info.duration * 25) / 100)
  end.value = Math.min(3, Number(end.max))
  sourceInfo.hidden = operations.hidden = false
  extract.disabled = !info.audioCodec
}

async function selectSource(load, label) {
  sourceStatus.textContent = '正在读取视频…'
  sourceInfo.hidden = operations.hidden = true
  file.disabled = sample.disabled = true
  try {
    displaySource(await load(), label)
  } catch (error) {
    source = null
    sourceStatus.textContent = error.message
  } finally {
    file.disabled = sample.disabled = false
  }
}

sample.addEventListener('click', () => {
  file.value = ''
  void selectSource(() => request('/api/inspect?id=sample'), '内置测试视频')
})
file.addEventListener('change', () => {
  const selected = file.files?.[0]
  if (!selected) return
  void selectSource(() => request('/api/source', { method: 'POST', body: selected }), selected.name)
})

const sizeLabel = (bytes) => (bytes / 1024).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' KB'

function showComparison(input, result) {
  rows.replaceChildren(...[
    ['视频编码', input.videoCodec, result.videoCodec],
    ['音频编码', input.audioCodec ?? '无', result.audioCodec ?? '无'],
    ['分辨率', input.width + ' × ' + input.height, result.width + ' × ' + result.height],
    ['时长', input.duration.toFixed(2) + ' 秒', result.duration.toFixed(2) + ' 秒'],
    ['文件大小', sizeLabel(input.bytes), sizeLabel(result.bytes)],
  ].map(([name, before, after]) => {
    const tr = document.createElement('tr')
    const key = document.createElement('th')
    key.scope = 'row'
    key.textContent = name
    tr.append(key)
    for (const value of [before, after]) {
      const cell = document.createElement('td')
      cell.textContent = value
      tr.append(cell)
    }
    return tr
  }))
  const change = (result.bytes - input.bytes) / input.bytes * 100
  byId('comparison-delta').textContent = '文件大小变化 ' + (change > 0 ? '+' : '') + change.toFixed(1) + '%'
  comparison.hidden = false
}

function showOutput(job, mode) {
  const path = '/api/output/' + job.id + '/' + job.ext
  player = job.ext === 'mp3' ? audio : video
  player.src = path
  video.hidden = player !== video
  play.textContent = '播放结果'
  save.href = path + '?save'
  save.download = 'media.' + job.ext
  comparison.open = false
  comparison.hidden = true
  if (mode === 'convert') showComparison(job.input, job.result)
  preview.hidden = false
}

async function saveOutput() {
  const target = await window.showSaveFilePicker({ suggestedName: save.download })
  const response = await fetch(save.href)
  if (!response.ok || !response.body) throw new Error('无法读取结果文件。')
  await response.body.pipeTo(await target.createWritable())
  jobStatus.textContent = '结果已保存。'
}

save.addEventListener('click', (event) => {
  if (typeof window.showSaveFilePicker !== 'function') return
  event.preventDefault()
  void saveOutput().catch((error) => {
    if (error.name !== 'AbortError') jobStatus.textContent = error.message
  })
})

play.addEventListener('click', async () => {
  if (!player) return
  try {
    await (player.paused ? player.play() : player.pause())
  } catch {
    jobStatus.textContent = '当前播放器无法播放，可保存结果文件。'
  }
})
for (const media of [audio, video]) {
  for (const event of ['play', 'pause', 'ended']) {
    media.addEventListener(event, () => {
      if (media === player) play.textContent = media.paused || media.ended ? '播放结果' : '暂停播放'
    })
  }
}

async function processMedia(input, call) {
  if (busy) throw new Error('请等待当前任务完成。')
  busy = true
  const controls = [...operations.querySelectorAll('button, input, select'), file, sample]
  for (const control of controls) control.disabled = true
  byId('result-panel').hidden = false
  preview.hidden = true
  player?.pause()
  progress.value = 0
  jobStatus.textContent = '正在准备…'
  try {
    const { id } = await request('/api/jobs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input), signal: call?.signal,
    })
    for (;;) {
      const job = await request('/api/job/' + id, { signal: call?.signal })
      if (job.state === 'error') throw new Error(job.error)
      progress.value = job.percent
      if (job.state === 'done') {
        jobStatus.textContent = '处理完成 · ' + job.ext.toUpperCase() + ' · ' + sizeLabel(job.bytes)
        showOutput(job, input.mode)
        return { id, format: job.ext, bytes: job.bytes }
      }
      jobStatus.textContent = '正在处理 · ' + job.percent + '%'
      call?.progress(job.percent / 100, jobStatus.textContent)
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  } catch (error) {
    jobStatus.textContent = error.message
    throw error
  } finally {
    busy = false
    for (const control of controls) control.disabled = false
    extract.disabled = !source?.audioCodec
  }
}

function fromForm(form, argumentsForRun) {
  byId(form).addEventListener('submit', (event) => {
    event.preventDefault()
    if (source) void processMedia({ sourceId: source.id, ...argumentsForRun() }).catch(() => {})
  })
}

fromForm('convert-form', () => ({ mode: 'convert', format: byId('format').value }))
fromForm('trim-form', () => ({ mode: 'trim', start: start.valueAsNumber, end: end.valueAsNumber }))
extract.addEventListener('click', () => {
  if (source) void processMedia({ sourceId: source.id, mode: 'audio' }).catch(() => {})
})

function sourceId(args) {
  return args?.sourceId || source?.id || 'sample'
}

function handle(run) {
  return async (args, call) => {
    try {
      return { ok: true, output: await run(args, call) }
    } catch (error) {
      return { error: { code: 'failed', message: error.message } }
    }
  }
}

const actionsModule = 'acde:actions'
void import(/* @vite-ignore */ actionsModule).then(({ actions }) => {
  actions.handle('inspect_media', handle(async (args, call) => {
    const id = sourceId(args)
    const info = await request('/api/inspect?id=' + encodeURIComponent(id), { signal: call.signal })
    displaySource(info, id === 'sample' ? '内置测试视频' : '当前视频')
    const { duration, width, height, videoCodec } = info
    return { id, duration, width, height, videoCodec }
  }))
  actions.handle('convert_video', handle((args, call) =>
    processMedia({ sourceId: sourceId(args), mode: 'convert', format: args?.format }, call)))
  actions.handle('trim_video', handle((args, call) =>
    processMedia({ sourceId: sourceId(args), mode: 'trim', start: args?.start, end: args?.end }, call)))
  actions.handle('extract_audio', handle((args, call) =>
    processMedia({ sourceId: sourceId(args), mode: 'audio' }, call)))
}, () => {})
