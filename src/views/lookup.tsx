import { useEffect, useState } from 'react'
import { lookupDict, type DictResult } from '../data/dictionary'
import { canonicalId, coreById, kindLabel, studyItem, wordKey } from '../domain/catalog'
import { findMorpheme, getMorpheme } from '../domain/data'
import { getRootId } from '../domain/logic'
import type { StudyItem } from '../domain/types'
import { RelatedWords, useStudy } from './studyContext'

function ExactCard({ item, openRoot, search }: {
  item: StudyItem; openRoot: (rootId: string) => void; search?: (text: string) => void
}) {
  const { start, sound, completed } = useStudy()
  const core = coreById.get(item.id)
  return <section className="lookup-feature">
    <div className="lookup-top">
      <div>
        <span className="eyebrow">{kindLabel(item)}{completed.has(item.id) && ' · 已学'}</span>
        <div className="word-line">
          <h3>{item.word}</h3>
          {sound.canSpeak() && <button type="button" className="sound-button" onClick={() => sound.speak(item.word)} aria-label={'朗读 ' + item.word}>🔊</button>}
          {item.phonetic && <span className="phonetic">{item.phonetic}</span>}
        </div>
        <p className="dict-meaning">{item.meaning}</p>
      </div>
      <button type="button" className="primary-button" onClick={() => start(item)}>练习 {item.word} →</button>
    </div>
    {core && <div className="lookup-parts">
      {core.parts.map((p,i) => <span key={i}>{i > 0 && ' + '}<b>{p.surface}</b>（{getMorpheme(p.morphemeId).meaningCn}）</span>)}
      <button className="inline-action" onClick={() => openRoot(getRootId(core, getMorpheme))}>看词根表 →</button>
    </div>}
    {item.parts && <div className="lookup-parts">{item.parts.map((p,i) => <span key={i}>{i > 0 && ' + '}
      <button type="button" className="inline-action" onClick={() => search?.(p)}>{p}</button>
    </span>)}</div>}
    {!core && findMorpheme(item.id)?.type === 'root' && <button type="button" className="inline-action" onClick={() => openRoot(item.id)}>查看完整词根表 →</button>}
    <RelatedWords item={item} includeCurrent />
  </section>
}

interface LookupProps {
  query: string
  hasMatches: boolean
  openRoot: (id: string) => void
  search?: (query: string) => void
}
export function Lookup({ query, hasMatches, openRoot, search }: LookupProps) {
  const { catalog, start, sound } = useStudy()
  const item = catalog.exact(query)
  const [result, setResult] = useState<DictResult>()
  const [retry, setRetry] = useState(0)
  const needsServer = !item && !!query && (!hasMatches || !/[\u3400-\u9fff]/.test(query))
  useEffect(() => {
    if (!needsServer) return
    const controller = new AbortController()
    setResult(undefined)
    const timeout = window.setTimeout(() => controller.abort(), 6000)
    let alive = true
    void lookupDict(query, controller.signal).then(next => {
      if (alive) setResult(next)
      window.clearTimeout(timeout)
    })
    return () => { alive = false; window.clearTimeout(timeout); controller.abort() }
  }, [query, needsServer, retry])
  const match = item ?? (result?.entry && studyItem({ ...result.entry, parts: result.entry.compound?.parts }))
  if (match) return <>
    {canonicalId(wordKey(query)) !== wordKey(query) &&
      <p className="dict-hint">「{query}」的正确拼写是 <strong>{match.word}</strong>，已为你打开正确词条。</p>}
    <ExactCard item={match} openRoot={openRoot} search={search} />
  </>
  if (!needsServer) return null
  if (!result) return <p className="dict-hint" role="status">正在查词典…</p>
  const suggestions = new Map(catalog.suggest(query).map(s => [s.id, s]))
  for (const s of result.suggestions) {
    const item = catalog.exact(s.word) ?? studyItem(s)
    if (item) suggestions.set(item.id, item)
  }
  return <>
    {result.unavailable
      ? <p className="dict-hint" role="status">词典服务暂不可用，仍可搜索本地词库。 <button className="inline-action" onClick={() => setRetry(r => r+1)}>重试</button></p>
      : <p className="dict-hint">没有找到「{query}」的完整词条。{!hasMatches && !suggestions.size && '请检查拼写。'}</p>}
    {suggestions.size > 0 && <section className="dict-card">
      <strong>你是不是想找</strong>
      <ul className="dict-suggest">{[...suggestions.values()].map(suggestion =>
        <li key={suggestion.id}>
          <button className="inline-action" onClick={() => search?.(suggestion.word)}>{suggestion.word}</button>
          {sound.canSpeak() && <button className="row-speaker" aria-label={'朗读 ' + suggestion.word} onClick={() => sound.speak(suggestion.word)}>🔊</button>}
          <span>{suggestion.meaning}</span><button className="inline-action" onClick={() => start(suggestion)}>练习 →</button>
        </li>
      )}</ul>
    </section>}
  </>
}
