import posixpath from 'node:path/posix'
import { getRouterParam, getHeader, setHeader, setResponseStatus, send, defineEventHandler } from 'h3'
import {
  TC_SAFE_VIDEO_PATH,
  TC_UA,
  TC_UPSTREAM_COVER,
  TC_UPSTREAM_VIDEO,
} from '../../../utils/33tc'

export default defineEventHandler(async event => {
  const rel = getRouterParam(event, 'path') || ''
  if (!TC_SAFE_VIDEO_PATH.test(rel) || rel.includes('..')) {
    setResponseStatus(event, 400, 'Invalid video path')
    return 'Invalid video path'
  }

  const isCover = rel.startsWith('cover/')
  const cleanRel = isCover ? rel.slice('cover/'.length) : rel
  const upstream = (isCover ? TC_UPSTREAM_COVER : TC_UPSTREAM_VIDEO) + '/' + cleanRel

  const headers: Record<string, string> = { 'User-Agent': TC_UA }
  const range = getHeader(event, 'range')
  if (range) headers.Range = range

  try {
    const res = await fetch(upstream, { headers })
    if (!res.ok && res.status !== 206) {
      setResponseStatus(event, res.status, '33tc video upstream error')
      return `Upstream HTTP ${res.status}`
    }
    setResponseStatus(event, res.status)
    setHeader(event, 'Access-Control-Allow-Origin', '*')
    setHeader(event, 'Accept-Ranges', res.headers.get('accept-ranges') || 'bytes')
    const contentType = res.headers.get('content-type')
    if (contentType) setHeader(event, 'Content-Type', contentType)
    const contentRange = res.headers.get('content-range')
    if (contentRange) setHeader(event, 'Content-Range', contentRange)
    setHeader(event, 'Cache-Control', 'public, max-age=3600')

    if (cleanRel.endsWith('.m3u8')) {
      const text = await res.text()
      const base = posixpath.dirname(cleanRel)
      const lines = text.split(/\r?\n/).map(line => {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) return line
        if (/^https?:\/\//i.test(trimmed)) return line
        return '/video/33tc/' + posixpath.join(base, trimmed)
      })
      return send(event, lines.join('\n') + '\n')
    }

    const buf = Buffer.from(await res.arrayBuffer())
    setHeader(event, 'Content-Length', String(buf.length))
    return send(event, buf)
  } catch (err: any) {
    setResponseStatus(event, 502, '33tc video upstream unavailable')
    return `Upstream error: ${err?.message || err}`
  }
})
