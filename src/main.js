import { estimateTarget } from './target.js'

const byId = (id) => document.getElementById(id)
const file = byId('source-file')
const pickFile = byId('pick-file')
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
const results = byId('results')
const formatSelect = byId('format')
const targetSize = byId('target-size')
const targetEstimate = byId('target-estimate')
const targetResult = byId('target-result')
const clipPanel = byId('clip-panel')
const clipControls = byId('clip-controls')
const clipList = byId('clip-list')
const clipExport = byId('clip-export')
const clipStatus = byId('clip-status')
const clipPreview = byId('clip-preview')
let source
let player
let savedResults = []
let busy = false
let clips = []
let previewClip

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
  updateEstimate()
  resetClipPreview()
  displayClips([])
  if (clipPanel.open) void loadClips(info.id)
}

async function selectSource(load, label) {
  sourceStatus.textContent = '正在读取视频…'
  sourceInfo.hidden = operations.hidden = true
  pickFile.disabled = sample.disabled = true
  try {
    displaySource(await load(), label)
  } catch (error) {
    source = null
    sourceStatus.textContent = error.message
  } finally {
    pickFile.disabled = sample.disabled = false
  }
}

sample.addEventListener('click', () => {
  file.value = ''
  void selectSource(() => request('/api/inspect?id=sample'), '内置测试视频')
})
function openSelectedFile(selected) {
  const path = '/api/source?name=' + encodeURIComponent(selected.name)
  void selectSource(() => request(path, { method: 'POST', body: selected }), selected.name)
}
file.addEventListener('change', () => {
  if (file.files?.[0]) openSelectedFile(file.files[0])
  file.value = ''
})
pickFile.addEventListener('click', async () => {
  if (typeof window.showOpenFilePicker !== 'function') {
    file.click()
    return
  }
  pickFile.disabled = true
  try {
    const [handle] = await window.showOpenFilePicker()
    if (handle) openSelectedFile(await handle.getFile())
    else pickFile.disabled = false
  } catch (error) {
    if (error.name !== 'AbortError') sourceStatus.textContent = '无法打开本机视频。'
    pickFile.disabled = false
  }
})

const sizeLabel = (bytes) => (bytes / 1024).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' KB'

function showComparison(input, result) {
  rows.replaceChildren(...[
    ['文件封装', input.container ?? '—', result.container ?? '—'],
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
  player?.pause()
  player = job.ext === 'mp3' ? audio : video
  const playable = job.ext !== 'webm' || Boolean(video.canPlayType('video/webm; codecs="vp9,opus"'))
  video.hidden = player !== video || !playable
  play.hidden = !playable
  if (playable) player.src = path
  else jobStatus.textContent = '已生成 WebM，请保存后用支持 WebM 的播放器打开。'
  play.textContent = '播放结果'
  save.href = path + '?save'
  const basename = job.clipName?.replace(/[\\/:*?"<>|]/g, '_') || 'media'
  save.download = basename + '.' + job.ext
  comparison.open = false
  comparison.hidden = true
  if (mode === 'convert') showComparison(job.input, job.result)
  targetResult.hidden = !job.target
  if (job.target) {
    const mb = (bytes) => (bytes / 1_000_000).toFixed(3) + ' MB'
    const outcome = job.bytes <= job.target.limit ? '已达标' : '超过目标'
    targetResult.textContent = '目标 ' + mb(job.target.limit) + ' · 实测 ' + mb(job.bytes) + ' · ' + outcome
  }
  preview.hidden = false
}

function showResults(items) {
  savedResults = items
  const labels = { convert: '转码', trim: '剪切', audio: '提取音轨' }
  results.replaceChildren(...items.map((job, index) =>
    new Option(items.length - index + ' · ' + (job.clipName ?? labels[job.mode]) + ' · ' + job.ext.toUpperCase(), job.id)))
  byId('saved-results').hidden = items.length === 0
}

results.addEventListener('change', () => {
  const job = savedResults.find(({ id }) => id === results.value)
  if (job) showOutput(job, job.mode)
})

async function restoreWorkspace() {
  try {
    const state = await request('/api/workspace')
    formatSelect.value = state.format
    if (state.source) displaySource(state.source, state.source.label)
    showResults(state.results)
    const job = state.results[0]
    if (job) {
      byId('result-panel').hidden = false
      progress.value = 100
      jobStatus.textContent = '上次结果已恢复。'
      showOutput(job, job.mode)
    }
  } catch (error) {
    sourceStatus.textContent = error.message
  } finally {
    pickFile.disabled = sample.disabled = false
  }
}

function updateEstimate() {
  targetSize.disabled = formatSelect.value === 'webm'
  targetSize.setCustomValidity('')
  targetEstimate.textContent = targetSize.disabled ? 'WebM 可使用默认质量转码。' : ''
  if (targetSize.disabled || !source || !targetSize.value) return
  try {
    const estimate = estimateTarget(targetSize.valueAsNumber, source.duration, Boolean(source.audioCodec))
    targetEstimate.textContent = '试算码率 · 画面 ' + estimate.videoKbps + ' kb/s'
      + (estimate.audioKbps ? ' · 音频 ' + estimate.audioKbps + ' kb/s' : '')
  } catch (error) {
    targetSize.setCustomValidity(error.message)
    targetEstimate.textContent = error.message
  }
}
targetSize.addEventListener('input', updateEstimate)
formatSelect.addEventListener('change', async () => {
  updateEstimate()
  try {
    await request('/api/format', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: formatSelect.value }),
    })
  } catch (error) {
    sourceStatus.textContent = '无法保存输出格式。' + error.message
  }
})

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
  const controls = [...operations.querySelectorAll('button, input, select'), pickFile, sample, results]
  for (const control of controls) control.disabled = true
  byId('result-panel').hidden = false
  preview.hidden = true
  player?.pause()
  resetClipPreview()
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
        showResults([job, ...savedResults])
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
    updateEstimate()
  }
}

