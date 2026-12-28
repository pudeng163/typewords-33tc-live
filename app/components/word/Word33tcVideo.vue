<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { TcVideoInfo } from '@/core/types/types.ts'

const props = defineProps<{
  video: TcVideoInfo
  word: string
  phonetic?: string
}>()

const emit = defineEmits<{
  disable: []
  refresh: []
}>()

const videoEl = ref<HTMLVideoElement | null>(null)
const activeCueIdx = ref(0)
const attached = ref(false)
const isPlaying = ref(false)
const loading = ref(false)
const errorMsg = ref('')
let hls: any = null
let scriptPromise: Promise<void> | null = null

function ensureHlsScript(): Promise<void> {
  if ((window as any).Hls) return Promise.resolve()
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = '/libs/hls.min.js'
      s.onload = () => resolve()
      s.onerror = () => reject(new Error('HLS 脚本加载失败'))
      document.head.appendChild(s)
    })
  }
  return scriptPromise
}

const cues = computed(() => props.video?.context || [])

/** 目标句（当前单词所在的台词），供左侧信息栏展示 */
const targetCue = computed(() => {
  const list = cues.value
  if (!list.length) {
    return { en: props.video?.target?.c || '', cn: props.video?.target?.cn || '', start: 0 }
  }
  return list[props.video.targetIdx] ?? list.find(c => c.en === props.video.target?.c) ?? list[0]
})

function esc(s: string): string {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

function highlight(text: string): string {
  const w = String(props.word || '').toLowerCase()
  if (!w) return esc(text)
  const stem = w.length >= 5 ? w.slice(0, Math.max(4, w.length - 2)) : w
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return esc(text).replace(new RegExp('(' + escaped + '[A-Za-z]*)', 'ig'), '<mark>$1</mark>')
}

function seekTo(startSec: number) {
  const v = videoEl.value
  if (!v || !attached.value) return
  try {
    v.currentTime = Math.max(0, startSec - 0.05)
  } catch {
    // ignore seek errors before metadata loaded
  }
}

function sectionStart(): number {
  return Math.max(0, props.video?.contextStart || props.video?.startMilsec / 1000 - 0.25)
}

/** 重播本段（从上下文的开头开始） */
function replaySection() {
  const start = sectionStart()
  if (!attached.value) {
    startPlay()
    setTimeout(() => seekTo(start), 250)
    return
  }
  seekTo(start)
  try {
    videoEl.value?.play()
  } catch {
    // ignore
  }
}

function onCueClick(startMs: number) {
  const idx = cues.value.findIndex(c => c.start === startMs)
  if (idx >= 0) activeCueIdx.value = idx
  if (!attached.value) {
    startPlay()
    setTimeout(() => seekTo(startMs / 1000), 250)
    return
  }
  seekTo(startMs / 1000)
  try {
    videoEl.value?.play()
  } catch {
    // ignore
  }
}

function onTimeUpdate() {
  const v = videoEl.value
  if (!v) return
  const t = v.currentTime * 1000
  let idx = 0
  for (let k = 0; k < cues.value.length; k++) {
    if (t >= cues.value[k].start - 70) idx = k
  }
  activeCueIdx.value = idx
  const end = props.video.contextEnd
  if (end && t >= end * 1000) {
    try {
      v.currentTime = props.video.contextStart
    } catch {
      // ignore
    }
  }
}

async function startPlay() {
  const v = videoEl.value
  const info = props.video
  if (!v || !info?.videoUrl) return
  loading.value = true
  errorMsg.value = ''
  try {
    if (!attached.value) {
      const start = sectionStart()
      if (info.videoUrl.includes('.m3u8')) {
        await ensureHlsScript()
        const Hls = (window as any).Hls
        if (Hls && Hls.isSupported()) {
          hls = new Hls({ enableWorker: false, startPosition: start })
          hls.loadSource(info.videoUrl)
          hls.attachMedia(v)
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            seekTo(start)
            v.play().catch(() => {})
          })
          hls.on(Hls.Events.ERROR, (_: any, data: any) => {
            if (data?.fatal) errorMsg.value = '视频流加载失败，可点「换一批」重试'
          })
        } else if (Hls?.isSupported?.() === false && v.canPlayType('application/vnd.apple.mpegurl')) {
          v.src = info.videoUrl
          v.addEventListener('loadedmetadata', () => seekTo(start), { once: true })
          v.play().catch(() => {})
        } else {
          errorMsg.value = '当前浏览器不支持 HLS 播放'
        }
      } else {
        v.src = info.videoUrl
        v.addEventListener('loadedmetadata', () => seekTo(start), { once: true })
        v.play().catch(() => {})
      }
      attached.value = true
    } else {
      const start = info.contextStart
      if (start && (v.currentTime < start - 0.5 || v.currentTime > info.contextEnd)) seekTo(start)
      v.play().catch(() => {})
    }
  } catch (err: any) {
    errorMsg.value = err?.message || '视频加载失败'
  } finally {
    loading.value = false
  }
}

