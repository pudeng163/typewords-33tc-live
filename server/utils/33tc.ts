import { createHash } from 'node:crypto'

export const TC_UPSTREAM_API = 'https://33-api.agilestudio.cn/api'
export const TC_UPSTREAM_VIDEO = 'https://cn-ssv-video.agilestudio.cn'
export const TC_UPSTREAM_COVER = 'https://oss.agilestudio.cn'
export const TC_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

export const TC_SAFE_API_PATH = /^\/[A-Za-z0-9_./-]+$/
export const TC_SAFE_VIDEO_PATH = /^[A-Za-z0-9_./-]+$/

/** 与 33台词 前端一致的签名算法 */
export function tcSignature(params: Record<string, string | number | undefined | null>): string {
  const str = Object.keys(params)
    .sort()
    .filter(k => params[k] !== undefined && params[k] !== null)
    .map(k => `${k}=${params[k]},`)
    .join('')
  return createHash('md5').update(str).digest('hex')
}

export function tcBuildQuery(
  query: Record<string, any>,
  path: string
): { url: string; signature: string } {
  const q: Record<string, string | number> = {}
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && typeof v !== 'object') q[k] = String(v)
  }
  // VTT 等子接口与搜索接口共用同一套公共参数
  q._ts = Date.now() - 9999
  q._platform = 'web'
  q._versioin = '0.2.5'
  const signature = tcSignature(q)
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) search.append(k, String(v))
  return { url: `${TC_UPSTREAM_API}${path}?${search.toString()}`, signature }
}

export function tcRewriteJsonUrls(payload: any): any {
  if (!payload || typeof payload !== 'object') return payload
  const list = payload?.data?.list
  if (Array.isArray(list)) {
    for (const item of list) {
      const video = item?.video
      if (video && typeof video.url === 'string' && video.url.startsWith(TC_UPSTREAM_VIDEO + '/')) {
        video.url = '/video/33tc/' + video.url.slice(TC_UPSTREAM_VIDEO.length + 1)
      }
      if (video && typeof video.cover === 'string' && video.cover.startsWith(TC_UPSTREAM_COVER + '/')) {
        video.cover = '/video/33tc/cover/' + video.cover.slice(TC_UPSTREAM_COVER.length + 1)
      }
    }
  }
  return payload
}
