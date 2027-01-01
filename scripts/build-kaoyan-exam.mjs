/**
 * 构建「考研真题原句」静态索引
 *
 * 数据来源：https://github.com/LIziak112/structured-kaoyan-english
 *   - 1998–2025 考研英语一/二 共 44 套真题结构化 JSON（试题数据自由使用，无附加限制）
 *   - 仓库 LICENSE.md：第一层「试题数据」作者不主张任何权利，可自由使用
 *
 * 用法：node scripts/build-kaoyan-exam.mjs [sourceDir]
 *   默认 sourceDir = <workspace>/_inspect/ske/data（不存在时自动从 jsDelivr 下载 44 套 JSON）
 *
 * 产出（public/kaoyan-exam/）：
 *   - passages.json  段落列表（含逐句切分结果与出处元数据）
 *   - words.json     词 → 命中位置 [[passageIdx, sentenceIdx], ...] + 命中的词形
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APP_ROOT = path.resolve(__dirname, '..')
const WORKSPACE = path.resolve(APP_ROOT, '..')
const SRC_DIR = path.resolve(process.argv[2] || path.join(WORKSPACE, '_inspect/ske/data'))
const OUT_DIR = path.join(APP_ROOT, 'public/kaoyan-exam')
const JS_DELIVR = 'https://cdn.jsdelivr.net/gh/LIziak112/structured-kaoyan-english@main/data'

const SET_IDS = []
for (let y = 1998; y <= 2009; y++) SET_IDS.push(String(y))
for (let y = 2010; y <= 2025; y++) { SET_IDS.push(y + '-1'); SET_IDS.push(y + '-2') }

/* ---------------- 1. 数据源（缺失时自动下载） ---------------- */
async function ensureSource() {
  fs.mkdirSync(SRC_DIR, { recursive: true })
  const missing = SET_IDS.filter(id => {
    const f = path.join(SRC_DIR, id + '.json')
    return !fs.existsSync(f) || fs.statSync(f).size < 10000
  })
  if (!missing.length) return
  console.log(`[source] downloading ${missing.length} sets from jsDelivr -> ${SRC_DIR}`)
  for (const id of missing) {
    const urls = [
      `${JS_DELIVR}/${id}/${id}.json`,
      `https://gh-proxy.com/https://raw.githubusercontent.com/LIziak112/structured-kaoyan-english/main/data/${id}/${id}.json`,
    ]
    let done = false
    for (const u of urls) {
      try {
        const ac = new AbortController()
        const tm = setTimeout(() => ac.abort(), 30000)
        const r = await fetch(u, { signal: ac.signal })
        clearTimeout(tm)
        if (!r.ok) continue
        const buf = Buffer.from(await r.arrayBuffer())
        if (buf.length < 10000) continue
        JSON.parse(buf.toString('utf8'))
        fs.writeFileSync(path.join(SRC_DIR, id + '.json'), buf)
        done = true
        break
      } catch { /* try next */ }
    }
    if (!done) throw new Error('下载失败: ' + id)
  }
}

/* ---------------- 2. 词表与词形 ---------------- */
function loadWordList(file) {
  const arr = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'public/dicts/en/word', file), 'utf8'))
  return arr.map(x => String(x.word || '').trim().toLowerCase()).filter(Boolean)
}