function onVideoPlay() {
  isPlaying.value = true
}

function onVideoPause() {
  isPlaying.value = false
}

/** 点击视频或控制按钮：未播放时开始/继续播放，播放中则暂停；保持当前进度，不重置本段 */
function togglePlay() {
  if (!attached.value) {
    startPlay()
    return
  }
  const v = videoEl.value
  if (!v) return
  if (v.paused || v.ended) {
    startPlay()
  } else {
    v.pause()
  }
}

function destroy() {
  if (hls) {
    try {
      hls.destroy()
    } catch {
      // ignore
    }
    hls = null
  }
  if (videoEl.value) {
    try {
      videoEl.value.pause()
      videoEl.value.removeAttribute('src')
    } catch {
      // ignore
    }
  }
  attached.value = false
  isPlaying.value = false
  activeCueIdx.value = 0
}

watch(
  () => props.video?.videoUrl,
  () => {
    destroy()
    errorMsg.value = ''
    activeCueIdx.value = props.video?.targetIdx ?? 0
  }
)

onBeforeUnmount(destroy)
</script>

<template>
  <div v-if="video" class="tc33-card">
    <div class="tc33-head">
      <span class="tc33-badge">33台词 · 影视原句</span>
      <span class="tc33-title" :title="video.videoTitle">{{ video.videoTitle || '影视例句' }}</span>
      <span class="tc33-time">{{ video.timeCode }}</span>
      <button class="tc33-switch" type="button" title="关闭 33台词，恢复原例句" @click.stop="emit('disable')">
        原例句
      </button>
      <button class="tc33-switch" type="button" title="重新检索 33台词" @click.stop="emit('refresh')">
        换一批
      </button>
    </div>

    <div class="tc33-body">
      <!-- 左栏：本段重点信息 -->
      <aside class="tc33-info">
        <div class="tc33-info-kicker">重点单词</div>
        <div class="tc33-info-word">
          <span>{{ word }}</span>
          <span v-if="phonetic" class="tc33-info-phonetic">/ {{ phonetic }} /</span>
        </div>
        <div class="tc33-info-kicker">目标台词</div>
        <div class="tc33-info-en" v-html="highlight(targetCue.en || video.target.c)"></div>
        <div class="tc33-info-cn">{{ targetCue.cn || video.target.cn }}</div>
        <button class="tc33-replay" type="button" @click.stop="replaySection">↻ 重播本段</button>
        <div class="tc33-info-tip">点击字幕任意句可跳转；点击视频画面可暂停/继续，整段自动 AB 循环。</div>
      </aside>

      <!-- 中栏：16:9 视频（非 16:9 片源两侧用模糊画面填充） -->
      <div class="tc33-frame" :class="{ playing: attached && isPlaying, paused: attached && !isPlaying }" @click="togglePlay">
        <div class="tc33-bg" :style="video.coverUrl ? { backgroundImage: `url(${video.coverUrl})` } : undefined"></div>
        <video
          ref="videoEl"
          playsinline
          webkit-playsinline
          preload="none"
          referrerpolicy="no-referrer"
          :poster="video.coverUrl"
          @timeupdate="onTimeUpdate"
          @play="onVideoPlay"
          @pause="onVideoPause"
          @ended="onVideoPause"
        ></video>
        <div v-if="!attached" class="tc33-play">
          <span>▶</span>
          <small>点击播放影视片段</small>
        </div>
        <div v-else-if="!isPlaying && !errorMsg" class="tc33-paused">
          <span>⏸</span>
          <small>已暂停 · 点击继续播放</small>
        </div>
        <div v-if="cues.length" class="tc33-sub">
          <div class="en" v-html="highlight(cues[activeCueIdx]?.en || video.target.c)"></div>
          <div class="cn">{{ cues[activeCueIdx]?.cn || video.target.cn }}</div>
        </div>
        <button
          v-if="attached && !errorMsg"
          class="tc33-ctrl"
          type="button"
          :title="isPlaying ? '暂停' : '继续播放'"
          @click.stop="togglePlay"
        >
          {{ isPlaying ? '⏸ 暂停' : '▶ 播放' }}
        </button>
        <div v-if="errorMsg" class="tc33-frame-err">{{ errorMsg }}</div>
      </div>

      <!-- 右栏：前后字幕列表 -->
      <div class="tc33-passage">
        <div class="tc33-hint">前后字幕 · {{ cues.length }} 句（点击任意句跳转）</div>
        <div
          v-for="(cue, idx) in cues"
          :key="cue.start"
          class="tc33-cue"
          :class="{ now: idx === activeCueIdx, target: idx === video.targetIdx }"
          @click="onCueClick(cue.start)"
        >
          <span class="en" v-html="highlight(cue.en)"></span>
          <span class="cn">{{ cue.cn }}</span>
        </div>
        <div v-if="loading" class="tc33-status">正在加载视频…</div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.tc33-card {
  /* 突破 800px 正文列，居中铺开，利用页面两侧空白 */
  position: relative;
  left: 50%;
  transform: translateX(-50%);
  width: min(1160px, calc(100vw - 30rem));
  border: 1px solid var(--color-line);
  border-radius: 12px;
  background: var(--color-card-bg);
  overflow: hidden;
  margin: 8px 0 6px;
  @media (max-width: 1100px) {
    left: auto;
    transform: none;
    width: 100%;
  }
}

