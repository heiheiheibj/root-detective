import { findMorpheme, getMorpheme, words, wordsByRoot } from './data'
import { coreById, simpleItems, type Catalog } from './catalog'
export { matchesSpelling as correctSpelling } from './catalog'
import { applyCompletedCase, applyIncorrectAttempt, calculateCaseReward, dueWords, getLocalDayKey, getRootId, recordRecall, shuffle } from './logic'
import type { CaseRun, PlayerProfile, StudyItem, Word } from './types'

export const ROUND_SIZE = 10
export type RoundMode = 'normal' | 'family' | 'review' | 'dictation'
export interface Round {
  mode: RoundMode
  items: StudyItem[]
  index: number
  results: { xp: number; clean: boolean }[]
}

export function roundOf(items: StudyItem[], mode: RoundMode): Round {
  return { items: [...new Map(items.map(item => [item.id, item])).values()].slice(0, ROUND_SIZE), mode, index: 0, results: [] }
}

const primaryRoot = (id: string) => {
  const core = coreById.get(id)
  return core ? getRootId(core, getMorpheme) : undefined
}
const starters = ['happy', 'apple', 'book', 'rain', 'work', 'school', 'play', 'study', 'help', 'read']

// Freeze each round at the start. Items learned during this round cannot displace pending questions.
export function planRound(profile: PlayerProfile, catalog: Catalog, first?: StudyItem, previous = '', now = new Date()) {
  const seen = new Set(profile.completedWordIds)
  const chosen = new Map<string, StudyItem>()
  const rootCounts = new Map<string, number>()
  function add(id: string, review = false) {
    if (chosen.size >= ROUND_SIZE || chosen.has(id) || (!review && (id === previous || seen.has(id)))) return false
    const item = catalog.items.get(id)
    if (!item) return false
    const root = primaryRoot(id)
    if (root) {
      const n = rootCounts.get(root) ?? 0
      if (!review && n >= 3) return false
      rootCounts.set(root, n + 1)
    }
    chosen.set(id, item)
    return true
  }
  if (first) chosen.set(first.id, first)
  const firstRoot = first && primaryRoot(first.id)
  if (firstRoot) rootCounts.set(firstRoot, 1)
  const due = dueWords(profile, now)
  for (const id of due.filter(id => id !== previous).slice(0, 2)) add(id, true)
  if (first) {
    for (const sibling of catalog.related(first)) {
      if (chosen.size >= 3) break
      add(sibling.id)
    }
  }
  for (const word of words) {
    if (chosen.size >= 3) break
    if (word.difficulty === 5) continue
    if (!add(word.id)) continue
    const root = primaryRoot(word.id)!
    for (const sibling of wordsByRoot.get(root) ?? []) {
      if (chosen.size >= 3) break
      if (primaryRoot(sibling.id) === root) add(sibling.id)
    }
  }
  const seed = starters.find(id => !seen.has(id) && !chosen.has(id)) ??
    simpleItems.find(item => item.word.length >= 3 && !seen.has(item.id) && !chosen.has(item.id))?.id
  if (seed && add(seed)) {
    for (const relation of catalog.related(catalog.items.get(seed)!)) if (add(relation.id)) break
  }
  // If the last question was missed, leave at least a few intervening questions.
  if (due.includes(previous)) add(previous, true)
  for (const item of catalog.items.values()) {
    if (chosen.size >= 6) break
    if (item.parts) add(item.id)
  }
  for (const word of words) {
    if (chosen.size >= 8) break
    add(word.id)
  }
  for (const item of catalog.items.values()) {
    if (chosen.size >= ROUND_SIZE) break
    add(item.id)
  }
  // When all new material has been seen, practise the least recently scheduled words first.
  if (chosen.size < ROUND_SIZE) {
    const completed = [...seen].sort((a,b) => (profile.wordMemory?.[a]?.dueAt ?? '').localeCompare(profile.wordMemory?.[b]?.dueAt ?? ''))
    for (const id of completed) {
      if (chosen.size >= ROUND_SIZE) break
      if (id !== previous) add(id, true)
    }
  }
  return roundOf([...chosen.values()], 'normal')
}

export function dictationRound(profile: PlayerProfile, catalog: Catalog) {
  const pool = profile.completedWordIds.length ? profile.completedWordIds : starters
  return roundOf(shuffle(pool).map(id => catalog.items.get(id)).filter((item): item is StudyItem => !!item), 'dictation')
}