// 常见不规则动词 [base, past, pastParticiple]（多形式用空格分隔）
const IRREGULAR_VERBS = `arise arose arisen|awake awoke awoken|be was were been|bear bore borne born|beat beat beaten|become became become|begin began begun|bend bent bent|bet bet bet|bind bound bound|bite bit bitten|bleed bled bled|blow blew blown|break broke broken|breed bred bred|bring brought brought|broadcast broadcast broadcast|build built built|burn burnt burned burnt|burst burst burst|buy bought bought|cast cast cast|catch caught caught|choose chose chosen|cling clung clung|come came come|cost cost cost|creep crept crept|cut cut cut|deal dealt dealt|dig dug dug|do did done|draw drew drawn|dream dreamt dreamed dreamt|drink drank drunk|drive drove driven|dwell dwelt dwelt|eat ate eaten|fall fell fallen|feed fed fed|feel felt felt|fight fought fought|find found found|flee fled fled|fling flung flung|fly flew flown|forbid forbade forbidden|forecast forecast forecast|forget forgot forgotten|forgive forgave forgiven|freeze froze frozen|get got gotten|give gave given|go went gone|grind ground ground|grow grew grown|hang hung hung|have had had|hear heard heard|hide hid hidden|hit hit hit|hold held held|hurt hurt hurt|keep kept kept|kneel knelt knelt|know knew known|lay laid laid|lead led led|lean leant leaned leant|leap leapt leaped leapt|learn learnt learned learnt|leave left left|lend lent lent|let let let|lie lay lain lying|light lit lit|lose lost lost|make made made|mean meant meant|meet met met|mislead misled misled|mistake mistook mistaken|overcome overcame overcome|overhear overheard overheard|oversee oversaw overseen|overtake overtook overtaken|pay paid paid|prove proved proven|put put put|quit quit quit|read read read|rebuild rebuilt rebuilt|repay repaid repaid|rewrite rewrote rewritten|ride rode ridden|ring rang rung|rise rose risen|run ran run|saw sawed sawn|say said said|see saw seen|seek sought sought|sell sold sold|send sent sent|set set set|sew sewed sewn|shake shook shaken|shed shed shed|shine shone shone|shoot shot shot|show showed shown|shrink shrank shrunk|shut shut shut|sing sang sung|sink sank sunk|sit sat sat|sleep slept slept|slide slid slid|speak spoke spoken|speed sped sped|spell spelt spelled spelt|spend spent spent|spill spilt spilled spilt|spin spun spun|spit spat spat|split split split|spoil spoilt spoiled spoilt|spread spread spread|spring sprang sprung|stand stood stood|steal stole stolen|stick stuck stuck|sting stung stung|stink stank stunk|stride strode stridden|strike struck struck|string strung strung|strive strove striven|swear swore sworn|sweep swept swept|swell swelled swollen|swim swam swum|swing swung swung|take took taken|teach taught taught|tear tore torn|tell told told|think thought thought|throw threw thrown|thrust thrust thrust|tread trod trodden|undergo underwent undergone|understand understood understood|undertake undertook undertaken|uphold upheld upheld|upset upset upset|wear wore worn|weave wove woven|weep wept wept|win won won|wind wound wound|withdraw withdrew withdrawn|withhold withheld withheld|withstand withstood withstood|write wrote written|wake woke woken|weave wove woven|sew sewed sewn`
const IRREGULAR_PLURALS = `child children|man men|woman women|foot feet|tooth teeth|goose geese|mouse mice|louse lice|ox oxen|person people|phenomenon phenomena|criterion criteria|datum data|medium media|analysis analyses|basis bases|crisis crises|thesis theses|hypothesis hypotheses|diagnosis diagnoses|axis axes|cactus cacti|fungus fungi|nucleus nuclei|stimulus stimuli|syllabus syllabi|bacterium bacteria|curriculum curricula|memorandum memoranda|index indices|appendix appendices|formula formulae|antenna antennae|life lives|wife wives|knife knives|leaf leaves|half halves|wolf wolves|shelf shelves|thief thieves|self selves|loaf loaves|scarf scarves|sheaf sheaves|calf calves|elf elves`
const IRREGULAR_ADJ = `good better best|bad worse worst|far farther further farthest furthest|little less least|much more most|many more most|old elder older eldest oldest`

