import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import exam from '../scripts/verify-independent/out/exam-words.json'
import { allCompoundWords, loadCompoundData, searchCompoundWords } from '../src/domain/compounds'
import { coreById, createCatalog, studyItem, type Catalog } from '../src/domain/catalog'
import { createInitialProfile, getMorpheme, wordsByRoot } from '../src/domain/data'
import { dueWords, getReviewBoard, getReviewQueue, recordRecall } from '../src/domain/logic'
import { loadProfile, serializeProfile } from '../src/domain/persistence'
import { completeItem, correctSpelling, dictationRound, makeTiles, markError, meaningOptions, placeTile, planRound, roundOf } from '../src/domain/practice'
import { clearDictionaryCache, lookupDict } from '../src/data/dictionary'
import { searchAllWords } from '../src/views/atlas'
import { getFullWord } from './fullWords'

let catalog: Catalog
beforeAll(async () => {
  await loadCompoundData()
  catalog = createCatalog(allCompoundWords().map(w => ({ ...w, id: w.word })))
})
afterEach(() => { clearDictionaryCache(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('学习目录和查词', () => {
  it('优先精确结果，主库和复合词在限条前匹配本词', () => {
    expect(catalog.exact(' APPLE ')?.meaning).toBe('苹果')
    expect(catalog.exact('happy')?.word).toBe('happy')
    expect(catalog.exact('BOOK')?.word).toBe('book')
    expect(catalog.exact('Tshirt')?.word).toBe('T-shirt')
    expect(catalog.exact('X-ray')).toEqual(catalog.exact('xray'))
    expect(catalog.exact('ice cream')?.id).toBe('icecream')
    expect(searchAllWords('inspect',1)[0].word).toBe('inspect')
    expect(searchCompoundWords('eyeball',1)[0].word).toBe('eyeball')
    expect(catalog.exact('baseball')?.parts).toBeUndefined()
    expect(catalog.exact('eyeball')?.parts).toEqual(['eye','ball'])
  })
  it('规范词和误拼共用一个练习，历史档案中保留较早的复习时间', () => {
    expect(catalog.exact('reservior')?.id).toBe('reservoir')
    expect(catalog.items.has('reservior')).toBe(false)
    expect(correctSpelling(catalog.exact('reservoir')!, 'reservior')).toBe(false)
    const previous = { streak: 0, lastCorrectDay: null, dueAt: '2026-12-28T00:00:00.000Z' }
    const p = loadProfile(JSON.stringify({ version: 1,
      completedWordIds: ['reservior', 'reservoir'], mistakeWordIds: ['reservior'],
      wordMemory: { reservior: previous, reservoir: { ...previous, dueAt: '2026-12-30T00:00:00.000Z' } },
    }))
    expect(p.completedWordIds).toEqual(['reservoir'])
    expect(p.mistakeWordIds).toEqual(['reservoir'])
    expect(p.wordMemory).toEqual({ reservoir: previous })
  })
  it('显示和听写保留常用空格、连字符，不把不同词形一律合并', () => {
    for (const label of ['ice cream', 'father-in-law', 'well-known', 'living room', 'by-product']) {
      const item = catalog.exact(label)!
      expect(item.word).toBe(label)
      expect(correctSpelling(item, label.toUpperCase())).toBe(true)
      expect(catalog.exact(item.id)).toBe(item)
    }
    expect(correctSpelling(catalog.exact('ice cream')!, 'ice-cream')).toBe(true)
    expect(correctSpelling(catalog.exact('apart')!, 'a part')).toBe(false)
  })
  it('词典词的选项去掉词性标记，保留完整的讲解', () => {
    const item = studyItem({ word: 'unhappiness', phonetic: '', meaning: 'n. 苦恼；忧愁' })!
    expect(meaningOptions(item).find(o => o.correct)?.text).toBe('苦恼；忧愁')
    expect(item.meaning).toBe('n. 苦恼；忧愁')
  })
  it('关联依据为词根和构词记录，忽略普通子串', () => {
    expect(catalog.related(catalog.exact('happy')!).map(w => w.word)).toEqual(expect.arrayContaining(['unhappy','happily','happiness']))
    expect(catalog.related(catalog.exact('cat')!).map(w => w.word)).not.toContain('vacation')
    expect(catalog.related(catalog.exact('apple')!).map(w => w.word)).toContain('pineapple')
    expect(catalog.related(catalog.exact('eyeball')!).map(w => w.word)).toEqual(expect.arrayContaining(['eye','ball']))
  })
  it('离线也能给出增删、错字母和相邻字母颠倒的建议，精确命中不提示', () => {
    for (const [query, answer] of [['appple', 'apple'], ['hapy', 'happy'], ['booq', 'book'], ['aplpe', 'apple'], ['eyeblal','eyeball']]) {
      expect(catalog.suggest(query).map(s => s.id), query).toContain(answer)
    }
    for (const q of ['cat', 'apple', '开心快乐', 'zzzzzzzz']) expect(catalog.suggest(q)).toEqual([])
  })
  it('词典分片响应破损时区分服务故障，过滤无效建议', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ found: true }) }))
    expect((await lookupDict('apple')).unavailable).toBe(true)
    clearDictionaryCache()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [null, {}, { word: 'apple', meaning: '苹果' }],
    }))
    expect((await lookupDict('appl')).suggestions).toEqual([{ word: 'apple', meaning: '苹果', phonetic: '' }])
  })
  it('逐词检验所有本地题型都能找到三个互异选项且能完成', () => {
    const errors: string[] = []
    for (const item of catalog.items.values()) {
      const word = coreById.has(item.id) ? getFullWord(item.id) : undefined
      const opts = meaningOptions(item, word)
      if (new Set(opts.map(o => o.text)).size !== 3 || opts.filter(o => o.correct).length !== 1) errors.push(item.id)
      const { deck, expected } = makeTiles(item,word)
      if (!item.meaning || !correctSpelling(item,item.word) || catalog.exact(item.word)?.id !== item.id) errors.push(item.id)
      if (!expected.length) continue
      let state = { slots: expected.map(() => ''), wrong: [] as number[], correct: false }
      for (const tile of expected) state = placeTile(state.slots, tile.id, expected)
      if (!state.correct || new Set(deck.map(t => t.id)).size !== deck.length ||
        deck.length <= expected.length || new Set(deck.map(t => t.text)).size !== deck.length) errors.push(item.id)
    }
    expect(errors).toEqual([])
    expect(exam.filter(id => !catalog.exact(id))).toEqual([])
    expect(catalog.items.size).toBeGreaterThan(10000)
  })
  it('区分词典断网、未收录和在线词条', async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: false, status: 404, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => [{ word: 'unhappiness', meaning: '不快乐' }] })
    vi.stubGlobal('fetch', request)
    expect((await lookupDict('unhappiness')).unavailable).toBe(true)
    expect((await lookupDict('zzzxx'))).toEqual({ entry: null, suggestions: [] })
    expect((await lookupDict('unhappiness')).entry?.meaning).toBe('不快乐')
  })
})

