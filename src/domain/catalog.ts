import rows from './content/practice-words.json'
import corrections from './content/spelling-corrections.json'
import { findMorpheme, words } from './data'
import type { StudyItem } from './types'

export const coreById = new Map(words.map(word => [word.id, word]))
export const wordKey = (text: string) => text.trim().toLowerCase()
const correctedIds = new Map(Object.entries(corrections))
export const canonicalId = (id: string) => correctedIds.get(id) ?? id
// 主库为了切分去掉了空格和连字符。只恢复确认过的拼法，避免把 a part 和 apart 合并。
const displayForms = new Map(['ice cream', 'sitting room', 'living room', 'father-in-law', 'well-known', 'by-product']
  .map(label => [label.replace(/[ -]/g, ''), label]))
const spellingAliases = new Map(['ice-cream', 'sitting-room', 'living-room', 'mr.', 'ms.', 'dr.']
  .map(label => [label, label.replace(/[. -]/g, '')]))
for (const [id, label] of displayForms) spellingAliases.set(label, id)
export const displayWord = (word: string) => displayForms.get(word) ?? word
export function matchesSpelling(item: StudyItem, input: string) {
  const key = wordKey(input)
  return key === wordKey(item.word) || spellingAliases.get(key) === item.id
}
export const simpleItems: StudyItem[] = rows.map(([word, phonetic, meaning]) => ({ id: wordKey(word), word, phonetic, meaning }))
export const builtIn = new Map<string, StudyItem>(simpleItems.map(item => [item.id, item]))
for (const { id, word, phonetic, modernMeaningCn } of words) {
  builtIn.set(id, { id, word: displayWord(word), phonetic, meaning: modernMeaningCn })
}

export function studyItem(value: unknown): StudyItem | undefined {
  if (!value || typeof value !== 'object') return
  const { word, phonetic, meaning, parts } = value as StudyItem
  if (typeof word !== 'string' || !word.trim() || word.length > 256 ||
      typeof meaning !== 'string' || !meaning.trim() || typeof phonetic !== 'string') return
  const id = wordKey(word)
  if (Object.hasOwn(Object.prototype, id)) return
  const entry: StudyItem = { id, word: word.trim(), meaning: meaning.trim().slice(0, 1200), phonetic: phonetic.slice(0, 160) }
  if (Array.isArray(parts) && parts.length === 2 && parts.every(p => typeof p === 'string' && p.trim()) &&
      wordKey(parts.join('')) === id) entry.parts = [parts[0], parts[1]]
  return entry
}

// 只推荐差一个字母、或相邻两个字母颠倒的拼写。短查询按原来的部分匹配处理。
function closeSpelling(query: string, word: string) {
  if (Math.abs(query.length - word.length) > 1 || query === word) return false
  let i = 0
  while (i < query.length && query[i] === word[i]) i++
  if (query.length > word.length) return query.slice(i + 1) === word.slice(i)
  if (query.length < word.length) return query.slice(i) === word.slice(i + 1)
  return query.slice(i + 1) === word.slice(i + 1) ||
    (query[i] === word[i + 1] && query[i + 1] === word[i] && query.slice(i + 2) === word.slice(i + 2))
}

export function createCatalog(compounds: StudyItem[], saved?: Record<string, StudyItem>) {
  const items = new Map(builtIn)
  for (const item of compounds) if (!items.has(item.id)) items.set(item.id, item)
  for (const item of Object.values(saved ?? {})) if (!items.has(item.id)) items.set(item.id, item)
  const aliases = new Map<string, StudyItem>()
  const links = new Map<string, Set<string>>()
  function link(part: string, id: string) {
    if (!part || part === id) return
    if (!links.has(part)) links.set(part, new Set())
    links.get(part)!.add(id)
  }
  for (const item of items.values()) {
    const core = coreById.get(item.id)
    const parts = core ? core.parts.filter(p => findMorpheme(p.morphemeId)?.type === 'root').map(p => p.morphemeId) : item.parts ?? []
    for (const part of parts) link(part, item.id)
    if (!core && builtIn.has(item.id) && /[. -]/.test(item.id)) aliases.set(item.id.replace(/[. -]/g, ''), item)
  }
  for (const [label, id] of spellingAliases) {
    const entry = items.get(id)
    if (entry) aliases.set(label, entry)
  }
  const exact = (query: string) => {
    const q = wordKey(query)
    return items.get(canonicalId(q)) ?? aliases.get(q)
  }
  // 只用已记录的构词关系，绝不把 cat 和 vacation 这类子串命中当成同族。
  function related(item: StudyItem, limit = 9) {
    const core = coreById.get(item.id)
    const ids = new Set<string>([item.id])
    const keys = core ? core.parts.filter(p => findMorpheme(p.morphemeId)?.type === 'root').map(p => p.morphemeId) : item.parts ?? []
    for (const key of keys) if (items.has(key)) ids.add(key)
    for (const key of [item.id, ...keys]) {
      for (const id of links.get(key) ?? []) {
        if (ids.size > limit) break
        ids.add(id)
      }
    }
    ids.delete(item.id)
    return [...ids].slice(0, limit).map(id => items.get(id)!)
  }
  function suggest(query: string) {
    const q = wordKey(query)
    if (!/^[a-z]{4,}$/.test(q) || exact(q)) return []
    const matches: StudyItem[] = []
    for (const item of items.values()) {
      if (closeSpelling(q, item.id)) matches.push(item)
      if (matches.length >= 4) break
    }
    return matches
  }
  return { items, exact, related, suggest }
}

export type Catalog = ReturnType<typeof createCatalog>
export function kindLabel(item: StudyItem) {
  return coreById.has(item.id) ? '词根拆解' : item.parts ? '复合词' : '整词记忆'
}
