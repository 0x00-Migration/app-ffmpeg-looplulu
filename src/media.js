import { Database } from 'bun:sqlite'
import { createWriteStream, existsSync, mkdirSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { estimateTarget } from './target.js'

const assets = ['../web/', '../../web/', '../public/']
  .map((path) => new URL(path, import.meta.url))
  .find((path) => existsSync(new URL('vendor/ffmpeg', path)))
  ?? new URL('../public/', import.meta.url)
const ffmpeg = fileURLToPath(new URL('vendor/ffmpeg', assets))
const ffprobe = fileURLToPath(new URL('vendor/ffprobe', assets))
const sample = fileURLToPath(new URL('sample.mp4', assets))
const data = process.env.ACDE_APP_DATA || join(homedir(), '.local', 'share', 'ffmpeg-looplulu')
const sources = join(data, 'sources')
const outputs = join(data, 'outputs')
export const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
export const maxBytes = 150 * 1024 * 1024
export const outputTypes = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg' }
const mediaFormats = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm,avi,mpegts,mpeg,flv,ogg']
let latestJob
let workspaceDb

function getWorkspaceDb() {
  if (workspaceDb) return workspaceDb
  mkdirSync(data, { recursive: true })
  workspaceDb = new Database(join(data, 'workspace.sqlite'))
  workspaceDb.exec('PRAGMA busy_timeout = 3000')
  workspaceDb.exec('CREATE TABLE IF NOT EXISTS workspace (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  return workspaceDb
}

export function remember(key, value) {
  getWorkspaceDb().query('INSERT OR REPLACE INTO workspace (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
}

export function workspace() {
  const state = { source: null, format: 'mov', results: [] }
  for (const { key, value } of getWorkspaceDb().query("SELECT key, value FROM workspace WHERE key NOT LIKE 'clips:%' ORDER BY rowid DESC").all()) {
    const decoded = JSON.parse(value)
    if (key === 'source') state.source = decoded
    else if (key === 'format') state.format = decoded
    else state.results.push(decoded)
  }
  return state
}

export function savedClips(id) {
  const row = getWorkspaceDb().query('SELECT value FROM workspace WHERE key = ?').get('clips:' + id)
  return row ? JSON.parse(row.value) : []
}

function validateTrim({ start, end }, duration) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= end || end > duration) {
    throw new Error('请填写视频时长范围内的有效起止时间。')
  }
}

export async function updateClips(sourceId, input) {
  const source = await probe(sourcePath(sourceId))
  const current = savedClips(sourceId)
  let next
  if (input.remove) {
    next = current.filter(({ id }) => id !== input.remove)
  } else {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name || name.length > 60) throw new Error('请输入 60 字以内的片段名称。')
    if (current.length >= 20) throw new Error('一个视频最多保存 20 个片段。')
    validateTrim(input, source.duration)
    next = [...current, { id: crypto.randomUUID(), name, start: input.start, end: input.end }]
  }
  remember('clips:' + sourceId, next)
  return next
}

export function sourcePath(id) {
  if (id === 'sample') return sample
  if (typeof id === 'string' && uuidPattern.test(id)) return join(sources, id)
  return null
}

export function outputFile(id, ext) {
  return Bun.file(join(outputs, id + '.' + ext))
}

export async function saveSource(body) {
  const id = crypto.randomUUID()
  await mkdir(sources, { recursive: true })
  const path = sourcePath(id)
  const temp = path + '.part'
  let bytes = 0
  const limited = body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      bytes += chunk.byteLength
      if (bytes > maxBytes) throw new Error('文件超过 150 MB。')
      controller.enqueue(chunk)
    },
  }))
  try {
    await pipeline(Readable.fromWeb(limited), createWriteStream(temp, { flags: 'wx' }))
    const info = await probe(temp)
    await rename(temp, path)
    return { id, ...info }
  } finally {
    await rm(temp, { force: true })
  }
}

export async function probe(path) {
  if (!path || !(await Bun.file(path).exists())) throw new Error('请先选择视频。')
  const process = Bun.spawn([
    ffprobe, '-v', 'error', ...mediaFormats, '-show_format', '-show_streams', '-of', 'json', path,
  ], { stdout: 'pipe', stderr: 'ignore', timeout: 20_000 })
  const raw = await new Response(process.stdout).text()
  if (await process.exited !== 0) throw new Error('无法读取这个媒体文件。')
  const { streams, format } = JSON.parse(raw)
  const video = streams.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic)
  const duration = Number(format.duration)
  if (!video || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('请选择一段有明确时长的视频。')
  }
  const audio = streams.find((stream) => stream.codec_type === 'audio')
  const container = format.tags?.major_brand?.trim() === 'qt' ? 'MOV'
    : format.format_name.startsWith('mov,') ? 'MP4'
    : format.format_name === 'matroska,webm' ? 'Matroska / WebM'
    : format.format_name.toUpperCase()
  return {
    container, duration, width: video.width, height: video.height, videoCodec: video.codec_name,
    videoIndex: video.index, audioCodec: audio?.codec_name ?? null, bytes: Bun.file(path).size,
  }
}

