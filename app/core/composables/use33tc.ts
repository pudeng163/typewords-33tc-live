import type { TcCue, TcVideoInfo, WordSubContent } from '../types/types.ts'

export interface TcResult {
  sentences: WordSubContent[]
  video: TcVideoInfo | null
}

const ENABLED_KEY = 'typewords_use_33tc'
const cache = new Map<string, TcResult>()
const inflight = new Map<string, Promise<TcResult | null>>()
/** 每个单词「换一批」轮换到的候选序号，保证每次切换不同影视片段 */
const batchOffset = new Map<string, number>()
let overridesPromise: Promise<Record<string, TcResult>> | null = null
let overridesCache: Record<string, TcResult> | null = null

export function is33tcEnabled(): boolean {
  if (typeof localStorage === 'undefined') return true
  return localStorage.getItem(ENABLED_KEY) !== '0'
}

export function set33tcEnabled(enabled: boolean) {
  if (typeof localStorage === 'undefined') return
  if (enabled) localStorage.removeItem(ENABLED_KEY)
  else localStorage.setItem(ENABLED_KEY, '0')
}

export function clear33tcCache(word?: string) {
  if (word) cache.delete(String(word).trim().toLowerCase())
  else cache.clear()
}

function loadOverrides(): Promise<Record<string, TcResult>> {
  if (!overridesPromise) {
    overridesPromise = fetch('/33tc/overrides.json')
      .then(r => (r.ok ? r.json() : {}))
      .then((json) => {
        overridesCache = (json && typeof json === 'object' ? json : {}) as Record<string, TcResult>
        return overridesCache
      })
      .catch(() => {
        overridesCache = {}
        return overridesCache
      })
  }
  return overridesPromise
}

/** 同步读取已缓存的 33台词 结果（含预取），用于切换单词时零延迟展示，避免先闪一下原例句 */
export function peek33tc(word: string): TcResult | undefined {
  const key = String(word || '').trim().toLowerCase()
  if (!key) return undefined
  const hit = cache.get(key)
  if (hit) return hit
  const ov = overridesCache?.[key]
  if (ov?.sentences?.length) {
    cache.set(key, ov)
    return ov
  }
  return undefined
}

/** 预加载 33台词 预置词库（只请求一次，供 peek33tc 同步命中） */
export function preload33tcOverrides() {
  loadOverrides().catch(() => {})
}

/** 后台预取指定单词的 33台词 结果并写入缓存，不触发界面刷新 */
export function preload33tc(word: string) {
  const key = String(word || '').trim().toLowerCase()
  if (!key || cache.has(key) || inflight.has(key)) return
  const ov = overridesCache?.[key]
  if (ov?.sentences?.length) {
    cache.set(key, ov)
    return
  }
  fetch33tc(word).catch(() => {})
}

function stripTags(s: any): string {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/\u202c/g, '')
    .trim()
}

function wordForms(w: string): Set<string> {
  const b = w.toLowerCase()
  return new Set([
    b,
    b + 's',
    b + 'es',
    b + 'ed',
    b + 'd',
    b + 'ing',
    b.slice(0, -1) + 'ing',
    b.slice(0, -1) + 'ed',
    b + 'able',
    b + 'ly',
  ])
}

interface ScoredItem {
  score: number
  r: any
  c: string
  cn: string
  v: any
}

