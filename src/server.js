import { findJob, maxBytes, outputFile, outputTypes, probe, remember, savedClips, saveSource, sourcePath, startJob, updateClips, uuidPattern, workspace } from './media.js'

async function serveMedia(request, file, contentType, filename) {
  if (!(await file.exists())) return new Response(null, { status: 404 })
  const headers = new Headers({
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  })
  if (filename) headers.set('Content-Disposition', 'attachment; filename="' + filename + '"')
  const range = request.headers.get('range')
  if (!range) {
    headers.set('Content-Length', String(file.size))
    return new Response(request.method === 'HEAD' ? null : file, { headers })
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range)
  const start = match?.[1] ? Number(match[1]) : Math.max(0, file.size - Number(match?.[2]))
  const end = match?.[1] && match[2] ? Math.min(file.size - 1, Number(match[2])) : file.size - 1
  if (!match || (!match[1] && !match[2]) || start >= file.size || start > end) {
    headers.set('Content-Range', 'bytes */' + file.size)
    return new Response(null, { status: 416, headers })
  }
  headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + file.size)
  headers.set('Content-Length', String(end - start + 1))
  return new Response(request.method === 'HEAD' ? null : file.slice(start, end + 1), { status: 206, headers })
}

export default {
  async fetch(request) {
    const url = new URL(request.url)
    const { pathname } = url
    const isGet = request.method === 'GET'
    try {
      if (pathname === '/api/source' && request.method === 'POST') {
        if (!request.body || Number(request.headers.get('content-length')) > maxBytes) {
          return Response.json({ error: '请选择 150 MB 以内的视频。' }, { status: 400 })
        }
        const result = await saveSource(request.body)
        remember('source', { ...result, label: url.searchParams.get('name')?.slice(0, 200) || '本机视频' })
        return Response.json(result, { status: 201 })
      }
      if (pathname === '/api/inspect' && isGet) {
        const id = url.searchParams.get('id') || 'sample'
        const result = { id, ...await probe(sourcePath(id)) }
        if (id === 'sample') remember('source', { ...result, label: '内置测试视频' })
        return Response.json(result)
      }
      if (pathname === '/api/workspace' && isGet) return Response.json(workspace())
      if (pathname === '/api/clips' || pathname === '/api/source-preview') {
        const id = url.searchParams.get('id')
        const path = sourcePath(id)
        if (!path || !(await Bun.file(path).exists())) return Response.json({ error: '没有找到源视频。' }, { status: 404 })
        if (pathname === '/api/clips') {
          if (isGet) return Response.json({ items: savedClips(id) })
          if (request.method === 'POST' && request.headers.get('content-type') === 'application/json') {
            return Response.json({ items: await updateClips(id, await request.json()) })
          }
        } else if (isGet || request.method === 'HEAD') {
          const selected = workspace().source
          const container = selected?.id === id ? selected.container : undefined
          const types = { MOV: 'video/quicktime', 'Matroska / WebM': 'video/webm', AVI: 'video/x-msvideo' }
          return await serveMedia(request, Bun.file(path), types[container] ?? 'video/mp4')
        }
      }
      if (pathname === '/api/format' && request.method === 'POST') {
        if (request.headers.get('content-type') !== 'application/json') {
          return Response.json({ error: '需要 JSON 请求。' }, { status: 415 })
        }
        const { format } = await request.json()
        if (!['mov', 'webm', 'mp4'].includes(format)) return Response.json({ error: '无效的格式。' }, { status: 400 })
        remember('format', format)
        return Response.json({ format })
      }
      if (pathname === '/api/jobs' && request.method === 'POST') {
        if (request.headers.get('content-type') !== 'application/json') {
          return Response.json({ error: '需要 JSON 请求。' }, { status: 415 })
        }
        const { id, ext } = await startJob(await request.json())
        return Response.json({ id, ext }, { status: 202 })
      }
      const [, , endpoint, id, ext, extra] = pathname.split('/')
      if (pathname.startsWith('/api/') && uuidPattern.test(id ?? '') && !extra) {
        if (isGet && endpoint === 'job' && !ext) {
          const job = findJob(id)
          if (job) return Response.json(job)
        }
        if ((isGet || request.method === 'HEAD') && endpoint === 'output' && Object.hasOwn(outputTypes, ext)) {
          return await serveMedia(request, outputFile(id, ext), outputTypes[ext],
            url.searchParams.has('save') ? 'media.' + ext : undefined)
        }
      }
      return Response.json({ error: '没有找到此任务或文件。' }, { status: 404 })
    } catch (error) {
      return Response.json({ error: error.message }, { status: 422 })
    }
  },
}