.tc33-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  background: var(--color-second);
  border-bottom: 1px solid var(--color-line);
  font-size: 12px;
}

.tc33-badge {
  flex-shrink: 0;
  color: var(--color-link);
  font-weight: 600;
}

.tc33-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-sub-text);
}

.tc33-time {
  flex-shrink: 0;
  color: var(--color-translate-second);
  font-variant-numeric: tabular-nums;
}

.tc33-switch {
  flex-shrink: 0;
  border: 1px solid var(--color-line);
  background: var(--color-card-bg);
  color: var(--color-font-2);
  border-radius: 6px;
  padding: 2px 7px;
  font-size: 11px;
  cursor: pointer;
  &:hover {
    border-color: var(--color-link);
    color: var(--color-link);
  }
}

.tc33-body {
  display: grid;
  grid-template-columns: 200px minmax(0, 1fr) 300px;
  grid-template-areas: 'info frame passage';
  gap: 12px;
  padding: 12px;
  align-items: start;
  @media (max-width: 1500px) {
    grid-template-columns: 178px minmax(0, 1fr) 272px;
  }
  @media (max-width: 1100px) {
    grid-template-columns: minmax(0, 1fr) 270px;
    grid-template-areas:
      'frame passage'
      'info info';
  }
  @media (max-width: 720px) {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      'frame'
      'info'
      'passage';
  }
}

/* ── 左栏：单词 + 目标台词 + 重播 ── */
.tc33-info {
  grid-area: info;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px;
  border-radius: 10px;
  background: var(--color-second);
  border: 1px solid var(--color-line);
  min-width: 0;
}

.tc33-info-kicker {
  font-size: 11px;
  color: var(--color-translate-second);
  margin-top: 6px;
  &:first-child {
    margin-top: 0;
  }
}

