<script setup lang="ts">
/**
 * 考研真题原句：展示当前单词在 1998–2025 考研英语真题文章中的原句、出处与所在段落
 */
import { computed, ref, watch } from 'vue'
import { VolumeIcon } from '@/base'
import {
  fetchKaoyanExamQuotes,
  loadKaoyanExamZh,
  peekKaoyanExamQuotes,
  splitExamHighlight,
  type KaoyanExamQuote,
} from '@/core/composables/useKaoyanExam.ts'

interface IProps {
  word: string
  /** 拼写/听写等测试阶段为 true：命中的目标词显示为下划线，避免泄露答案 */
  masked?: boolean
}

const props = withDefaults(defineProps<IProps>(), { masked: false })
const emit = defineEmits<{
  play: [text: string]
  /** 当前单词命中的真题原句条数（0 表示无命中） */
  count: [count: number]
}>()

const quotes = ref<KaoyanExamQuote[]>([])
const index = ref(0)
const expanded = ref(false)
let seq = 0

/** 中文译文默认不显示，用户点击「显示中文」才展开（首次点击时懒加载 zh.json） */
const showZh = ref(false)
const zhLoading = ref(false)
const zhError = ref(false)
const zhItems = ref<string[][] | null>(null)

const current = computed<KaoyanExamQuote | null>(() => quotes.value[index.value] || null)

const sentenceSegments = computed(() => {
  const q = current.value
  return q ? splitExamHighlight(q.en, q.forms, props.masked) : []
})

const zhSentence = computed(() => {
  const q = current.value
  const items = zhItems.value
  if (!q || !items) return ''
  return items[q.passageIndex]?.[q.sentenceIndex] || ''
})

const paragraphRows = computed(() => {
  const q = current.value
  if (!q) return []
  const items = showZh.value ? zhItems.value : null
  return q.paragraphSents.map((s, i) => ({
    index: i,
    isTarget: i === q.sentenceIndex,
    segments: splitExamHighlight(s, q.forms, props.masked),
    zh: items?.[q.passageIndex]?.[i] || '',
  }))
})

function resetZh() {
  showZh.value = false
  zhError.value = false
}

async function toggleZh() {
  if (showZh.value) {
    showZh.value = false
    return
  }
  zhError.value = false
  showZh.value = true
  if (zhItems.value) return
  zhLoading.value = true
  try {
    const items = await loadKaoyanExamZh()
    if (items) zhItems.value = items
    else {
      showZh.value = false
      zhError.value = true
    }
  } finally {
    zhLoading.value = false
  }
}

function prevQuote() {
  if (!quotes.value.length) return
  index.value = (index.value - 1 + quotes.value.length) % quotes.value.length
  resetZh()
}

function nextQuote() {
  if (!quotes.value.length) return
  index.value = (index.value + 1) % quotes.value.length
  resetZh()
}

function toggleExpanded() {
  expanded.value = !expanded.value
}

function load(word: string) {
  const mySeq = ++seq
  index.value = 0
  expanded.value = false
  resetZh()
  const peek = peekKaoyanExamQuotes(word)
  if (peek) {
    quotes.value = peek
    emit('count', peek.length)
    return
  }
  quotes.value = []
  emit('count', 0)
  fetchKaoyanExamQuotes(word)
    .then(res => {
      if (mySeq !== seq) return
      quotes.value = res
      emit('count', res.length)
    })
    .catch(() => {
      if (mySeq !== seq) return
      quotes.value = []
      emit('count', 0)
    })
}

watch(
  () => props.word,
  w => load(w),
  { immediate: true }
)
</script>