function scoreItems(rawList: any[], word: string): ScoredItem[] {
  const low = word.toLowerCase()
  const stem = low.length >= 5 ? low.slice(0, Math.max(4, low.length - 2)) : low
  const forms = wordForms(low)
  const scored: ScoredItem[] = []
  for (const r of rawList || []) {
    const v = r.video || {}
    if (!v.url || !String(v.url).includes('.m3u8') || v.vipFlag) continue
    const c = stripTags(r.content)
    const cn = stripTags(r.zhContent)
    if (!c || !cn || c.length < 10) continue
    const cl = c.toLowerCase().replace(/[^a-z]/g, '')
    if (!forms.has(cl) && !c.toLowerCase().includes(stem)) continue
    let score = 0
    if (c.length >= 25 && c.length <= 180) score += 40
    else if (c.length >= 16) score += 15
    if (new RegExp('\\b' + stem + '[a-z]*\\b', 'i').test(c)) score += 20
    if (forms.has(cl)) score += 10
    if (cn.length >= 6) score += 10
    if (/TED|演讲|纪录片|自然|科学|经济|未来|大学/i.test(v.zhName || v.title || '')) score += 12
    if (v.doubanStar) score += Math.min(8, Number(v.doubanStar) || 0)
    scored.push({ score, r, c, cn, v })
  }
  return scored.sort((a, b) => b.score - a.score)
}

function pickTop(scored: ScoredItem[], limit = 3): ScoredItem[] {
  const picked: ScoredItem[] = []
  const usedVideo = new Set<any>()
  const usedText = new Set<string>()
  for (const pass of [true, false]) {
    for (const it of scored) {
      if (picked.length >= limit) break
      if (pass && usedVideo.has(it.v.id)) continue
      const tk = it.c.toLowerCase()
      if (usedText.has(tk)) continue
      usedVideo.add(it.v.id)
      usedText.add(tk)
      picked.push(it)
    }
    if (picked.length >= limit) break
  }
  return picked
}

function parseVtt(text: string): TcCue[] {
  const toMs = (t: string) => {
    const parts = String(t).trim().split(':')
    const sec = parseFloat(parts.pop() || '0')
    const m = parseInt(parts.pop() || '0', 10)
    const h = parseInt(parts.pop() || '0', 10)
    return Math.round((h * 3600 + m * 60 + sec) * 1000)
  }
  const cues: TcCue[] = []
  for (const block of String(text || '').replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean)
    const ti = lines.findIndex(l => l.includes('-->'))
    if (ti < 0 || ti + 1 >= lines.length) continue
    const [a, b] = lines[ti].split('-->')
    const start = toMs(a)
    const end = toMs(b)
    if (!isFinite(start) || !isFinite(end) || end <= start) continue
    cues.push({ start, end, en: lines[ti + 1] || '', cn: lines.slice(ti + 2).join(' ') })
  }
  return cues.sort((x, y) => x.start - y.start)
}

function buildWindow(cues: TcCue[], startMilsec: number) {
  if (!cues?.length || !startMilsec) return null
  let idx = cues.findIndex(c => Math.abs(c.start - startMilsec) <= 220)
  if (idx < 0) idx = cues.findIndex(c => startMilsec >= c.start - 60 && startMilsec < c.end)
  if (idx < 0) return null
  let from = Math.max(0, idx - 2)
  if (from + 5 > cues.length) from = Math.max(0, cues.length - 5)
  const win = cues.slice(from, from + 5)
  const first = win[0]
  const last = win[win.length - 1]
  return {
    cues: win,
    targetIdx: idx - from,
    start: Math.max(0, first.start / 1000 - 0.35),
    end: last.end / 1000 + 0.35,
  }
}

async function tcRequest(path: string, params: Record<string, any>, signal?: AbortSignal) {
  const search = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null) search.append(k, String(v))
  })
  const res = await fetch('/api/33tc' + path + '?' + search.toString(), {
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!res.ok) throw new Error('33tc HTTP ' + res.status)
  const json = await res.json()
  if (json.code !== 0) throw new Error(json.msg || '33tc 请求失败')
  return json.data
}

async function tcText(path: string, signal?: AbortSignal) {
  const res = await fetch('/api/33tc' + path, {
    headers: { Accept: '*/*' },
    signal,
  })
  if (!res.ok) throw new Error('33tc VTT HTTP ' + res.status)
  return res.text()
}