.tc33-info-word {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
  font-family: var(--en-article-family);
  font-size: 22px;
  line-height: 1.2;
  font-weight: 700;
  color: var(--color-link);
  word-break: break-word;
}

.tc33-info-phonetic {
  font-size: 13px;
  font-weight: 400;
  color: var(--color-font-2);
  white-space: nowrap;
}

.tc33-info-en {
  font-size: 13px;
  line-height: 1.4;
  color: var(--color-font-2);
  :deep(mark) {
    background: transparent;
    color: var(--color-link);
    font-weight: 700;
  }
}

.tc33-info-cn {
  font-size: 12px;
  line-height: 1.4;
  color: var(--color-sub-text);
}

.tc33-replay {
  margin-top: 10px;
  border: 1px solid var(--color-line);
  background: var(--color-card-bg);
  color: var(--color-font-2);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
  align-self: flex-start;
  &:hover {
    border-color: var(--color-link);
    color: var(--color-link);
  }
}

.tc33-info-tip {
  margin-top: 8px;
  font-size: 11px;
  line-height: 1.45;
  color: var(--color-translate-second);
}

/* ── 中栏：16:9 视频舞台 ── */
.tc33-frame {
  grid-area: frame;
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  flex-shrink: 0;
  align-self: start;
  border-radius: 10px;
  overflow: hidden;
  background: #0b0b0c;
  cursor: pointer;
  user-select: none;
  .tc33-bg {
    position: absolute;
    inset: -10%;
    background-position: center;
    background-size: cover;
    filter: blur(26px) brightness(0.5) saturate(1.15);
    transform: scale(1.15);
    pointer-events: none;
  }
  video {
    position: relative;
    z-index: 1;
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
    background: transparent;
  }
}

.tc33-play {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  background: rgba(0, 0, 0, 0.28);
  color: white;
  span {
    font-size: 30px;
  }
  small {
    font-size: 12px;
  }
}

.tc33-paused {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  background: rgba(0, 0, 0, 0.22);
  color: white;
  pointer-events: none;
  span {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 46px;
    height: 46px;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.55);
    font-size: 22px;
  }
  small {
    font-size: 12px;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8);
  }
}

.tc33-ctrl {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 4;
  border: none;
  border-radius: 999px;
  padding: 3px 10px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
  backdrop-filter: blur(4px);
  &:hover {
    background: rgba(0, 0, 0, 0.75);
  }
}

.tc33-sub {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 3;
  padding: 16px 10px 8px;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.78));
  color: white;
  text-align: center;
  pointer-events: none;
  .en {
    font-size: 15px;
    line-height: 1.35;
    :deep(mark) {
      background: transparent;
      color: #ffd166;
      font-weight: 700;
    }
  }
  .cn {
    font-size: 12px;
    opacity: 0.9;
  }
}

.tc33-frame-err {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  z-index: 4;
  padding: 4px 8px;
  border-radius: 6px;
  background: rgba(224, 82, 82, 0.9);
  color: #fff;
  font-size: 11px;
  text-align: center;
}

/* ── 右栏：前后字幕列表 ── */
.tc33-passage {
  grid-area: passage;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.tc33-hint {
  font-size: 11px;
  color: var(--color-translate-second);
  margin-bottom: 2px;
}

.tc33-cue {
  padding: 4px 8px;
  border-radius: 6px;
  cursor: pointer;
  border-left: 2px solid transparent;
  transition: background-color 0.2s ease;
  .en {
    display: block;
    font-size: 13px;
    color: var(--color-font-2);
    :deep(mark) {
      background: transparent;
      color: var(--color-link);
      font-weight: 700;
    }
  }
  .cn {
    display: block;
    font-size: 12px;
    color: var(--color-sub-text);
  }
  &:hover {
    background: var(--color-secondary, var(--color-second));
  }
  &.now {
    background: color-mix(in srgb, var(--color-link) 10%, transparent);
    border-left-color: var(--color-link);
  }
  &.target .en :deep(mark) {
    text-decoration: underline;
  }
}

.tc33-status {
  font-size: 11px;
  color: var(--color-sub-text);
  &.err {
    color: #e05252;
  }
}
</style>