<template>
  <div v-if="current" class="kaoyan-exam">
    <div class="kc-head">
      <span class="kc-badge">考研真题</span>
      <span class="kc-source">{{ current.source }}</span>
      <span class="kc-grow"></span>
      <VolumeIcon :simple="false" title="朗读原句" @click.stop="emit('play', current.en)" />
    </div>

    <p class="kc-sentence">
      <template v-for="(seg, i) in sentenceSegments" :key="i">
        <mark v-if="seg.hit" class="kc-hit">{{ seg.t }}</mark>
        <template v-else>{{ seg.t }}</template>
      </template>
    </p>

    <p v-if="showZh" class="kc-zh">
      <template v-if="zhLoading">中文翻译加载中…</template>
      <template v-else>{{ zhSentence || '（本句暂无中文翻译）' }}</template>
    </p>
    <p v-else-if="zhError" class="kc-zh is-error">中文翻译加载失败，再点一次「显示中文」重试</p>

    <div class="kc-actions">
      <template v-if="quotes.length > 1">
        <button type="button" class="kc-btn" title="上一句" @click.stop="prevQuote">‹ 上一句</button>
        <span class="kc-count">{{ index + 1 }} / {{ quotes.length }}</span>
        <button type="button" class="kc-btn" title="下一句" @click.stop="nextQuote">下一句 ›</button>
      </template>
      <span class="kc-grow"></span>
      <button
        type="button"
        class="kc-btn"
        :class="{ 'is-on': showZh }"
        title="显示或隐藏本句的中文翻译（默认不显示）"
        @click.stop="toggleZh"
      >
        {{ showZh ? '隐藏中文' : '显示中文' }}
      </button>
      <button type="button" class="kc-btn" @click.stop="toggleExpanded">
        {{ expanded ? '收起整段' : '展开整段' }}
      </button>
    </div>

    <div v-if="expanded" class="kc-paragraph">
      <p
        v-for="row in paragraphRows"
        :key="row.index"
        class="kc-para-sent"
        :class="{ 'is-target': row.isTarget }"
      >
        <template v-for="(seg, i) in row.segments" :key="i">
          <mark v-if="seg.hit" class="kc-hit">{{ seg.t }}</mark>
          <template v-else>{{ seg.t }}</template>
        </template>
        <span v-if="row.zh" class="kc-para-zh">{{ row.zh }}</span>
      </p>
    </div>
  </div>
</template>

<style scoped lang="scss">
.kaoyan-exam {
  margin: 4px 0 8px;
  padding: 8px 12px;
  border: 1px solid var(--color-line);
  border-left: 3px solid var(--color-link);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-link) 5%, transparent);
  text-align: left;
  font-family: var(--en-article-family);

  .kc-head {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;
  }

  .kc-badge {
    flex-shrink: 0;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 11px;
    line-height: 16px;
    color: var(--color-link);
    background: color-mix(in srgb, var(--color-link) 12%, transparent);
    font-family: inherit;
  }

  .kc-source {
    font-size: 12px;
    color: var(--color-sub-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .kc-grow {
    flex: 1;
  }

  .kc-sentence {
    margin: 0;
    font-size: 15px;
    line-height: 1.7;
    color: var(--color-font-2);
    word-break: break-word;
  }

  .kc-hit {
    background: transparent;
    color: var(--color-link);
    font-weight: 600;
    border-bottom: 2px solid color-mix(in srgb, var(--color-link) 55%, transparent);
    padding: 0 1px;
  }

  .kc-zh {
    margin: 4px 0 0;
    font-size: 13px;
    line-height: 1.7;
    color: var(--color-sub-text);
    font-family: var(--zh-article-family);
    word-break: break-word;

    &.is-error {
      font-size: 12px;
    }
  }

  .kc-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
  }

  .kc-count {
    font-size: 11px;
    color: var(--color-sub-text);
    min-width: 36px;
    text-align: center;
  }

  .kc-btn {
    border: 1px solid var(--color-line);
    background: var(--color-card-bg);
    color: var(--color-sub-text);
    border-radius: 6px;
    padding: 2px 8px;
    font-size: 11px;
    line-height: 16px;
    cursor: pointer;
    font-family: inherit;

    &:hover {
      color: var(--color-link);
      border-color: var(--color-link);
    }

    &.is-on {
      color: var(--color-link);
      border-color: var(--color-link);
    }
  }

  .kc-paragraph {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px dashed var(--color-line);
  }

  .kc-para-sent {
    margin: 0 0 4px;
    font-size: 13px;
    line-height: 1.7;
    color: var(--color-sub-text);
    word-break: break-word;

    &:last-child {
      margin-bottom: 0;
    }

    &.is-target {
      color: var(--color-font-2);
    }
  }

  .kc-para-zh {
    display: block;
    margin-top: 1px;
    font-size: 12px;
    line-height: 1.6;
    color: var(--color-sub-text);
    opacity: 0.9;
    font-family: var(--zh-article-family);
  }
}

@media (max-width: 768px) {
  .kaoyan-exam {
    padding: 8px 10px;

    .kc-sentence {
      font-size: 14px;
    }
  }
}
</style>
