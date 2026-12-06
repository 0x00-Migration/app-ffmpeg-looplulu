export function estimateTarget(targetMB, duration, hasAudio) {
  if (!Number.isFinite(targetMB) || targetMB <= 0 || targetMB > 150) {
    throw new Error('目标体积请输入 0 到 150 MB 之间的数值。')
  }
  const limit = Math.floor(targetMB * 1_000_000)
  const reserve = Math.max(12_000, Math.ceil(limit * 0.12))
  const audioKbps = hasAudio ? 64 : 0
  const videoKbps = Math.min(16_000, Math.floor((limit - reserve) * 8 / duration / 1000) - audioKbps)
  if (videoKbps < 64) throw new Error('这个目标体积太小，无法为当前时长保留可用的画面码率。')
  return { limit, videoKbps, audioKbps }
}
