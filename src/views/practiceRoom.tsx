import { useEffect, useRef, useState } from 'react'
import { getMorpheme, getWordDetailSync, loadWordDetail } from '../domain/data'
import { coreById, kindLabel } from '../domain/catalog'
import { assimilationHint, getRootId } from '../domain/logic'
import { correctSpelling, makeTiles, meaningOptions, placeTile, type Round } from '../domain/practice'
import type { PlayerProfile, StudyItem, Word } from '../domain/types'
import { RelatedWords, useStudy } from './studyContext'
import { LoadingState } from './LoadingState'

interface Props {
  round: Round
  profile: PlayerProfile
  active: boolean
  onMiss: (word?: Word) => void
  onFinish: (dirty: boolean, word?: Word) => void
  onNext: () => void
  onHome: () => void
  onRoot: (id: string) => void
}

const headings = { normal: '日常练习', family: '关联词组', review: '单词复习', dictation: '听写练习' }
const examples: Record<string, [string, string]> = {
  apple: ['She cut the apple in half.', '她把苹果切成了两半。'],
  happy: ['I’m happy to see you again.', '很高兴再次见到你。'],
  book: ['I left my book on the bus.', '我把书落在公交车上了。'],
  play: ['We play tennis after school.', '我们放学后打网球。'],
  school: ['My school is next to the park.', '我的学校在公园旁边。'],
  study: ['We study English together.', '我们一起学英语。'],
  rain: ['The rain stopped at noon.', '中午雨停了。'],
  work: ['I walk to work every day.', '我每天走路去上班。'],
  help: ['Can you help me with this box?', '你能帮我搬一下这个箱子吗？'],
  read: ['I read a few pages every night.', '我每晚读几页书。'],
  eyeball: ['The lens sits inside the eyeball.', '晶状体位于眼球内。'],
}

export function PracticeRoom(props: Props) {
  const { round, active } = props
  const item = round.items[round.index]
  const core = coreById.get(item.id)
  const [word, setWord] = useState<Word | undefined>(() => {
    const detail = core && getWordDetailSync(core.id)
    return core && detail ? { ...core, ...detail } : undefined
  })
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!core || word) return
    let alive = true
    loadWordDetail(core.id).then(detail => { if (alive) setWord({ ...core, ...detail }) })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [core, word])
  useEffect(() => {
    if (active && window.scrollY > 0) window.scrollTo(0, 0)
  }, [active])
  if (core && !word) return <LoadingState label="正在加载练习…" failed={failed} />
  return <Exercise {...props} item={item} word={word} />
}

