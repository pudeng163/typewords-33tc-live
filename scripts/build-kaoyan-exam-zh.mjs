/**
 * 为「考研真题原句」生成逐句中译文（机器翻译）
 *
 * 输入：public/kaoyan-exam/passages.json（段落 + 逐句英文）
 * 产出：public/kaoyan-exam/zh.json
 *   { v: 1, items: [[句子0中文, 句子1中文, ...], ...] }  与 passages.json 一一对齐（同序、同长度）
 *
 * 译文在构建期离线生成，运行时按需懒加载（点击「显示中文」才下载），不依赖线上翻译服务。
 * 译文中译自英文原句，仅供学习参考。
 *
 * 用法：node scripts/build-kaoyan-exam-zh.mjs [--limit=N] [--concurrency=5]
 * 断点续传缓存：<workspace>/_inspect/ske_zh_cache.json（键为 "passageIdx:sentenceIdx"）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APP_ROOT = path.resolve(__dirname, '..')
const WORKSPACE = path.resolve(APP_ROOT, '..')
const PASSAGES_FILE = path.join(APP_ROOT, 'public/kaoyan-exam/passages.json')
const OUT_FILE = path.join(APP_ROOT, 'public/kaoyan-exam/zh.json')
const CACHE_FILE = path.join(WORKSPACE, '_inspect/ske_zh_cache.json')

const argv = process.argv.slice(2)
const argNum = (name, def) => {
  const hit = argv.find(a => a.startsWith('--' + name + '='))
  return hit ? Number(hit.split('=')[1]) : def
}
const LIMIT = argNum('limit', 0)
const CONCURRENCY = Math.max(1, argNum('concurrency', 5))

const passages = JSON.parse(fs.readFileSync(PASSAGES_FILE, 'utf8'))
const tasks = []
for (let pi = 0; pi < passages.length; pi++) {
  const x = passages[pi].x || []
  for (let si = 0; si < x.length; si++) tasks.push({ pi, si, en: x[si] })
}
console.log(`[zh] passages=${passages.length} sentences=${tasks.length}`)

let cache = {}
try {
  cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'))
} catch {
  cache = {}
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

function parseZh(j) {
  if (typeof j === 'string') return j.trim()
  if (!Array.isArray(j)) return ''
  // dict-chrome-ex: ["整段译文"]；gtx single: [[["译文","原文",...], ...]]
  if (typeof j[0] === 'string') return j.join('').trim()
  return j
    .map(c => (Array.isArray(c) && typeof c[0] === 'string' ? c[0] : ''))
    .join('')
    .trim()
}

/** 依次尝试多个免密钥翻译端点（优先 clients5 dict-chrome-ex，被限频时换 gtx single） */
async function translateOnce(text) {
  const q = encodeURIComponent(text)
  const endpoints = [
    'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=zh-CN&q=' + q,
    'https://translate.google.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' + q,
  ]
  let lastErr = null
  for (const url of endpoints) {
    const ac = new AbortController()
    const tm = setTimeout(() => ac.abort(), 20000)
    try {
      const r = await fetch(url, {
        signal: ac.signal,
        headers: { 'User-Agent': UA, Accept: 'application/json,text/plain,*/*' },
      })
      if (r.status === 429 || r.status === 503 || r.status === 403) {
        const e = new Error('rate-limited HTTP ' + r.status)
        e.rateLimited = true
        lastErr = e
        continue
      }
      if (!r.ok) {
        lastErr = new Error('HTTP ' + r.status)
        continue
      }
      const j = await r.json()
      const zh = parseZh(j)
      if (!zh) {
        lastErr = new Error('empty translation')
        continue
      }
      return zh
    } catch (e) {
      lastErr = e
    } finally {
      clearTimeout(tm)
    }
  }
  throw lastErr || new Error('all endpoints failed')
}

async function translateWithRetry(text) {
  let delay = 1200
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      return await translateOnce(text)
    } catch (e) {
      if (attempt === 4) throw e
      const wait = e && e.rateLimited ? Math.max(delay * 2, 4000) : delay
      await sleep(wait + Math.floor(Math.random() * 400))
      delay *= 2
    }
  }
  throw new Error('unreachable')
}

let pending = tasks.filter(t => !cache[t.pi + ':' + t.si])
if (LIMIT > 0) pending = pending.slice(0, LIMIT)
console.log(`[zh] cached=${tasks.length - pending.length} pending=${pending.length} concurrency=${CONCURRENCY}`)

let done = 0
let failed = 0
let cursor = 0
let dirty = 0
const total = pending.length
const t0 = Date.now()

function saveCache() {
  fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true })
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache))
  dirty = 0
}

async function worker() {
  while (true) {
    const i = cursor++
    if (i >= pending.length) return
    const t = pending[i]
    try {
      const zh = await translateWithRetry(t.en)
      cache[t.pi + ':' + t.si] = zh
      done++
      dirty++
    } catch (e) {
      failed++
      console.warn(`[zh] FAIL ${t.pi}:${t.si} ${String(e && e.message)} | ${t.en.slice(0, 60)}`)
    }
    if (dirty >= 40) {
      saveCache()
      const sec = ((Date.now() - t0) / 1000).toFixed(0)
      console.log(`[zh] progress ${done + failed}/${total} ok=${done} fail=${failed} ${sec}s`)
    }
    // 轻微节流，降低被限频概率
    await sleep(40 + Math.floor(Math.random() * 80))
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
saveCache()
console.log(`[zh] translated ok=${done} fail=${failed} in ${((Date.now() - t0) / 1000).toFixed(0)}s`)

// 输出对齐的 zh.json（仅当所有句子都有译文时才算完整；缺的留空字符串并告警）
const items = passages.map(p => (p.x || []).map(() => ''))
let missing = 0
for (const t of tasks) {
  const zh = cache[t.pi + ':' + t.si]
  if (zh) items[t.pi][t.si] = zh
  else missing++
}
if (missing > 0) {
  console.warn(`[zh] WARNING ${missing} sentences missing translation; run again to resume`)
}
fs.writeFileSync(OUT_FILE, JSON.stringify({ v: 1, generator: 'machine-translation', items }))
const kb = (fs.statSync(OUT_FILE).size / 1024).toFixed(0)
console.log(`[zh] wrote ${OUT_FILE} (${kb}KB) missing=${missing}`)
