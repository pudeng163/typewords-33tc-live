import { WordPlayTrigger, WordPracticeType } from '@/core/types/enum.ts'

export interface PracticeFirstSentenceContext {
  trigger: WordPlayTrigger
  practiceType: WordPracticeType
  autoPlayFirstSentence: boolean
  isWordMasked: boolean
  hasFirstSentence: boolean
  hasPlayedFirstSentence: boolean
}

/**
 * 是否允许播放单词发音。
 * 拼写（看中文写英文，Spell）模式下不自动发音，避免听到读音猜出拼写；
 * 默写（Dictation）模式下拼对后也不自动发音，保持全程静默自测。
 * 手动点击喇叭/快捷键仍可发音。
 */
export function shouldAutoPlayPracticeWord(practiceType: WordPracticeType, trigger: WordPlayTrigger): boolean {
  if (trigger === WordPlayTrigger.Manual) return true
  if (trigger === WordPlayTrigger.DictationReveal) return false
  return practiceType !== WordPracticeType.Spell
}

/** v2 正式练习的首句串播规则；宿主组件只负责实际播放。 */
export function shouldChainPracticeFirstSentence(context: PracticeFirstSentenceContext): boolean {
  return (
    context.autoPlayFirstSentence &&
    context.trigger === WordPlayTrigger.NewWord &&
    context.practiceType === WordPracticeType.FollowWrite &&
    !context.isWordMasked &&
    context.hasFirstSentence &&
    !context.hasPlayedFirstSentence
  )
}