function Exercise({ item, word, round, profile, active, onMiss, onFinish, onNext, onHome, onRoot }: Props & { item: StudyItem; word?: Word }) {
  const { sound, catalog } = useStudy()
  const dictation = round.mode === 'dictation'
  const [{ deck, expected }] = useState(() => makeTiles(item, word))
  const [options] = useState(() => meaningOptions(item, word))
  const [slots, setSlots] = useState<string[]>(() => expected.map(() => ''))
  const [wrong, setWrong] = useState<number[]>([])
  const [missed, setMissed] = useState<number[]>([])
  const [attempts, setAttempts] = useState(0)
  const [text, setText] = useState('')
  const [revealed, setRevealed] = useState(false)
  const dirty = useRef(false)
  const settled = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const slotRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [phase, setPhase] = useState<'spell' | 'build' | 'guess'>(() => dictation ? 'spell' : expected.length ? 'build' : 'guess')
  const result = round.results[round.index]
  const rootId = word && getRootId(word, getMorpheme)
  const root = rootId && getMorpheme(rootId)
  const stability = rootId && profile.progress.find(p => p.morphemeId === rootId)?.stability
  const hint = word && assimilationHint(word, getMorpheme)
  const spell = phase === 'spell' && !result
  const length = round.items.length
  const example = word ? [word.exampleEn, word.exampleCn] : examples[item.id]
  const shown = (index: number) => deck.find(t => t.id === slots[index])
  const last = round.index === length - 1

  useEffect(() => {
    if (!active || !spell) return
    input.current?.focus({ preventScroll: true })
    if (sound.canSpeak()) {
      const timer = window.setTimeout(() => sound.speak(item.word), 220)
      return () => window.clearTimeout(timer)
    }
  }, [spell, active, sound, item.word])

  function mistake() {
    if (dirty.current || settled.current) return
    dirty.current = true
    onMiss(word)
  }
  function finish() {
    if (settled.current) return
    settled.current = true
    onFinish(dirty.current, word)
  }
  function place(id: string, from?: HTMLButtonElement) {
    if (!id || phase !== 'build' || result) return
    const next = placeTile(slots, id, expected)
    const dest = slotRefs.current[slots.indexOf('')]
    if (from && dest && !slots.includes(id) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const a = from.getBoundingClientRect(), b = dest.getBoundingClientRect()
      dest.animate?.([{ transform: 'translate(' + (a.left-b.left) + 'px,' + (a.top-b.top) + 'px)', opacity: 0.4 }, { transform: 'translate(0,0)', opacity: 1 }], { duration: 180, easing: 'ease-out' })
    }
    setSlots(next.slots)
    setWrong(next.wrong)
    if (next.wrong.length) { mistake(); setAttempts(n => n+1) }
    if (next.correct) setPhase('guess')
  }
  function guess(i: number) {
    if (!options[i].correct) {
      mistake()
      setMissed(prev => [...prev, i])
      return
    }
    if (!expected.length && !dictation) setPhase('spell')
    else finish()
  }
  function checkSpelling() {
    if (!text.trim()) return
    if (correctSpelling(item, text)) {
      if (dictation) { setPhase('guess'); setAttempts(0) }
      else finish()
    } else {
      mistake()
      setAttempts(n => n + 1)
      input.current?.select()
    }
  }
  const steps = dictation ? ['听写', '猜词义', '看结果'] : expected.length ? ['拼单词', '猜词义', '看结果'] : ['猜词义', '拼写回忆', '看结果']
  const firstPhase = dictation ? 'spell' : expected.length ? 'build' : 'guess'
  const step = result ? 2 : phase === firstPhase ? 0 : 1
  const speaking = sound.canSpeak()
  return <section className="workspace-grid case-page practice-room">
    <div className="detective-panel">
      <div className="round-line">
        <span>{headings[round.mode]}</span>
        <div className="round-dots" aria-hidden="true">{round.items.map((it,i) =>
          <i key={it.id} className={round.results[i] ? round.results[i].clean ? 'clear' : 'retry' : i === round.index ? 'current' : ''} />)}</div>
        <strong>{round.index + 1} / {length}</strong>
      </div>
      <div className="panel-head"><div>
        <span className="eyebrow">{kindLabel(item)}{word && ' · ' + word.partOfSpeech}</span>
        <div className="word-line">
          <h3>{spell && !revealed ? dictation && speaking ? '听发音，写出单词' : item.meaning : item.word}</h3>
          {speaking && <button type="button" className="sound-button" aria-label={spell ? '再听一次' : '朗读 ' + item.word} onClick={() => sound.speak(item.word)}>🔊</button>}
        </div>
        {!spell && item.phonetic && <span className="phonetic">{item.phonetic}</span>}
      </div></div>
      <ol className="case-steps" aria-label="学习步骤">{steps.map((label,i) =>
        <li key={label} className={result || i < step ? 'done' : i === step ? 'current' : ''} aria-current={i === step ? 'step' : undefined}>
          <span>{result || i < step ? '✓' : i+1}</span><strong>{label}</strong>
        </li>)}</ol>
      <div className="stage-content" aria-live="polite">
        {result ? <>
          <div className="earned"><strong>{result.clean ? '一次答对' : '已订正 · 加入错词本'}</strong>
            <span>+{result.xp} 经验</span></div>
          <div className="reveal-box">
            <h4>{item.meaning}</h4>
            {word && <p>{word.metaphorMeaningCn}</p>}
            {item.parts && <p>{item.parts.join(' + ')} = {item.word}</p>}
          </div>
          {word && <div className="proof-grid"><div><span>构词线索</span><p>{word.sourceNote}</p></div><div><span>怎么记</span><p>{word.mnemonicNote}</p></div></div>}
          {example && <div className="example-box"><span>例句</span>
            {speaking && <button className="speak-inline" onClick={() => sound.speak(example[0])}>🔊 听例句</button>}
            <p>{example[0]}</p><small>{example[1]}</small></div>}
          <div className="practice-actions">
            <button className="primary-button" onClick={onNext}>{last ? '查看本轮小结' : '下一个词'} →</button>
            {rootId && <button className="secondary-button" onClick={() => onRoot(rootId)}>回到词根表</button>}
            <button className="inline-action" onClick={onHome}>回到今天</button>
          </div>
        </> : phase === 'build' ? <>
          <div className="instruction"><div><strong>按顺序拼出单词</strong><p>点卡片填入，点已填的部分可撤回。填满后自动检查。</p></div></div>
          <div className="assembly-slots" aria-label="拼装槽">{slots.map((id,i) =>
            <button type="button" key={i} ref={node => { slotRefs.current[i] = node }}
              className={'assembly-slot' + (id ? ' filled' : wrong.includes(i) ? ' incorrect' : '')}
              aria-label={id ? '撤回 ' + shown(i)?.text : '第 ' + (i+1) + ' 格'} disabled={!id}
              onClick={() => place(id)}>{shown(i)?.text ?? '第 ' + (i+1) + ' 格'}</button>)}</div>
          <div className="slot-feedback">{wrong.length ? <strong role="status">第 {wrong.map(i => i+1).join('、')} 格不对，请重新选。</strong> :
            <span>还差 {slots.filter(s => !s).length} 个部分</span>}
            {attempts >= 2 && <span>提示　{expected.map(t => t.text).join(' + ')}</span>}</div>
          <div className="morpheme-grid">{deck.map(tile =>
            <button key={tile.id} type="button" className={'morpheme-card ' + tile.color + (slots.includes(tile.id) ? ' selected' : '')}
              aria-pressed={slots.includes(tile.id)} onClick={e => place(tile.id, e.currentTarget)}>
              <span className="card-type">{tile.type}</span><strong>{tile.text}</strong><small>{tile.note}</small>
              {slots.includes(tile.id) && <em>已选 ✓</em>}
            </button>)}</div>
          {hint && attempts > 0 && <div className="hint-row"><span>提示</span><p>{hint}</p></div>}
        </> : spell ? <form className="spell-form" onSubmit={e => { e.preventDefault(); checkSpelling() }}>
          <label htmlFor="spell-input">{dictation && !speaking ? '当前没有发音，按释义拼写' : '回忆拼写，按回车检查'}</label>
          <div className="spell-field"><input id="spell-input" ref={input} value={text}
            onChange={e => setText(e.target.value)} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} lang="en" />
            <button className="primary-button" disabled={!text.trim()}>检查</button></div>
          {attempts > 0 && <p role="status">拼写还有误，再试一次。共 {item.word.length} 个字符。</p>}
          {!revealed && <button type="button" className="inline-action" onClick={() => { mistake(); setRevealed(true); input.current?.focus() }}>看拼写并加入错词本</button>}
        </form> : <>
          <div className="instruction"><strong>{word ? '哪种意思最接近这个画面？' : '选出正确的中文意思'}</strong></div>
          {word && <div className="literal-equation">{word.parts.map((part,i) =>
            <span key={i}><b>{getMorpheme(part.morphemeId).meaningCn}</b>{i < word.parts.length-1 && <i>+</i>}</span>)}
            <i>=</i><strong>{word.literalMeaningCn}</strong></div>}
          {item.parts && <div className="literal-equation">{item.parts.map((p,i) =>
            <span key={i}>{i>0 && <i>+</i>}<b>{p}</b>{catalog.exact(p)?.meaning.split(/[，；]/)[0]}</span>)}</div>}
          <div className="option-list">{options.map((o,i) =>
            <button type="button" className="semantic-option" key={i} disabled={missed.includes(i)} onClick={() => guess(i)}>
              <span>{String.fromCharCode(65+i)}</span><strong>{o.text}</strong>{missed.includes(i) && <b>✕</b>}
            </button>)}</div>
          {missed.length > 0 && <div className="slot-feedback"><strong>再想想，试试其他选项。</strong></div>}
        </>}
      </div>
    </div>
    <aside className="evidence-panel practice-side">
      <div className="panel-head compact"><h3>本轮进度</h3></div>
      <div className="practice-count"><b>{round.results.length}</b> / {length} 词完成
        <p>{round.results.filter(r => r.clean).length} 词一次答对 · {round.results.reduce((sum,r) => sum+r.xp,0)} 经验</p></div>
      {root && !spell && phase !== 'build' && <div className="root-card">
        <span className="morpheme-chip orange">词根</span>
        <p>{root.displayText} · {root.meaningCn}</p>
        <div className="root-bar"><span style={{width: (stability || 0) + '%'}}/></div>
        <div className="root-meta">熟练度 {Math.round(stability || 0)}%</div>
      </div>}
      {result && <RelatedWords item={item} />}
    </aside>
  </section>
}