function toVideoInfo(it: ScoredItem): TcVideoInfo {
  return {
    id: it.r.id,
    videoId: it.v.id,
    videoTitle: it.v.zhName || it.v.title || '',
    timeCode: (it.r.startTime || '').slice(0, 8),
    videoUrl: it.v.url,
    coverUrl: it.v.cover || '',
    startMilsec: it.r.startMilsec,
    endMilsec: it.r.endMilsec,
    target: { c: it.c, cn: it.cn },
    context: [],
    contextStart: Math.max(0, (it.r.startMilsec || 0) / 1000 - 0.25),
    contextEnd: it.r.endMilsec ? it.r.endMilsec / 1000 + 0.5 : 0,
    targetIdx: 0,
  }
}

/** 实时检索 33台词：返回最多 3 条含目标词的影视台词 + 首条对应的视频与 5 句上下文 */
export function fetch33tc(word: string, signal?: AbortSignal, force = false): Promise<TcResult | null> {
  const key = String(word || '').trim().toLowerCase()
  if (!key) return Promise.resolve(null)
  if (!force) {
    const hit = cache.get(key)
    if (hit) return Promise.resolve(hit)
    const running = inflight.get(key)
    if (running) return running
  }
  let task: Promise<TcResult | null>
  task = runFetch33tc(word, key, signal, force).finally(() => {
    if (inflight.get(key) === task) inflight.delete(key)
  })
  if (!force) inflight.set(key, task)
  return task
}

async function runFetch33tc(word: string, key: string, signal?: AbortSignal, force = false): Promise<TcResult | null> {
  if (!force) {
    const overrides = await loadOverrides()
    if (overrides[key]?.sentences?.length) {
      cache.set(key, overrides[key])
      return overrides[key]
    }
  }

  const plans = [
    { exactFlag: 1, page: 1 },
    { exactFlag: 0, page: 1 },
    { exactFlag: 1, page: 2 },
  ]
  let all: ScoredItem[] = []
  for (const plan of plans) {
    if (signal?.aborted) return null
    try {
      const data = await tcRequest(
        '/search',
        {
          subtitleKeyword: word,
          exactFlag: plan.exactFlag,
          phraseMode: 0,
          addAiSubFlag: 0,
          page: plan.page,
          limit: 30,
        },
        signal
      )
      all = all.concat(scoreItems(Array.isArray(data?.list) ? data.list : [], word))
      const top = pickTop(all, 3)
      if (top.length >= 3 && top.every(it => it.c.length >= 25)) break
      if (!data?.hasMore && plan.exactFlag === 0) break
    } catch (err: any) {
      if (err?.name === 'AbortError') return null
      if (all.length === 0 && plan === plans[0]) continue
      break
    }
  }

  const candidates = pickTop(all, 50)
  if (!candidates.length) return null

  const prevOffset = batchOffset.get(key) ?? 0
  const offset = force ? (prevOffset + 1) % candidates.length : prevOffset % candidates.length
  batchOffset.set(key, offset)
  const picked: ScoredItem[] = []
  for (let i = 0; i < Math.min(3, candidates.length); i++) {
    picked.push(candidates[(offset + i) % candidates.length])
  }

  const video = toVideoInfo(picked[0])
  try {
    const from = Math.max(0, Math.floor((video.startMilsec - 10000) / 1000) * 1000)
    const to = Math.ceil((video.startMilsec + 40000) / 1000) * 1000
    const text = await tcText(`/video/vtt-subtitle/${video.videoId}-${from}-${to}.vtt`, signal)
    const win = buildWindow(parseVtt(text), video.startMilsec)
    if (win) {
      video.context = win.cues
      video.contextStart = win.start
      video.contextEnd = win.end
      video.targetIdx = win.targetIdx
    }
  } catch {
    // VTT 失败时仅展示目标句，视频仍可用
    video.context = [{ start: video.startMilsec, end: video.endMilsec, en: video.target.c, cn: video.target.cn }]
  }
  if (!video.context.length) {
    video.context = [{ start: video.startMilsec, end: video.endMilsec, en: video.target.c, cn: video.target.cn }]
  }

  const result: TcResult = {
    sentences: picked.map(it => ({ c: it.c, cn: it.cn })),
    video,
  }
  cache.set(key, result)
  return result
}
