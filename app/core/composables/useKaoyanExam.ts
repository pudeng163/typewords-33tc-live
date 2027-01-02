/**
 * 考研真题原句：根据当前单词，在 1998–2025 考研英语一/二 44 套真题文章里
 * 找到包含该词的句子及其所在段落/出处。
 *
 * 数据由 scripts/build-kaoyan-exam.mjs 生成到 public/kaoyan-exam/：
 *   - words.json     词 → 命中的词形 + [[段落下标, 句子下标], ...]
 *   - passages.json  段落列表（出处元数据 + 逐句切分）
 * 中文译文由 scripts/build-kaoyan-exam-zh.mjs 生成：
 *   - zh.json        逐句中译文（点击「显示中文」时懒加载）
 */

export type KaoyanExamPart = 'reading' | 'partB' | 'cloze' | 'translation'

export interface KaoyanExamRawPassage {
  s: string
  y: number
  e: string
  p: KaoyanExamPart
  t: string
  i: number
  x: string[]
}

interface KaoyanExamWordEntry {
  f?: string[]
  h?: [number, number][]
}

export interface KaoyanExamQuote {
  /** 命中的词形（用于高亮） */
  forms: string[]
  /** 命中所在句子 */
  en: string
  /** 出处，如「2012 英语一 · 阅读理解 Text 3」 */
  source: string
  year: number
  exam: string
  part: KaoyanExamPart
  title: string
  /** 所在段落的全部句子 */
  paragraphSents: string[]
  /** 命中句在段落中的下标 */
  sentenceIndex: number
  /** 段落序号（从 0 开始） */
  paragraphIndex: number
  /** 在 passages.json 中的下标（用于查中文译文） */
  passageIndex: number
}

export interface KaoyanExamHighlightSegment {
  t: string
  hit: boolean
}

const ENABLED_KEY = 'typewords_use_kaoyan_exam'
const WORDS_URL = '/kaoyan-exam/words.json'
const PASSAGES_URL = '/kaoyan-exam/passages.json'
const ZH_URL = '/kaoyan-exam/zh.json'

let wordsData: Record<string, KaoyanExamWordEntry> | null = null
let passagesData: KaoyanExamRawPassage[] | null = null
let loadPromise: Promise<void> | null = null
const quoteCache = new Map<string, KaoyanExamQuote[]>()

/** 逐句中译文（与 passages.json 同序对齐），仅在点击「显示中文」后懒加载 */
let zhData: string[][] | null = null
let zhLoadPromise: Promise<string[][] | null> | null = null

/**
 * 懒加载真题中文译文（按需下载 zh.json，加载成功后常驻内存）。
 * 失败返回 null，并允许下次点击重试。
 */
export function loadKaoyanExamZh(): Promise<string[][] | null> {
  if (zhData) return Promise.resolve(zhData)
  if (zhLoadPromise) return zhLoadPromise
  if (typeof window === 'undefined') return Promise.resolve(null)
  zhLoadPromise = fetch(ZH_URL, { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null))
    .then(j => {
      const items = j && (j.items || j)
      if (Array.isArray(items) && items.length) {
        zhData = items
        return zhData
      }
      zhLoadPromise = null
      return null
    })
    .catch(() => {
      zhLoadPromise = null
      return null
    })
  return zhLoadPromise
}

export function isKaoyanExamEnabled(): boolean {
  if (typeof localStorage === 'undefined') return true
  return localStorage.getItem(ENABLED_KEY) !== '0'
}

export function setKaoyanExamEnabled(enabled: boolean) {
  if (typeof localStorage === 'undefined') return
  if (enabled) localStorage.removeItem(ENABLED_KEY)
  else localStorage.setItem(ENABLED_KEY, '0')
}

function ensureLoaded(): Promise<void> {
  if (loadPromise) return loadPromise
  if (typeof window === 'undefined') return Promise.resolve()
  loadPromise = Promise.all([
    fetch(WORDS_URL, { cache: 'no-cache' })
      .then(r => (r.ok ? r.json() : { words: {} }))
      .then(j => {
        wordsData = (j && j.words) || {}
        quoteCache.clear()
      })
      .catch(() => {
        wordsData = {}
      }),
    fetch(PASSAGES_URL, { cache: 'no-cache' })
      .then(r => (r.ok ? r.json() : []))
      .then(j => {
        passagesData = Array.isArray(j) ? j : []
        quoteCache.clear()
      })
      .catch(() => {
        passagesData = []
      }),
  ]).then(() => {
    // 下载失败时允许下次重试
    if (!wordsData || !passagesData) loadPromise = null
    else if (Object.keys(wordsData).length === 0) loadPromise = null
  })
  return loadPromise
}