export function RoundSummary({ round, onContinue, onHome }: { round: Round; onContinue: () => void; onHome: () => void }) {
  const { group } = useStudy()
  const retry = round.items.filter((_,i) => !round.results[i].clean)
  return <section className="page-section round-summary">
    <span className="eyebrow">{headings[round.mode]} · 本轮小结</span>
    <h2>完成 {round.items.length} 词，{round.items.length-retry.length} 词一次答对</h2>
    <p>+{round.results.reduce((sum,r) => sum+r.xp,0)} 经验{retry.length ? ' · ' + retry.length + ' 词需要巩固' : ' · 全部一次答对'}</p>
    <ul>{round.items.map((item,i) => <li key={item.id}><strong>{item.word}</strong><span>{item.meaning}</span>
      <b className={round.results[i].clean ? 'check-mark' : 'retry-mark'}>{round.results[i].clean ? '✓' : '待巩固'}</b></li>)}</ul>
    <div className="practice-actions"><button className="primary-button" onClick={onContinue}>{round.mode === 'dictation' ? '再听写一轮' : '开始下一轮'} →</button>
      {retry.length > 0 && <button className="secondary-button" onClick={() => group(retry,'review')}>再练错词</button>}
      <button className="inline-action" onClick={onHome}>回到今天</button></div>
  </section>
}
