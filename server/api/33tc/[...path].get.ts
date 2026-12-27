import { getQuery, getRouterParam, setHeader, setResponseStatus, send, defineEventHandler } from 'h3'
import { TC_SAFE_API_PATH, TC_UA, tcBuildQuery, tcRewriteJsonUrls } from '../../utils/33tc'

export default defineEventHandler(async event => {
  const rest = getRouterParam(event, 'path') || ''
  const path = '/' + rest
  if (!TC_SAFE_API_PATH.test(path) || path.includes('..')) {
    setResponseStatus(event, 400, 'Invalid 33tc API path')
    return { code: 400, msg: 'Invalid path' }
  }

  const query = getQuery(event)
  const { url, signature } = tcBuildQuery(query, path)
  const headers: Record<string, string> = {
    Accept: path.endsWith('.vtt') ? '*/*' : 'application/json',
    'User-Agent': TC_UA,
    'X-Signature': signature,
  }
  const token = event.node.req.headers['x-token']
  if (typeof token === 'string' && token.trim()) headers['X-Token'] = token.trim()

  try {
    const upstream = await fetch(url, { headers })
    const text = await upstream.text()
    setResponseStatus(event, upstream.status)
    setHeader(event, 'Access-Control-Allow-Origin', '*')
    setHeader(event, 'Content-Type', path.endsWith('.vtt') ? 'text/vtt; charset=utf-8' : 'application/json; charset=utf-8')
    if (path.endsWith('.vtt')) return send(event, text)
    try {
      const json = tcRewriteJsonUrls(JSON.parse(text))
      return send(event, JSON.stringify(json))
    } catch {
      return send(event, text)
    }
  } catch (err: any) {
    setResponseStatus(event, 502, '33tc upstream unavailable')
    return { code: 502, msg: String(err?.message || err) }
  }
})