export function findJob(id) {
  return latestJob?.id === id ? latestJob : null
}

const h264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
  '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:a', 'aac', '-movflags', '+faststart']
const defaultH264 = [...h264, '-crf', '23']
const videoArgs = {
  webm: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '6', '-crf', '35', '-b:v', '0', '-c:a', 'libopus'],
  mp4: defaultH264,
  mov: defaultH264,
}

async function encode(job, request, input) {
  const path = sourcePath(request.sourceId)
  const file = outputFile(job.id, job.ext)
  const trim = request.mode === 'trim'
  const audio = request.mode === 'audio'
  const duration = trim ? request.end - request.start : input.duration
  const target = job.target
  const targetCodec = target ? [
    '-b:v', target.videoKbps + 'k', '-maxrate', target.videoKbps + 'k',
    '-bufsize', target.videoKbps + 'k', ...(target.audioKbps ? ['-b:a', target.audioKbps + 'k'] : []),
  ] : []
  const codec = audio
    ? ['-map', '0:a:0', '-vn', '-c:a', 'libmp3lame', '-q:a', '2']
    : ['-map', '0:' + input.videoIndex, '-map', '0:a:0?',
      ...(target ? h264 : videoArgs[job.ext]), ...targetCodec]
  try {
    await mkdir(outputs, { recursive: true })
    const child = Bun.spawn([
      ffmpeg, '-hide_banner', '-nostdin', '-v', 'error', ...mediaFormats,
      ...(request.sourceId === 'sample' && request.mode === 'convert' ? ['-re'] : []),
      ...(trim ? ['-ss', String(request.start)] : []), '-i', path,
      ...(trim ? ['-t', String(duration)] : []),
      ...codec, '-progress', 'pipe:1', '-nostats', file.name,
    ], { stdout: 'pipe', stderr: 'ignore', timeout: 180_000 })
    const text = child.stdout.pipeThrough(new TextDecoderStream())
    let pending = ''
    for await (const chunk of text) {
      const lines = (pending + chunk).split('\n')
      pending = lines.pop()
      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const fraction = Number(line.slice(12)) / (duration * 1_000_000)
          if (Number.isFinite(fraction)) job.percent = Math.max(job.percent, Math.min(99, Math.floor(fraction * 100)))
        }
      }
    }
    if (await child.exited !== 0 || !(await file.exists()) || file.size === 0) {
      throw new Error('处理失败，请试试较小的视频。')
    }
    const result = audio ? null : await probe(file.name)
    const completed = { ...job, state: 'done', percent: 100, bytes: file.size, input, result, mode: request.mode }
    remember(job.id, completed)
    Object.assign(job, completed)
  } catch (error) {
    await rm(file.name, { force: true }).catch(() => {})
    Object.assign(job, { state: 'error', error: error.message })
  }
}

export async function startJob(request) {
  if (!['convert', 'trim', 'audio'].includes(request.mode)) throw new Error('请选择处理方式。')
  const ext = request.mode === 'audio' ? 'mp3' : request.mode === 'trim' ? 'mp4' : request.format
  if (request.mode === 'convert' && !Object.hasOwn(videoArgs, ext)) throw new Error('请选择 MOV、MP4 或 WebM。')
  const input = await probe(sourcePath(request.sourceId))
  let target
  if (request.targetMB !== undefined) {
    if (request.mode !== 'convert' || ext === 'webm') throw new Error('目标体积适用于 MOV 或 MP4 转码。')
    target = estimateTarget(request.targetMB, input.duration, Boolean(input.audioCodec))
  }
  if (request.mode === 'audio' && !input.audioCodec) throw new Error('这段视频没有音轨。')
  let clipName
  if (request.mode === 'trim') {
    if (request.clipId !== undefined) {
      const clip = savedClips(request.sourceId).find(({ id }) => id === request.clipId)
      if (!clip) throw new Error('这个片段已不存在。')
      request = { ...request, start: clip.start, end: clip.end }
      clipName = clip.name
    }
    validateTrim(request, input.duration)
  }
  if (latestJob?.state === 'running') throw new Error('请等待当前任务完成。')
  const job = { id: crypto.randomUUID(), ext, state: 'running', percent: 0, target, clipName }
  latestJob = job
  void encode(job, request, input)
  return job
}