export function markError(profile: PlayerProfile, item: StudyItem, word?: Word) {
  return word ? applyIncorrectAttempt(profile, word, getMorpheme) : recordRecall(profile, item.id, false)
}

export function completeItem(profile: PlayerProfile, item: StudyItem, word: Word | undefined, hadMistake: boolean, mode: RoundMode) {
  const run: CaseRun = {
    id: item.id, wordId: item.id, rootId: primaryRoot(item.id) ?? '',
    mode: mode === 'review' ? 'regression' : 'compiler',
    hadMistake, wasNewWord: !profile.completedWordIds.includes(item.id), startedStability: 0,
  }
  if (word) {
    const result = applyCompletedCase(profile, run, word, getMorpheme)
    return { ...result.profile, onboardingCompleted: true }
  }
  const reward = calculateCaseReward(run)
  return {
    ...recordRecall(profile, item.id, !hadMistake),
    onboardingCompleted: true,
    completedWordIds: [...new Set([...profile.completedWordIds, item.id])],
    xp: profile.xp + reward.xp, insightPoints: profile.insightPoints + reward.insightPoints,
    activityDays: [...new Set([...profile.activityDays, getLocalDayKey()])],
  }
}

export interface Tile {
  id: string
  text: string
  note: string
  type: string
  color: string
}
export function makeTiles(item: StudyItem, word?: Word) {
  const expected: Tile[] = []
  const others: Tile[] = []
  if (word) {
    function tile(id: string, text: string): Tile {
      const m = findMorpheme(id)
      return { id, text, note: m?.meaningCn ?? '', type: m?.type === 'prefix' ? '前缀' : m?.type === 'suffix' ? '后缀' : '词根', color: m?.color ?? 'orange' }
    }
    for (const p of word.parts) expected.push(tile(p.morphemeId, p.surface))
    for (const d of word.distractors) {
      const id = d.text.toLowerCase().replace(/[^a-z]/g, '')
      if (findMorpheme(id)) others.push(tile(id, id))
    }
    for (const id of shuffle(['pre','port','dict','spec','re','ion','able','vis','un','bio'])) others.push(tile(id, id))
  } else if (item.parts) {
    const make = (text: string, index: number) => ({ id: 'part-' + index, text, type: '单词', note: '', color: 'blue' })
    expected.push(...item.parts.map(make))
    others.push(...shuffle(['way','day','sun','room','work','side','hill','star']).map((t,i) => make(t, i+2)))
  }
  const deck = [...expected]
  for (const tile of others) {
    if (deck.length >= expected.length + (word ? 4 : 2)) break
    if (!deck.some(t => t.text === tile.text || t.id === tile.id)) deck.push(tile)
  }
  return { expected, deck: shuffle(deck) }
}

// Empty slots stay in place so a correct suffix survives a wrong prefix.
export function placeTile(slots: string[], id: string, expected: Tile[]) {
  const next = [...slots]
  const used = next.indexOf(id)
  if (used >= 0) next[used] = ''
  else if (next.includes('')) next[next.indexOf('')] = id
  const full = next.every(Boolean)
  const wrong = full ? next.flatMap((key,i) => expected[i].id === key ? [] : [i]) : []
  for (const i of wrong) next[i] = ''
  return { slots: next, wrong, correct: full && !wrong.length }
}

// 站点词典可能带词性标记和多行释义。做题时与本地选项对齐，讲解页保留完整原文。
function choiceText(meaning: string) {
  const senses = meaning.split(/\\n|[\r\n;；]/)
    .map(sense => sense.trim().replace(/^(?:(?:adj|adv|vi|vt|pron|prep|conj|abbr|int|num|n|v|a|ad)\.\s*)+/i, ''))
    .filter(Boolean)
  return senses.slice(0, 2).join('；') || meaning
}

export function meaningOptions(item: StudyItem, word?: Word) {
  const texts = word ? word.metaphorOptions : [choiceText(item.meaning)]
  if (!word) {
    const ignore = new Set(texts[0].split(/[，、；,;]/).map(s => s.trim()))
    const start = Math.floor(Math.random() * simpleItems.length)
    for (let i = 0; i < simpleItems.length && texts.length < 3; i++) {
      const next = choiceText(simpleItems[(start+i) % simpleItems.length].meaning)
      if (i < 100 && Math.abs(next.length - texts[0].length) > 3) continue
      if (texts.includes(next) || next.split(/[，、；,;]/).some(s => ignore.has(s.trim()))) continue
      texts.push(next)
    }
  }
  return shuffle(texts.map((text, i) => ({ text, correct: i === 0 })))
}