describe('练习和回忆', () => {
  it('洗牌不改变判题顺序，能撤回，保留正确后缀', () => {
    vi.spyOn(Math,'random').mockReturnValue(0)
    const item = catalog.exact('circumspect')!
    const { deck, expected } = makeTiles(item, getFullWord(item.id))
    expect(deck[0].id).not.toBe(expected[0].id)
    expect(placeTile(['circum',''],'circum', expected).slots).toEqual(['',''])
    const trial = placeTile(['port',''],'spec',expected)
    expect(trial.slots).toEqual(['','spec'])
    expect(trial.wrong).toEqual([0])
    expect(placeTile(trial.slots,'circum',expected).correct).toBe(true)
  })
  it('三轮连续学习无重复，下一轮优先巩固，听写只从已学词抽取', () => {
    let profile = createInitialProfile()
    let previous = ''
    for (let i = 0; i < 3; i++) {
      const round = planRound(profile,catalog,i ? undefined : catalog.exact('circumspect'),previous)
      expect(round.items).toHaveLength(10)
      if (!i) expect(round.items[0].id).toBe('circumspect')
      for (const item of round.items) {
        expect(profile.completedWordIds).not.toContain(item.id)
        profile = completeItem(profile,item,coreById.has(item.id) ? getFullWord(item.id) : undefined,false,'normal')
        previous = item.id
      }
    }
    expect(profile.completedWordIds).toHaveLength(30)
    expect(dictationRound(profile,catalog).items.every(w => profile.completedWordIds.includes(w.id))).toBe(true)
    profile = markError(profile,catalog.exact('apple')!)
    expect(planRound(profile,catalog).items[0].id).toBe('apple')
    expect(roundOf([catalog.exact('apple')!,catalog.exact('apple')!], 'family').items).toHaveLength(1)
  })
  it('当场订正保留错词，跨日独立答对才移除，答错重置', () => {
    const item = catalog.exact('apple')!
    const t = new Date(2026,11,28,12)
    const tomorrow = new Date(2026,11,29)
    const profile = completeItem(markError(createInitialProfile(), item),item,undefined,true,'normal')
    expect(profile.mistakeWordIds).toEqual(['apple'])
    expect(profile.wordMemory?.apple.streak).toBe(0)
    const once = recordRecall(profile, 'apple', true, t)
    expect(recordRecall(once, 'apple', true, t)).toEqual(once)
    expect(dueWords(once,t)).toEqual([])
    expect(dueWords(once,tomorrow)).toEqual(['apple'])
    const twice = recordRecall(once,'apple',true,tomorrow)
    expect(twice.mistakeWordIds).toEqual([])
    expect(recordRecall(twice,'apple',false,tomorrow).wordMemory?.apple.streak).toBe(0)
  })
  it('词根不提前进入到期队列，配对使用学过的词', () => {
    const word = getFullWord('circumspect')
    const item = catalog.exact('circumspect')!
    const missed = markError(createInitialProfile(), item, word)
    const p = completeItem(missed,item,word,true,'normal')
    expect(p.progress.find(r => r.morphemeId === 'spec')).toMatchObject({
      migrationAttempts: 1, migrationCorrect: 0, streak: 0,
      dueAt: missed.progress.find(r => r.morphemeId === 'spec')!.dueAt,
    })
    expect(p.xp).toBeGreaterThan(missed.xp)
    expect(p.mistakeWordIds).toEqual([item.id])
    expect(getReviewQueue(p.progress)).toEqual([])
    const board = getReviewBoard(p.progress, wordsByRoot)
    expect(board[0].word.id).toBe(item.id)
    expect(getMorpheme(board[0].rootId).id).toBe('spec')
  })
  it('复合词和站点查到的词在离线、导出、重新载入后仍能识别', () => {
    const custom = studyItem({ word: 'unhappiness', phonetic: '', meaning: '不快乐' })!
    const compound = catalog.exact('eyeball')!
    const init = { ...createInitialProfile(), savedWords: { unhappiness: custom, eyeball: compound } }
    const p = completeItem(markError(init, compound), custom, undefined, false, 'normal')
    const loaded = loadProfile(serializeProfile(p))
    expect(loaded.completedWordIds).toContain(custom.id)
    expect(loaded.mistakeWordIds).toContain(compound.id)
    expect(loaded.wordMemory).toEqual(p.wordMemory)
    expect(createCatalog([],loaded.savedWords).exact('eyeball')).toEqual(compound)
    expect(studyItem({ word: '__proto__', meaning:'bad', phonetic:'' })).toBeUndefined()
  })
})