const irregular = new Map() // base -> Set(forms)
function addIrregular(base, forms) {
  const b = base.toLowerCase()
  if (!irregular.has(b)) irregular.set(b, new Set())
  for (const f of forms) if (f) irregular.get(b).add(f.toLowerCase())
}
for (const row of IRREGULAR_VERBS.split('|')) {
  const parts = row.trim().split(/\s+/)
  if (parts.length < 2) continue
  const [base, past, pp, ...extra] = parts
  addIrregular(base, [past, pp, ...extra])
  // "was were" 等合并形式
  if (past === 'was') addIrregular(base, ['was', 'were'])
}
for (const row of IRREGULAR_PLURALS.split('|')) {
  const [base, plural] = row.trim().split(/\s+/)
  if (base && plural) addIrregular(base, [plural])
}
for (const row of IRREGULAR_ADJ.split('|')) {
  const [base, ...rest] = row.trim().split(/\s+/)
  if (base && rest.length) addIrregular(base, rest)
}

const VOWELS = 'aeiou'
function isConsonant(ch) { return /[a-z]/.test(ch) && !VOWELS.includes(ch) }

/** 生成一个单词的规则屈折变化（过去式/分词/复数/三单/进行时/比较级/最高级/副词） */
function inflections(word) {
  const w = word.toLowerCase()
  const out = new Set([w])
  const len = w.length
  if (!/^[a-z]+$/.test(w) || len < 2) return out
  // 复数 / 三单
  if (/(s|x|z|ch|sh)$/.test(w)) out.add(w + 'es')
  else if (/[^aeiou]y$/.test(w)) out.add(w.slice(0, -1) + 'ies')
  else if (/o$/.test(w)) { out.add(w + 's'); out.add(w + 'es') }
  else out.add(w + 's')
  // 过去式 / 过去分词
  if (/e$/.test(w)) out.add(w + 'd')
  else if (/[^aeiou]y$/.test(w)) out.add(w.slice(0, -1) + 'ied')
  else if (len >= 3 && isConsonant(w[len - 1]) && VOWELS.includes(w[len - 2]) && isConsonant(w[len - 3]) && !/[wxy]$/.test(w)) out.add(w + w[len - 1] + 'ed')
  else out.add(w + 'ed')
  // 现在分词
  if (/ie$/.test(w)) out.add(w.slice(0, -2) + 'ying')
  else if (/[^e]e$/.test(w)) out.add(w.slice(0, -1) + 'ing')
  else if (len >= 3 && isConsonant(w[len - 1]) && VOWELS.includes(w[len - 2]) && isConsonant(w[len - 3]) && !/[wxy]$/.test(w)) out.add(w + w[len - 1] + 'ing')
  else out.add(w + 'ing')
  // 比较级 / 最高级（短词）
  if (len <= 8 && !/(ed|ing|ly|ous|ive|al|ic|able|ible|ment|ness|tion|sion)$/.test(w)) {
    if (/e$/.test(w)) { out.add(w + 'r'); out.add(w + 'st') }
    else if (/[^aeiou]y$/.test(w)) { out.add(w.slice(0, -1) + 'ier'); out.add(w.slice(0, -1) + 'iest') }
    else if (len >= 3 && isConsonant(w[len - 1]) && VOWELS.includes(w[len - 2]) && isConsonant(w[len - 3]) && !/[wxy]$/.test(w)) { out.add(w + w[len - 1] + 'er'); out.add(w + w[len - 1] + 'est') }
    else { out.add(w + 'er'); out.add(w + 'est') }
  }
  // 副词
  if (/[^aeiou]y$/.test(w) && len > 3) out.add(w.slice(0, -1) + 'ily')
  else if (/ll$/.test(w)) out.add(w + 'y')
  else if (/[^e]e$/.test(w) && len > 4) out.add(w.slice(0, -1) + 'ly')
  else out.add(w + 'ly')
  return out
}