/** 预加载真题索引（练习页初始化时调用，避免切词时等待） */
export function preloadKaoyanExam() {
  if (!isKaoyanExamEnabled()) return
  if (typeof window === 'undefined') return
  ensureLoaded().catch(() => {})
}

function normalizeWord(word: string) {
  return String(word || '')
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
}

/** 自定义词库里的词可能不是原形，尝试还原后再查索引 */
function lemmaCandidates(w: string): string[] {
  const out = new Set<string>()
  if (w.length > 3 && w.endsWith('ies')) out.add(w.slice(0, -3) + 'y')
  if (w.length > 3 && w.endsWith('ied')) out.add(w.slice(0, -3) + 'y')
  if (w.endsWith('es')) out.add(w.slice(0, -2))
  if (w.endsWith('s')) out.add(w.slice(0, -1))
  if (w.endsWith('ed')) {
    const st = w.slice(0, -2)
    out.add(st)
    out.add(w.slice(0, -1))
    if (st.length > 2 && st[st.length - 1] === st[st.length - 2]) out.add(st.slice(0, -1))
  }
  if (w.endsWith('ing')) {
    const st = w.slice(0, -3)
    out.add(st)
    out.add(st + 'e')
    if (st.length > 2 && st[st.length - 1] === st[st.length - 2]) out.add(st.slice(0, -1))
  }
  if (w.endsWith('ly')) out.add(w.slice(0, -2))
  if (w.endsWith('er')) out.add(w.slice(0, -2))
  if (w.endsWith('est')) out.add(w.slice(0, -3))
  return [...out]
}

function partLabel(p: KaoyanExamRawPassage) {
  if (p.p === 'reading') return p.t ? `阅读理解 ${p.t}` : '阅读理解'
  if (p.p === 'partB') return '新题型 Part B'
  if (p.p === 'cloze') return '完形填空'
  return '翻译'
}

function buildQuotes(word: string): KaoyanExamQuote[] | null {
  if (!wordsData || !passagesData) return null
  const key = normalizeWord(word)
  if (!key) return []
  let entry = wordsData[key]
  let matchedKey = key
  if (!entry) {
    for (const cand of lemmaCandidates(key)) {
      if (wordsData[cand]) {
        entry = wordsData[cand]
        matchedKey = cand
        break
      }
    }
  }
  const hits = entry?.h
  if (!hits?.length) return []
  const forms = entry?.f?.length ? [...entry.f] : [matchedKey]
  const quotes: KaoyanExamQuote[] = []
  for (const [pi, si] of hits) {
    const p = passagesData[pi]
    if (!p || !p.x?.[si]) continue
    quotes.push({
      forms,
      en: p.x[si],
      source: `${p.y} ${p.e} · ${partLabel(p)}`,
      year: p.y,
      exam: p.e,
      part: p.p,
      title: p.t || '',
      paragraphSents: p.x,
      sentenceIndex: si,
      paragraphIndex: p.i,
      passageIndex: pi,
    })
  }
  return quotes
}

/** 同步读取已加载的真题原句（未加载或未命中返回 null / []） */
export function peekKaoyanExamQuotes(word: string): KaoyanExamQuote[] | null {
  if (!wordsData || !passagesData) return null
  const key = normalizeWord(word)
  if (!key) return []
  if (quoteCache.has(key)) return quoteCache.get(key)!
  const quotes = buildQuotes(key) || []
  quoteCache.set(key, quotes)
  return quotes
}

/** 异步获取某单词在考研真题中的原句（按出题年份从新到旧、阅读优先排序） */
export async function fetchKaoyanExamQuotes(word: string): Promise<KaoyanExamQuote[]> {
  if (typeof window === 'undefined') return []
  await ensureLoaded()
  const peek = peekKaoyanExamQuotes(word)
  return peek || []
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 把句子按命中的词形切成高亮片段；masked=true 时把命中词替换为下划线（避免拼写/听写阶段泄露答案） */
export function splitExamHighlight(
  sentence: string,
  forms: string[],
  masked = false
): KaoyanExamHighlightSegment[] {
  const text = String(sentence || '')
  if (!text) return []
  const valid = [...new Set((forms || []).map(f => normalizeWord(f)).filter(f => /^[a-z]+(?:'[a-z]+)?$/.test(f)))].sort(
    (a, b) => b.length - a.length
  )
  if (!valid.length) return [{ t: text, hit: false }]
  const re = new RegExp('\\b(' + valid.map(escapeRegExp).join('|') + ')\\b', 'gi')
  const out: KaoyanExamHighlightSegment[] = []
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: text.slice(last, m.index), hit: false })
    out.push({ t: masked ? '_'.repeat(m[0].length) : m[0], hit: true })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ t: text.slice(last), hit: false })
  return out
}
