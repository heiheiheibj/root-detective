import { createContext, useContext } from 'react'
import type { Catalog } from '../domain/catalog'
import type { StudyItem } from '../domain/types'
import type { RoundMode } from '../domain/practice'
import type { AudioRepository } from '../domain/repository'

export interface StudyActions {
  catalog: Catalog
  sound: AudioRepository
  completed: ReadonlySet<string>
  start: (item: StudyItem) => void
  group: (items: StudyItem[], mode: RoundMode) => void
}
export const StudyContext = createContext<StudyActions | null>(null)
export function useStudy() {
  const value = useContext(StudyContext)
  if (!value) throw Error('Missing study actions')
  return value
}

export function RelatedWords({ item, includeCurrent = false }: { item: StudyItem; includeCurrent?: boolean }) {
  const { catalog, completed, start, group } = useStudy()
  const related = catalog.related(item)
  if (!related.length) return null
  return <section className="related-practice">
    <div className="related-heading">
      <strong>关联词</strong>
      <button type="button" className="inline-action" onClick={() => group(includeCurrent ? [item, ...related] : related, 'family')}>
        学这一组 · {related.length + Number(includeCurrent)} 词 →
      </button>
    </div>
    <div className="related-list">{related.map(w =>
      <button type="button" className="related-item" key={w.id} onClick={() => start(w)}>
        <strong>{w.word}{completed.has(w.id) && <span className="check-mark"> ✓</span>}</strong>
        <small>{w.meaning}</small>
      </button>)}</div>
  </section>
}