function clipEndpoint(id) {
  return '/api/clips?id=' + encodeURIComponent(id)
}

function resetClipPreview() {
  previewClip = undefined
  clipPreview.pause()
  clipPreview.removeAttribute('src')
  clipPreview.load()
  clipPreview.hidden = true
}

function playClip() {
  if (!previewClip) return
  clipPreview.currentTime = previewClip.start
  void clipPreview.play().catch(() => {
    if (previewClip) clipStatus.textContent = '当前播放器无法预览源视频，可以批量导出 MP4 后播放。'
  })
}

clipPreview.addEventListener('loadedmetadata', playClip)
clipPreview.addEventListener('timeupdate', () => {
  if (previewClip && clipPreview.currentTime >= previewClip.end) clipPreview.pause()
})
clipPreview.addEventListener('error', () => {
  if (previewClip) clipStatus.textContent = '当前播放器无法预览源视频，可以批量导出 MP4 后播放。'
})

function displayClips(items) {
  clips = items
  clipExport.disabled = clips.length === 0
  clipList.replaceChildren(...items.map((clip) => {
    const row = document.createElement('li')
    row.textContent = clip.name + ' · ' + clip.start + '–' + clip.end + ' 秒'
    const previewButton = document.createElement('button')
    previewButton.type = 'button'
    previewButton.textContent = '预览 ' + clip.name
    previewButton.addEventListener('click', () => {
      player?.pause()
      previewClip = clip
      clipPreview.hidden = false
      const path = '/api/source-preview?id=' + encodeURIComponent(source.id)
      if (clipPreview.getAttribute('src') !== path) {
        clipPreview.src = path
        clipPreview.load()
      } else if (clipPreview.readyState >= 1) playClip()
    })
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = '移除 ' + clip.name
    remove.addEventListener('click', () => void changeClips({ remove: clip.id }))
    row.append(previewButton, remove)
    return row
  }))
}

async function loadClips(id) {
  try {
    const { items } = await request(clipEndpoint(id))
    if (source?.id === id) displayClips(items)
  } catch (error) {
    if (source?.id === id) clipStatus.textContent = error.message
  }
}

clipPanel.addEventListener('toggle', () => {
  if (clipPanel.open && source) void loadClips(source.id)
  else resetClipPreview()
})

async function changeClips(change) {
  if (!source || clipControls.disabled) return
  const { id } = source
  clipControls.disabled = true
  try {
    const { items } = await request(clipEndpoint(id), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
    })
    if (source?.id !== id) return
    displayClips(items)
    if (change.remove && previewClip?.id === change.remove) resetClipPreview()
    if (!change.remove) byId('clip-name').value = ''
    clipStatus.textContent = '已保存 ' + items.length + ' 个片段。'
  } catch (error) {
    if (source?.id === id) clipStatus.textContent = error.message
  } finally {
    clipControls.disabled = false
  }
}

byId('clip-form').addEventListener('submit', (event) => {
  event.preventDefault()
  void changeClips({
    name: byId('clip-name').value,
    start: byId('clip-start').valueAsNumber,
    end: byId('clip-end').valueAsNumber,
  })
})

clipExport.addEventListener('click', async () => {
  if (!source || busy || clipControls.disabled || !clips.length) return
  const { id } = source
  const batch = clips
  let completed = 0
  clipControls.disabled = true
  try {
    for (const clip of batch) {
      clipStatus.textContent = '正在导出 ' + (completed + 1) + '/' + batch.length + ' · ' + clip.name
      await processMedia({ mode: 'trim', sourceId: id, clipId: clip.id })
      completed++
    }
    clipStatus.textContent = '已导出 ' + completed + ' 个 MP4，可在「最近处理结果」逐个播放和保存。'
  } catch (error) {
    clipStatus.textContent = '已导出 ' + completed + ' 个片段。' + error.message
  } finally {
    clipControls.disabled = false
  }
})

function fromForm(form, argumentsForRun) {
  byId(form).addEventListener('submit', (event) => {
    event.preventDefault()
    if (source) void processMedia({ sourceId: source.id, ...argumentsForRun() }).catch(() => {})
  })
}

fromForm('convert-form', () => ({
  mode: 'convert', format: formatSelect.value,
  targetMB: !targetSize.disabled && targetSize.value ? targetSize.valueAsNumber : undefined,
}))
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
    displaySource(info, id === 'sample' ? '内置测试视频' : (source?.id === id ? sourceStatus.textContent : '当前视频'))
    const { duration, width, height, videoCodec, audioCodec } = info
    return { id, duration, width, height, videoCodec, audioCodec: audioCodec ?? '无音轨' }
  }))
  actions.handle('convert_video', handle((args, call) =>
    processMedia({ sourceId: sourceId(args), mode: 'convert', format: args?.format }, call)))
  actions.handle('trim_video', handle((args, call) =>
    processMedia({ sourceId: sourceId(args), mode: 'trim', start: args?.start, end: args?.end }, call)))
  actions.handle('extract_audio', handle((args, call) =>
    processMedia({ sourceId: sourceId(args), mode: 'audio' }, call)))
}, () => {})
void restoreWorkspace()