/* ---------------- 3. 文本规范化与分句 ---------------- */
function normalizeParagraph(raw) {
  let t = String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\{\{\d+\}\}/g, ' ______ ')
    .replace(/\u202c/g, '')
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\n+/g, ' ')
    .trim()
  // 去除题号前缀，如 "31）" "32) " "Text 1 "
  t = t.replace(/^\(?\d{1,2}\s*[)）]\s*/, '')
  t = t.replace(/^Text\s+\d+\s*/i, '')
  // 圈码分段标记（①②③…）视作句界
  t = t.replace(/\s*[①②③④⑤⑥⑦⑧⑨⑩]\s*/g, ' § ')
  return t
}

const ABBREV_RE = /(?:^|[\s(])(?:mr|mrs|ms|dr|prof|sr|jr|st|mt|vs|etc|e\.g|i\.e|u\.s|u\.k|a\.m|p\.m|no|fig|inc|ltd|co|dept|univ|pp|p|vol|ch|sec|gen|gov|sen|rep|pres|rev|ed|approx|etal|al|ca|cf|ed|eds|trans|min|max|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.$/i

function splitSentences(text) {
  const out = []
  let cur = ''
  const isBoundaryAfter = (i) => {
    // 找到标点后跳过闭合引号/括号后的字符
    let j = i + 1
    while (j < text.length && /["”’)\]]/.test(text[j])) j++
    if (j >= text.length) return { boundary: true, end: j }
    const next = text[j]
    if (next !== ' ') return { boundary: false, end: j }
    while (j < text.length && text[j] === ' ') j++
    if (j >= text.length) return { boundary: true, end: j }
    const nc = text[j]
    return { boundary: /[A-Z0-9"“'‘(\[§]/.test(nc), end: j }
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '§') {
      if (cur.trim()) out.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
    if (ch === '.' || ch === '!' || ch === '?') {
      // 省略号
      if (ch === '.' && text[i + 1] === '.') {
        while (text[i + 1] === '.') { i++; cur += text[i] }
        continue
      }
      // 小数点
      if (ch === '.' && /\d/.test(text[i - 1] || '') && /\d/.test(text[i + 1] || '')) continue
      // 缩写
      if (ch === '.') {
        const tail = cur.slice(-12)
        if (ABBREV_RE.test(tail)) continue
        // 单个大写字母（人名缩写 J. K.）或 U.S. / D. C. 等
        if (/(?:^|[\s(])[A-Z]\.$/.test(cur.slice(-3)) && /^\s*[A-Z]/.test(text.slice(i + 1))) continue
      }
      const { boundary, end } = isBoundaryAfter(i)
      if (boundary) {
        // 把闭合引号/括号带进当前句
        while (i + 1 < end && /["”’)\]]/.test(text[i + 1])) { i++; cur += text[i] }
        if (cur.trim()) out.push(cur.trim())
        cur = ''
        while (i + 1 < text.length && text[i + 1] === ' ') i++
      }
    }
  }
  if (cur.trim()) out.push(cur.trim())
  return out.filter(s => s.length > 0)
}

/* ---------------- 4. 采集段落 ---------------- */
const PART_MAP = {
  cloze: { part: 'cloze', label: '完形填空' },
  reading: { part: 'reading', label: '阅读理解 Part A' },
  gap_fill: { part: 'partB', label: '新题型 Part B' },
  heading_matching: { part: 'partB', label: '新题型 Part B' },
  ordering: { part: 'partB', label: '新题型 Part B' },
  matching: { part: 'partB', label: '新题型 Part B' },
  translation_sentences: { part: 'translation', label: '翻译' },
  translation_full: { part: 'translation', label: '翻译' },
  translation: { part: 'translation', label: '翻译' },
}

function collectPassages() {
  const passages = []
  for (const id of SET_IDS) {
    const file = path.join(SRC_DIR, id + '.json')
    if (!fs.existsSync(file)) { console.warn('[warn] missing ' + id); continue }
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    const year = Number(j.year) || Number(id.split('-')[0])
    const exam = id.endsWith('-2') ? '英语二' : '英语一'
    for (const sec of j.sections || []) {
      for (const g of sec.groups || []) {
        let meta = PART_MAP[g.type]
        if (!meta && Array.isArray(g.passage)) {
          // 少数卷子（如 2023-2 阅读）缺 type 字段，按标题/章节兜底识别
          if (/^Text\s*\d+/i.test(g.title || '')) meta = PART_MAP.reading
          else if (/translation/i.test(sec.title || '')) meta = PART_MAP.translation
        }
        if (!meta || !Array.isArray(g.passage)) continue
        let title = String(g.title || '').trim()
        let items = g.passage.map(x => String(x || ''))
        // Part B 新题型：首段常为文章标题（无句末标点）
        if (meta.part === 'partB' && items.length > 1) {
          const first = normalizeParagraph(items[0])
          if (first && !/[.!?]$/.test(first) && first.length <= 90) {
            if (!title) title = first.replace(/[?？]$/, '')
            items = items.slice(1)
          }
        }
        items.forEach((raw, pi) => {
          let text = normalizeParagraph(raw)
          if (!text || text.length < 2) return
          // 翻译题原文里混有题号，如 "(46) he believes" / "34 ）"，去掉避免打断句子
          if (meta.part === 'translation') text = text.replace(/\s*\(\d{1,2}\)\s*/g, ' ')
          // 文章标题 / 小标题 / 空段占位（______）不当作正文句子收录
          if (text.length <= 100 && !/[.!?:…]["”’)]?$/.test(text)) return
          if (text.length <= 50 && /\?["”’)]?$/.test(text)) return
          const sents = splitSentences(text)
            .map(s => s.replace(/^\s*\(?\d{1,2}\s*[)）]\s*/, '').trim())
            .filter(s => s && /[A-Za-z]/.test(s))
          if (!sents.length) return
          passages.push({ set: id, year, exam, part: meta.part, title, pi, sents })
        })
      }
    }
  }
  return passages
}

/* ---------------- 5. 词形 → 单词 映射，扫描命中 ---------------- */
function buildFormIndex(wordKeys) {
  const formMap = new Map() // surface -> Set(base)
  const add = (form, base) => {
    const f = form.toLowerCase()
    if (!f || !/^[a-z]+(?:'[a-z]+)?$/.test(f)) return
    if (!formMap.has(f)) formMap.set(f, new Set())
    formMap.get(f).add(base)
  }
  for (const base of wordKeys) {
    for (const f of inflections(base)) add(f, base)
    const irr = irregular.get(base)
    if (irr) for (const f of irr) add(f, base)
  }
  return formMap
}

function tokenize(sentence) {
  const tokens = sentence.toLowerCase().match(/[a-z]+(?:['’\-][a-z]+)*/g) || []
  return tokens
}

function scanPassages(passages, wordKeys) {
  const formMap = buildFormIndex(wordKeys)
  const phraseWords = wordKeys.filter(w => /^[a-z]+(?:-[a-z]+)+$/.test(w))
  const phraseRes = phraseWords.map(w => {
    const parts = w.split(/[^a-z]+/).filter(Boolean).map(escapeRe)
    return { base: w, re: new RegExp('(?<![a-z])' + parts.join('[\\s\\-]+') + '(?![a-z])', 'i') }
  })
  const hits = new Map() // base -> Array<[pIdx, sIdx]>
  const matchedForms = new Map() // base -> Set(form)
  const seen = new Set() // `${base}|${p}|${s}`
  const pushHit = (base, form, p, s) => {
    const k = base + '|' + p + '|' + s
    if (seen.has(k)) return
    seen.add(k)
    if (!hits.has(base)) hits.set(base, [])
    hits.get(base).push([p, s])
    if (!matchedForms.has(base)) matchedForms.set(base, new Set())
    matchedForms.get(base).add(form)
  }
  passages.forEach((p, pIdx) => {
    p.sents.forEach((sent, sIdx) => {
      const low = sent.toLowerCase()
      for (const tokRaw of tokenize(sent)) {
        const tok = tokRaw.replace(/’/g, "'")
        const variants = [tok]
        if (tok.endsWith("'s")) variants.push(tok.slice(0, -2))
        if (tok.includes('-')) variants.push(...tok.split('-').filter(Boolean))
        for (const v of variants) {
          const bases = formMap.get(v)
          if (bases) for (const b of bases) pushHit(b, v, pIdx, sIdx)
        }
      }
      for (const { base, re } of phraseRes) {
        if (low.includes(base.slice(0, 3)) && re.test(sent)) pushHit(base, base, pIdx, sIdx)
      }
    })
  })
  return { hits, matchedForms }
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

/* ---------------- 6. 排序与输出 ---------------- */
const PART_PRIORITY = { reading: 0, partB: 1, translation: 2, cloze: 3 }

function sortHits(passages, hits) {
  // 先按年份从新到旧重建段落顺序，保证数组下标与重排后一致
  const indexed = passages.map((p, i) => ({ p, i, hits: [] }))
  for (const [base, list] of hits) {
    for (const [p, s] of list) indexed[p].hits.push({ base, s })
  }
  const order = indexed
    .filter(x => x.hits.length)
    .sort((a, b) =>
      (b.p.year - a.p.year) ||
      (PART_PRIORITY[a.p.part] - PART_PRIORITY[b.p.part]) ||
      (a.p.set.localeCompare(b.p.set)) ||
      (a.p.pi - b.p.pi) ||
      (a.p.title.localeCompare(b.p.title)))
  const newPassages = order.map(x => x.p)
  const newHits = new Map()
  order.forEach((x, newIdx) => {
    for (const h of x.hits) {
      if (!newHits.has(h.base)) newHits.set(h.base, [])
      newHits.get(h.base).push([newIdx, h.s])
    }
  })
  for (const list of newHits.values()) list.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  return { passages: newPassages, hits: newHits }
}

function main() {
  const kao = loadWordList('KaoYan_3_T.json')
  const cet4 = loadWordList('CET4_T.json')
  const wordKeys = [...new Set([...kao, ...cet4])]
  console.log(`[words] KaoYan ${kao.length} + CET4 ${cet4.length} -> unique ${wordKeys.length}`)

  const passages = collectPassages()
  console.log(`[passages] ${passages.length} paragraphs from 44 sets`)

  const { hits, matchedForms } = scanPassages(passages, wordKeys)
  const sorted = sortHits(passages, hits)

  fs.mkdirSync(OUT_DIR, { recursive: true })
  const outPassages = sorted.passages.map(p => ({ s: p.set, y: p.year, e: p.exam, p: p.part, t: p.title || '', i: p.pi, x: p.sents }))
  const outWords = {}
  for (const base of Object.keys(Object.fromEntries(sorted.hits)).sort()) {
    outWords[base] = {
      f: [...(matchedForms.get(base) || [])].sort(),
      h: sorted.hits.get(base),
    }
  }
  fs.writeFileSync(path.join(OUT_DIR, 'passages.json'), JSON.stringify(outPassages))
  fs.writeFileSync(path.join(OUT_DIR, 'words.json'), JSON.stringify({ v: 1, words: outWords }))

  const size = f => (fs.statSync(path.join(OUT_DIR, f)).size / 1024).toFixed(0) + 'KB'
  const hitWords = Object.keys(outWords).length
  const kaoHit = kao.filter(w => outWords[w]).length
  const cetHit = cet4.filter(w => outWords[w]).length
  const statements = Object.values(outWords).reduce((a, b) => a + b.h.length, 0)
  console.log(`[index] words with hits ${hitWords}; KaoYan ${kaoHit}/${kao.length} (${(kaoHit / kao.length * 100).toFixed(1)}%), CET4 ${cetHit}/${cet4.length} (${(cetHit / cet4.length * 100).toFixed(1)}%); hit refs ${statements}`)
  console.log(`[out] passages.json ${size('passages.json')}, words.json ${size('words.json')}`)
}

ensureSource().then(main).catch(e => { console.error(e); process.exit(1) })
