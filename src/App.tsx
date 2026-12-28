import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import nonTeachingRoots from './domain/content/non-teaching-roots.json'
import { audioRepository, contentRepository, progressRepository } from './data/repositories'
import { createInitialProfile } from './domain/data'
import { computeAchievements, getUnlockedCount } from './domain/achievements'
import { deriveStats } from './domain/profileStats'
import { loadSettings, saveSettings, type Settings } from './data/settings'
import { applyMatchReview, dueWords, getCurrentStreak, getLevelInfo, getLocalDayKey, getReviewBoard, getReviewQueue, shuffle } from './domain/logic'
import { isCloudConfigured, pushProfile } from './data/cloud'
import { parseProfileBackup } from './domain/persistence'
import { loadHistory, recordHistory, clearHistory, type HistoryEntry } from './data/history'
import { allCompoundWords, loadCompoundData } from './domain/compounds'
import { builtIn, createCatalog, displayWord, kindLabel } from './domain/catalog'
import { completeItem, dictationRound, markError, planRound, roundOf, type Round, type RoundMode } from './domain/practice'
import type { PlayerProfile, StudyItem, Word } from './domain/types'
import { StudyContext, useStudy } from './views/studyContext'
import { PracticeRoom, RoundSummary } from './views/practiceRoom'
import { PwaSettings } from './views/PwaSettings'
import HelpOverlay from './HelpOverlay'
import { LoadingState } from './views/LoadingState'

const AtlasView = lazy(() => import('./views/atlas').then((m) => ({ default: m.AtlasView })))
const SearchView = lazy(() => import('./views/atlas').then((m) => ({ default: m.SearchView })))
const { getMorpheme, wordsByRoot } = contentRepository
const DEPRIORITIZED_ROOTS = new Set<string>(nonTeachingRoots.demotedRootIds)
const muted = { canSpeak: () => false, speak: () => false }

const navItems = [
  { id: 'today', label: '今天', icon: '⌁' },
  { id: 'case', label: '拼单词', icon: '▣' },
  { id: 'regression', label: '复习', icon: '↻' },
  { id: 'weak', label: '错词', icon: '✕' },
  { id: 'history', label: '历史', icon: '🕘' },
  { id: 'atlas', label: '词根地图', icon: '◈' },
  { id: 'stats', label: '统计', icon: '◳' },
  { id: 'achievements', label: '成就', icon: '★' },
  { id: 'settings', label: '设置', icon: '⚙' },
]

const mobileMain = new Set(['today', 'case', 'regression', 'weak', 'atlas'])

function App() {
  const [profile, setProfile] = useState<PlayerProfile>(() => {
    return progressRepository.read()
  })
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  function updateSettings(next: Settings) {
    setSettings(next)
    saveSettings(next)
  }
  // 发音开关：关掉后所有喇叭按钮都变灰，等价于没有朗读能力。
  const effectiveAudio = settings.soundEnabled
    ? audioRepository
    : muted
  const cloudConfigured = isCloudConfigured()
  const [activeView, setActiveView] = useState('today')
  // 词根地图里当前展开的词根详情；提升到这层，这样从详情页去学一个词再回来仍停在原词根（直接学习线保留上下文）。
  const [atlasRootId, setAtlasRootId] = useState<string | null>(null)
  // 侧栏/底部导航再点一次「词根地图」时用它强制重挂载：清掉词根详情与页内搜索的残留状态，回到地图首页
  const [atlasResetKey, setAtlasResetKey] = useState(0)
  // 刚从词根表直接学完的那个词；学完回到词根表时让它高亮并滚动到视口。
  const [lastStudiedWordId, setLastStudiedWordId] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [searchOrigin, setSearchOrigin] = useState('today')
  useEffect(() => {
    window.scrollTo(0, 0)
    setMoreOpen(false)
    // 搜索词只在搜索页保留。离开搜索页后清空，避免练习答案或旧查询残留在全局搜索框。
    if (activeView !== 'search') setSearchInput('')
  }, [activeView])
  const [compounds, setCompounds] = useState<StudyItem[]>([])
  useEffect(() => {
    let alive = true
    void loadCompoundData().then(() => {
      if (alive) setCompounds(allCompoundWords().map(entry => ({ ...entry, id: entry.word })))
    })
    return () => { alive = false }
  }, [])
  const catalog = useMemo(() => createCatalog(compounds, profile.savedWords), [compounds, profile.savedWords])
  const [round, setRound] = useState<Round | null>(null)
  const [roundKey, setRoundKey] = useState(0)
  const [toast, setToast] = useState('')
  const [helpOpen, setHelpOpen] = useState(() => !profile.helpSeen)
  const [suggestOpen, setSuggestOpen] = useState(false)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const update = () => setNow(new Date())
    const timer = window.setInterval(update, 60000)
    window.addEventListener('focus', update)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update) }
  }, [])

  // 词根涨到几百条后档案序列化有好几十 KB，每次 setState 都写会卡手；停手 500ms 再落盘。
  const latestProfile = useRef(profile)
  latestProfile.current = profile
  function writeProfile() {
    const snapshot = latestProfile.current
    progressRepository.save(snapshot)
    // 云同步开启且已配置 Supabase 时，本地落盘后顺手推一份到远端；失败静默降级。
    if (settings.cloudSyncEnabled && isCloudConfigured()) void pushProfile(snapshot)
  }
  useEffect(() => {
    const timer = window.setTimeout(writeProfile, 500)
    return () => window.clearTimeout(timer)
  }, [profile])
  useEffect(() => {
    // 关标签页时补写没落盘的那一次，否则最后 500ms 内学到的进度会丢。
    window.addEventListener('pagehide', writeProfile)
    return () => { window.removeEventListener('pagehide', writeProfile); writeProfile() }
  }, [])

  const progressByRoot = useMemo(() => new Map(profile.progress.map(item => [item.morphemeId, item])), [profile.progress])
  const reviewQueue = useMemo(() => getReviewQueue(profile.progress, now, { deprioritizedRootIds: DEPRIORITIZED_ROOTS }), [profile.progress, now])
  const pending = useMemo(() => dueWords(profile, new Date(Math.max(now.getTime(), Date.now()))).map(id => catalog.items.get(id)).filter((item): item is StudyItem => !!item), [profile, catalog, now])
  const levelInfo = getLevelInfo(profile.xp)
  const currentStreak = getCurrentStreak(profile.activityDays)
  const completedSet = useMemo(() => new Set(profile.completedWordIds), [profile.completedWordIds])
  const current = round?.items[round.index]
  const summary = !!round && !current

  function openItem(item: StudyItem, mode: RoundMode) {
    if (!builtIn.has(item.id) && !profile.savedWords?.[item.id]) {
      setProfile(p => ({ ...p, savedWords: { ...p.savedWords, [item.id]: item } }))
    }
    // 听写的题目在提交前不置顶到历史，避免切换页面时露出答案。
    if (mode !== 'dictation') recordHistory(item.id)
  }
  function begin(next: Round) {
    if (!next.items.length) return
    setSearchInput('')
    openItem(next.items[0], next.mode)
    setRoundKey(key => key + 1)
    setRound(next)
    setActiveView('case')
  }
  function start(item: StudyItem) { begin(planRound(profile, catalog, item)) }
  function chooseWord(id: string) {
    const item = catalog.items.get(id)
    if (item) start(item)
  }
  function group(items: StudyItem[], mode: RoundMode) { begin(roundOf(items, mode)) }
  function startFirstWord() { chooseWord('circumspect') }
  function startDictation() { begin(dictationRound(profile, catalog)) }
  function startSearch(query: string) {
    if (!query.trim()) return
    if (activeView !== 'search') setSearchOrigin(activeView)
    setSearchQuery(query.trim())
    setSearchInput(query.trim())
    setActiveView('search')
    window.scrollTo(0, 0)
  }
  function finish(dirty: boolean, word?: Word) {
    if (!round || !current || round.results[round.index]) return
    const next = completeItem(profile, current, word, dirty, round.mode)
    if (round.mode === 'dictation') recordHistory(current.id)
    setProfile(next)
    setRound({ ...round, results: [...round.results, { xp: next.xp - profile.xp, clean: !dirty }] })
    setLastStudiedWordId(current.id)
  }
  function advance() {
    if (!round || !round.results[round.index]) return
    setSearchInput('')
    const index = round.index + 1
    if (round.items[index]) openItem(round.items[index], round.mode)
    setRound({ ...round, index })
    window.scrollTo(0, 0)
  }
  function nextRound() {
    if (round?.mode === 'dictation') return startDictation()
    if (round?.mode === 'review' && pending.length) return group(pending, 'review')
    begin(planRound(profile, catalog, undefined, round?.items.at(-1)?.id))
  }
  function resume() {
    if (round && current) {
      if (round.results[round.index]) advance()
      setActiveView('case')
    } else if (!profile.onboardingCompleted) startFirstWord()
    else begin(planRound(profile, catalog, undefined, round?.items.at(-1)?.id))
  }

  /** 清空进度：保留发音等设置，只丢学习数据。危险操作，确认在 SettingsView 里完成。 */
  function handleResetProgress() {
    setRound(null)
    setProfile({ ...createInitialProfile(), helpSeen: profile.helpSeen })
  }

  /** 导出进度：把当前学习档案序列化成 JSON 下载，Supabase 没接之前用来备份。 */
  function handleExportProgress() {
    const json = progressRepository.serialize(profile)
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `rootdeck-progress-${getLocalDayKey(new Date())}.json`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  function handleImportProgress(imported: PlayerProfile) {
    setRound(null)
    setProfile(imported)
    setToast('进度已导入')
    window.setTimeout(() => setToast(''), 2800)
  }

  /** 切换云同步开关（真正联网推送仍要求已配置 Supabase）。 */
  function handleToggleCloud(on: boolean) {
    updateSettings({ ...settings, cloudSyncEnabled: on })
  }

  /** 手动把当前进度推到云端（设置里「立即同步」用）。 */
  function handleSyncNow() {
    if (!cloudConfigured) {
      setToast('未配置 Supabase，无法同步')
      window.setTimeout(() => setToast(''), 2800)
      return
    }
    void pushProfile(profile).then((ok) => {
      setToast(ok ? '已同步到云端' : '同步失败，稍后重试')
      window.setTimeout(() => setToast(''), 2800)
    })
  }

  function closeHelp() {
    setHelpOpen(false)
    setProfile((current) => ({ ...current, helpSeen: true }))
  }

  function startFromHelp() {
    closeHelp()
    startFirstWord()
  }

  /**
   * 导航切换。点到「词根地图」时必须一并复位：否则若当前正处于某个词根详情页
   * （activeView 已是 atlas），只切 activeView 等于什么都没发生，用户会以为返回按钮失灵。
   */
  function goToView(id: string) {
    setMoreOpen(false)
    if (id === 'case' && !round) return resume()
    setActiveView(id)
    if (id === 'atlas') {
      setAtlasRootId(null)
      setAtlasResetKey((k) => k + 1)
    }
  }

  /** 配对复习结算：熟练度、经验和活动日一次性写回档案。 */
  function finishMatchReview(results: Array<{ rootId: string; correct: boolean }>) {
    const next = applyMatchReview(profile, results)
    setProfile(next)
    const gained = next.xp - profile.xp
    setToast(gained > 0 ? `复习结算 +${gained} 经验` : '复习结算完成')
    window.setTimeout(() => setToast(''), 2800)
    setActiveView('today')
  }

  const navCount = reviewQueue.length + pending.length
  const weakCount = profile.mistakeWordIds.length
  const navBadge = (id: string) => (id === 'regression' ? navCount : id === 'weak' ? weakCount : 0)
  return <StudyContext.Provider value={{ catalog, sound: effectiveAudio, completed: completedSet, start, group }}>
    <div className={activeView === 'case' ? 'app-shell in-practice' : 'app-shell'}>
    <aside className="sidebar">
      <div className="brand-lockup"><div className="brand-mark">R</div><div><strong>词根</strong><span>背单词</span></div></div>
      <div className="sidebar-kicker">按词根记单词</div>
      <form className="sidebar-search" onSubmit={(event) => { event.preventDefault(); startSearch(searchInput) }}>
        <input
          type="search"
          className="sidebar-search-input"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="搜索全部单词…"
          aria-label="搜索全部单词"
        />
        <button type="submit" className="sidebar-search-btn">搜索</button>
      </form>
      <p className="sidebar-search-hint">搜英文单词或中文释义，找到就能练。</p>
      <nav className="main-nav" aria-label="主导航">{navItems.map((item) => <button className={`nav-item ${activeView === item.id ? 'active' : ''}`} aria-current={activeView === item.id ? 'page' : undefined} key={item.id} onClick={() => goToView(item.id)}><span className="nav-icon" aria-hidden="true">{item.icon}</span><span>{item.label}</span>{navBadge(item.id) > 0 && <b className="nav-count">{navBadge(item.id)}</b>}</button>)}</nav>
      <button className="help-button" onClick={() => setHelpOpen(true)}>怎么玩？</button>
      <button className="help-button suggest-entry" onClick={() => setSuggestOpen(true)}>💡 提建议</button>
      <div className="sidebar-spacer" />
      <div className="streak-card"><div className="streak-top"><span className="eyebrow">连续学习</span><span className="streak-flame" aria-hidden="true">✦</span></div><strong>{currentStreak} <small>天</small></strong><div className="streak-track" role="progressbar" aria-label="连续学习天数" aria-valuemin={0} aria-valuemax={7} aria-valuenow={Math.min(7, currentStreak)}><span style={{ width: `${Math.min(100, currentStreak / 7 * 100)}%` }} /></div><p>{currentStreak >= 7 ? '连着一周了，别断。' : '今天学一个，连续天数就不会断。'}</p></div>
      <div className="profile-button"><span className="avatar" aria-hidden="true">R</span><span><strong>我的进度</strong><small>等级 {levelInfo.level} · {levelInfo.title}</small></span></div>
    </aside>
    <main className="main-content">
      <header className="topbar"><div><span className="eyebrow">{formatToday()}</span><h1>{activeView === 'search' ? '搜索' : navItems.find((item) => item.id === activeView)?.label ?? '今天'}</h1></div><div className="top-actions"><div className="points"><span className="points-dot" aria-hidden="true">✦</span><strong>{profile.insightPoints}</strong><span>洞察点</span></div></div></header>
      <Suspense fallback={<LoadingState label="正在加载页面…" />}>
      {activeView === 'today' && <TodayView profile={profile} currentStreak={currentStreak} reviewCount={reviewQueue.length}
        pending={pending.length} round={round} onStart={resume} onReview={() => setActiveView('regression')}
        onDictation={startDictation} onSearch={startSearch} />}
      {round && <div hidden={activeView !== 'case'}>
        {current && <PracticeRoom key={roundKey + '-' + round.index} active={activeView === 'case'}
          round={round} profile={profile}
          onMiss={word => setProfile(p => markError(p, current, word))}
          onFinish={finish} onNext={advance} onHome={() => setActiveView('today')}
          onRoot={id => { setAtlasRootId(id); setActiveView('atlas') }} />}
        {summary && <RoundSummary round={round} onContinue={nextRound} onHome={() => setActiveView('today')} />}
      </div>}
      {activeView === 'regression' && <>
        <RecallList items={pending} profile={profile} />
        <ReviewView profile={profile} onFinishRound={finishMatchReview} />
      </>}
      {activeView === 'atlas' && <AtlasView key={atlasResetKey} profile={profile} progressByRoot={progressByRoot} selectedRootId={atlasRootId} onSelectRoot={setAtlasRootId} onStudyWord={chooseWord} sound={effectiveAudio} completedWordIds={completedSet} highlightWordId={lastStudiedWordId} />}
      {activeView === 'weak' && <WeakView profile={profile} />}
      {activeView === 'history' && <HistoryView onStudyWord={chooseWord} />}
      {activeView === 'search' && <SearchView query={searchQuery} onBack={() => setActiveView(searchOrigin)} onOpenRoot={(id) => { setAtlasRootId(id); setActiveView('atlas') }} onStudyWord={chooseWord} sound={effectiveAudio} completedWordIds={completedSet} onPartClick={startSearch} />}
      {activeView === 'stats' && <StatsView stats={deriveStats(profile)} />}
      {activeView === 'achievements' && <AchievementsView profile={profile} unlockedCount={getUnlockedCount(profile)} />}
      {activeView === 'settings' && <SettingsView settings={settings} onToggleSound={(on) => updateSettings({ ...settings, soundEnabled: on })} onResetProgress={handleResetProgress} onExportProgress={handleExportProgress} onImportProgress={handleImportProgress} onToggleCloud={handleToggleCloud} onSyncNow={handleSyncNow} cloudConfigured={cloudConfigured} />}
      </Suspense>
      {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}
      {helpOpen && <HelpOverlay onClose={closeHelp} onFinish={startFromHelp} />}
      {suggestOpen && <SuggestOverlay onClose={() => setSuggestOpen(false)} />}
    </main>
    {moreOpen && <button className="more-backdrop" aria-label="关闭更多菜单" onClick={() => setMoreOpen(false)} />}
    <nav className="bottom-nav" aria-label="底部导航" onKeyDown={event => { if (event.key === 'Escape') setMoreOpen(false) }}>
      {navItems.filter(item => mobileMain.has(item.id)).map((item) => (
        <button key={item.id} className={`bottom-nav-item ${activeView === item.id ? 'active' : ''}`} aria-current={activeView === item.id ? 'page' : undefined} onClick={() => goToView(item.id)}>
          <span className="nav-icon" aria-hidden="true">{item.icon}</span>
          <span className="bottom-nav-label">{item.label}</span>
          {navBadge(item.id) > 0 && <b className="bottom-nav-count">{navBadge(item.id)}</b>}
        </button>
      ))}
      <button type="button" className={'bottom-nav-item' + (!mobileMain.has(activeView) && activeView !== 'search' ? ' active' : '')}
        aria-expanded={moreOpen} aria-controls="mobile-more" onClick={() => setMoreOpen(open => !open)}>
        <span className="nav-icon" aria-hidden="true">···</span><span>更多</span>
      </button>
      <div id="mobile-more" className="mobile-more" hidden={!moreOpen}>
        {navItems.filter(item => !mobileMain.has(item.id)).map(item =>
          <button key={item.id} type="button" onClick={() => goToView(item.id)}>{item.label}</button>)}
      </div>
    </nav>
  </div>
  </StudyContext.Provider>
}

function SuggestOverlay({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('')
  const [status, setStatus] = useState<'idle' | 'sending' | 'done' | 'error'>('idle')
  async function submit() {
    const content = text.trim()
    if (!content || status === 'sending') return
    setStatus('sending')
    try {
      const res = await fetch('/Suggest.aspx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'content=' + encodeURIComponent(content),
      })
      const data = await res.json().catch(() => null)
      setStatus(data && data.ok ? 'done' : 'error')
    } catch {
      setStatus('error')
    }
  }
  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="suggest-modal" role="dialog" aria-modal="true" aria-label="提建议" onClick={(event) => event.stopPropagation()}>
        <div className="suggest-head"><strong>提个建议</strong><button className="overlay-close" onClick={onClose} aria-label="关闭">×</button></div>
        {status === 'done'
          ? <div className="suggest-done"><p>谢谢你的建议，已经收到啦！</p><button className="primary-button" onClick={onClose}>好的</button></div>
          : <>
              <p className="suggest-hint">想加什么功能、哪里不好用、词库有错……都可以写下来。提交后我们会收到（含时间、内容与你的访问 IP）。</p>
              <textarea className="suggest-textarea" value={text} onChange={(event) => setText(event.target.value)} placeholder="写点什么…" rows={6} />
              {status === 'error' && <p className="suggest-error">提交没成功（可能没连上服务器）。稍后再试，或去 GitHub 直接提 Issue。</p>}
              <div className="suggest-actions">
                <button type="button" className="secondary-button" onClick={onClose}>取消</button>
                <button type="button" className="primary-button" disabled={!text.trim() || status === 'sending'} onClick={submit}>{status === 'sending' ? '提交中…' : '提交'}</button>
              </div>
            </>}
      </div>
    </div>
  )
}

export default App

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <div className="stat-card"><span className="eyebrow">{label}</span><strong>{value}</strong>{sub && <small>{sub}</small>}</div>
}

function StatsView({ stats }: { stats: ReturnType<typeof deriveStats> }) {
  const bandTotal = Math.max(1, stats.rootsTouched)
  const bandRows: Array<[string, number]> = [
    ['刚开始', stats.bandCounts.building],
    ['在复习', stats.bandCounts.reviewing],
    ['比较熟了', stats.bandCounts.transferring],
    ['很熟了', stats.bandCounts.mastered],
  ]
  return (
    <section className="page-section stats-page">
      <div className="section-heading"><div><h2>你的学习概览</h2><p>每次拆词、猜义、复习都会记在这里。</p></div></div>
      <div className="stats-grid">
        <StatCard label="等级" value={`${stats.level}`} sub={stats.levelTitle} />
        <StatCard label="连续学习" value={`${stats.currentStreak}`} sub="天" />
        <StatCard label="已学单词" value={`${stats.wordsCompleted}`} sub="个" />
        <StatCard label="熟词根" value={`${stats.masteredRoots}`} sub={`触及 ${stats.rootsTouched} 个`} />
        <StatCard label="迁移正确率" value={`${stats.migrationRatePercent}%`} sub="举一反三" />
        <StatCard label="待复习" value={`${stats.reviewQueueCount + stats.wordReviewCount}`} sub={`${stats.wordReviewCount} 个单词 · ${stats.reviewQueueCount} 个词根`} />
        <StatCard label="待巩固" value={`${stats.weakCount}`} sub="个错词" />
        <StatCard label="世界" value={`${stats.worldsUnlocked}/${stats.worldsTotal}`} sub="已解锁" />
        <StatCard label="洞察点" value={`${stats.insightPoints}`} sub="累计" />
      </div>
      <div className="stats-level">
        <span>距离下一级</span>
        <div className="level-track"><i style={{ width: `${stats.levelProgressPercent}%` }} /></div>
        <small>{stats.nextLevelXp === null ? '已满级' : `还差 ${Math.max(0, stats.nextLevelXp - stats.xp)} 经验`}</small>
      </div>
      <div className="band-breakdown">
        <h3>词根熟练度分布</h3>
        {bandRows.map(([label, count]) => (
          <div className="band-row" key={label}><span>{label}</span><div className="band-track"><i style={{ width: `${Math.round((count / bandTotal) * 100)}%` }} /></div><em>{count}</em></div>
        ))}
      </div>
    </section>
  )
}

function AchievementsView({ profile, unlockedCount }: { profile: PlayerProfile; unlockedCount: number }) {
  const items = computeAchievements(profile)
  return (
    <section className="page-section achievements-page">
      <div className="section-heading"><div><h2>成就</h2><p>解锁条件都来自你真实的学习数据。</p></div><div className="atlas-count"><strong>{unlockedCount}</strong><span>已解锁 / {items.length}</span></div></div>
      <div className="achievements-grid">
        {items.map((item) => (
          <article className={`achievement-card ${item.unlocked ? 'unlocked' : 'locked'}`} key={item.def.id}>
            <span className="achievement-mark" aria-hidden="true">{item.unlocked ? '★' : '☆'}</span>
            <div><strong>{item.def.title}</strong><p>{item.def.description}</p></div>
            <div className="achievement-progress"><i style={{ width: `${Math.round(item.progress * 100)}%` }} /></div>
          </article>
        ))}
      </div>
    </section>
  )
}

function RecallList({ items, profile, weak = false }: { items: StudyItem[]; profile: PlayerProfile; weak?: boolean }) {
  const { group, start, sound } = useStudy()
  if (!items.length) return null
  return <section className="recall-list">
    <div className="related-heading">
      <h3>{weak ? '待巩固' : '到期单词'} · {items.length}</h3>
      <button type="button" className="primary-button" onClick={() => group(items, 'review')}>练习 {Math.min(10,items.length)} 词 →</button>
    </div>
    {items.slice(0,weak ? items.length : 10).map(item =>
      <div key={item.id} className="recall-row">
        <button type="button" className="recall-entry" onClick={() => start(item)}>
          <strong>{item.word}</strong>
          <span>{item.meaning}</span>
          <small>{kindLabel(item)}{profile.mistakeWordIds.includes(item.id) ? ' · 独立答对 ' + (profile.wordMemory?.[item.id]?.streak ?? 0) + '/2 天' : ''}</small>
        </button>
        {sound.canSpeak() && <button type="button" className="row-speaker" onClick={() => sound.speak(item.word)} aria-label={'朗读 ' + item.word}>🔊</button>}
      </div>)}
  </section>
}

function WeakView({ profile }: { profile: PlayerProfile }) {
  const { catalog } = useStudy()
  const items = profile.mistakeWordIds.map(id => catalog.items.get(id)).filter((item): item is StudyItem => !!item)
  return <section className="page-section weak-page">
    <div className="section-heading"><div><h2>错词本</h2><p>在两个不同的日期独立答对后移出。当场订正和查看拼写都不计入独立答对。</p></div></div>
    {items.length ? <RecallList items={items} profile={profile} weak /> : <div className="empty-state"><h3>暂时没有需要巩固的词</h3></div>}
  </section>
}

function relativeTime(ts: number): string {
  const diff = Date.now() - ts
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} 小时前`
  const day = Math.floor(hr / 24)
  return `${day} 天前`
}

function HistoryView({ onStudyWord }: { onStudyWord: (id: string) => void }) {
  const { catalog } = useStudy()
  const [history, setEntries] = useState<HistoryEntry[]>(() => loadHistory())
  const entries = history.filter(entry => catalog.exact(entry.id)).slice(0, 50)
  function handleClear() {
    clearHistory()
    setEntries([])
  }
  return (
    <section className="page-section history-page">
      <div className="section-heading"><div><h2>浏览历史</h2><p>你最近看过的词，最多保留 50 条。点任意一条回去再学。</p></div><div className="atlas-count"><strong>{entries.length}</strong><span>条记录</span></div></div>
      {entries.length === 0
        ? <div className="empty-state"><span className="eyebrow">还没有</span><h3>暂时没有浏览记录</h3><p>开始练习后，最近打开的单词会出现在这里。</p></div>
        : <>
            <div className="history-actions"><button type="button" className="secondary-button" onClick={handleClear}>清空历史</button></div>
            <ul className="history-list">
              {entries.map((entry) => {
                const w = catalog.exact(entry.id)
                if (!w) return null
                return (
                  <li key={`${entry.id}-${entry.ts}`}>
                    <button className="family-word" onClick={() => onStudyWord(w.id)}>
                      <span className="history-time">{relativeTime(entry.ts)}</span>
                      <span><strong>{w.word}</strong><small>{w.meaning}</small></span>
                      <span className="family-arrow">↗</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>}
    </section>
  )
}

function SettingsView({ settings, onToggleSound, onResetProgress, onExportProgress, onImportProgress, onToggleCloud, onSyncNow, cloudConfigured }: { settings: Settings; onToggleSound: (on: boolean) => void; onResetProgress: () => void; onExportProgress: () => void; onImportProgress: (profile: PlayerProfile) => void; onToggleCloud: (on: boolean) => void; onSyncNow: () => void; cloudConfigured: boolean }) {
  const [confirming, setConfirming] = useState(false)
  const [backup, setBackup] = useState<PlayerProfile | 'reading' | 'invalid' | null>(null)
  async function previewBackup(file: File) {
    setBackup('reading')
    try {
      setBackup(parseProfileBackup(await file.text()))
    } catch {
      setBackup('invalid')
    }
  }
  const fileInputRef = useRef<HTMLInputElement>(null)
  return (
    <section className="page-section settings-page">
      <div className="section-heading"><div><h2>设置</h2><p>发音用浏览器自带的语音合成，不需要联网录音。</p></div></div>
      <div className="settings-list">
        <PwaSettings />
        <div className="settings-row">
          <div><strong>发音</strong><p>答题时点击喇叭用浏览器朗读单词和例句。</p></div>
          <button type="button" className={`toggle ${settings.soundEnabled ? 'on' : ''}`} onClick={() => onToggleSound(!settings.soundEnabled)} aria-pressed={settings.soundEnabled}>{settings.soundEnabled ? '开' : '关'}</button>
        </div>
        <div className="settings-row">
          <div><strong>云同步（Supabase）</strong><p>{cloudConfigured ? '已检测到 Supabase 配置，开启后进度会同步到云端，换设备也能接着学。' : '需在项目 .env 里配置 VITE_SUPABASE_URL 与 VITE_SUPABASE_ANON_KEY 才能启用。'}</p></div>
          <div className="row-actions">
            {cloudConfigured && <button type="button" className="secondary-button" onClick={onSyncNow}>立即同步</button>}
            <button type="button" className={`toggle ${settings.cloudSyncEnabled ? 'on' : ''}`} onClick={() => onToggleCloud(!settings.cloudSyncEnabled)} aria-pressed={settings.cloudSyncEnabled} disabled={!cloudConfigured} title={cloudConfigured ? '' : '未配置 Supabase'}>{settings.cloudSyncEnabled ? '开' : '关'}</button>
          </div>
        </div>
        <div className="settings-row">
          <div><strong>备份进度</strong><p>换设备或清理缓存前，先导出一份 JSON 备份。导入前可以核对已学词数和错词数。</p></div>
          <div className="row-actions">
            <button type="button" className="secondary-button" onClick={onExportProgress}>导出进度</button>
            <button type="button" className="secondary-button" disabled={backup === 'reading'} onClick={() => fileInputRef.current?.click()}>导入进度</button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void previewBackup(file)
                event.target.value = ''
              }}
            />
          </div>
        </div>
        {backup === 'invalid' && <p role="alert">无法读取这份进度备份，原有进度已保留。请选择从本应用导出的 JSON 文件。</p>}
        {backup && typeof backup === 'object' && <div className="settings-row" role="group" aria-label="核对备份">
          <div><strong>备份中已学 {backup.completedWordIds.length} 词，错词 {backup.mistakeWordIds.length} 个</strong>
            <p>导入后会覆盖当前进度，并结束正在进行的练习。</p></div>
          <div className="row-actions">
            <button type="button" className="primary-button" onClick={() => { onImportProgress(backup); setBackup(null) }}>确认导入</button>
            <button type="button" className="secondary-button" onClick={() => setBackup(null)}>取消</button>
          </div>
        </div>}
        <div className="settings-row danger">
          <div><strong>清空进度</strong><p>删除所有已学单词、词根熟练度和连续天数，且无法撤销。</p></div>
          {confirming
            ? <div className="confirm-banner"><span>确定清空？</span><button type="button" className="danger-button" onClick={() => { onResetProgress(); setConfirming(false) }}>确定清空</button><button type="button" className="secondary-button" onClick={() => setConfirming(false)}>取消</button></div>
            : <button type="button" className="secondary-button" onClick={() => setConfirming(true)}>清空进度</button>}
        </div>
      </div>
    </section>
  )
}

function formatToday() {
  return new Intl.DateTimeFormat('zh-CN', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date())
}

function TodayView({ profile, currentStreak, reviewCount, pending, round, onStart, onReview, onDictation, onSearch }: {
  profile: PlayerProfile; currentStreak: number; reviewCount: number; pending: number; round: Round | null
  onStart: () => void; onReview: () => void; onDictation: () => void; onSearch: (query: string) => void
}) {
  const active = round && round.index < round.items.length
  const action = active ? round.results.length === round.items.length ? '查看本轮小结' : '继续本轮' : profile.onboardingCompleted ? '开始下一轮' : '开始学第一个词'
  return <section className="page-section today-page">
    <section className="hero-band">
      <div><span className="eyebrow">词根背单词　/　今天</span>
        <h2>{active ? '接着上次的进度学' : '用一组词，记住一个词根'}</h2>
        <p>{active ? '本轮已完成 ' + round.results.length + ' / ' + round.items.length + ' 词。' : '每轮 10 词。能拆的词动手拼，基础词听发音、回忆拼写。'}</p>
        <div className="today-grid">
          <button className="primary-button hero-cta" onClick={onStart}>{action} →</button>
          <button className="secondary-button" onClick={onReview}>复习{pending + reviewCount > 0 ? ' · ' + (pending+reviewCount) : ''}</button>
          <button className="secondary-button" onClick={onDictation}>听写练习</button>
        </div>
      </div>
      <div className="case-stamp"><span>累计已学</span><strong>{profile.completedWordIds.length} 词</strong><small>连续 {currentStreak} 天</small></div>
    </section>
    {(pending + reviewCount > 0) && <button type="button" className="today-due" onClick={onReview}>
      <strong>待复习</strong><span>{pending} 个单词 · {reviewCount} 个词根</span><b>去复习 →</b></button>}
    <section className="intro-band">
      <div className="intro-head"><span className="eyebrow">从一个词开始</span><h3>想学哪个词？</h3></div>
      <div className="discovery-grid">{[
        ['happy', '整词记忆', '从快乐到幸福，串起同一组词'],
        ['eyeball', '复合词', '把 eye 和 ball 拼起来'],
        ['environmental', '词根拆解', '看 environment 如何变成形容词'],
      ].map(([word, kind, note]) =>
        <button key={word} type="button" onClick={() => onSearch(word)}>
          <span>{kind} ↗</span><strong>{word}</strong><small>{note}</small>
        </button>)}</div>
    </section>
  </section>
}

/** 配对复习：左边点单词，右边点意思。配错的那一对记在左边词根头上。 */
function ReviewView({ profile, onFinishRound }: { profile: PlayerProfile; onFinishRound: (results: Array<{ rootId: string; correct: boolean }>) => void }) {
  const [board] = useState(() => getReviewBoard(profile.progress, wordsByRoot))
  const [leftOrder] = useState(() => shuffle(board.map((entry) => entry.rootId)))
  const [rightOrder] = useState(() => shuffle(board.map((entry) => entry.rootId)))
  const [pickedLeft, setPickedLeft] = useState<string | null>(null)
  const [pickedRight, setPickedRight] = useState<string | null>(null)
  const [matched, setMatched] = useState<string[]>([])
  const [wrongPair, setWrongPair] = useState<{ left: string; right: string } | null>(null)
  const [mistakes, setMistakes] = useState<Record<string, number>>({})
  const byRoot = new Map(board.map((entry) => [entry.rootId, entry]))
  const dueCount = board.filter((entry) => entry.due).length
  const allMatched = board.length > 0 && matched.length === board.length
  const results = board.map((entry) => ({ rootId: entry.rootId, correct: (mistakes[entry.rootId] ?? 0) === 0 }))

  function resolve(left: string | null, right: string | null) {
    if (!left || !right) return
    if (left === right) {
      setMatched((current) => [...current, left])
      setPickedLeft(null)
      setPickedRight(null)
      return
    }
    setWrongPair({ left, right })
    setMistakes((current) => ({ ...current, [left]: (current[left] ?? 0) + 1 }))
    window.setTimeout(() => {
      setWrongPair(null)
      setPickedLeft(null)
      setPickedRight(null)
    }, 620)
  }

  function pick(rootId: string, side: 'left' | 'right') {
    if (wrongPair || matched.includes(rootId)) return
    if (side === 'left') {
      setPickedLeft(rootId)
      resolve(rootId, pickedRight)
      return
    }
    setPickedRight(rootId)
    resolve(pickedLeft, rootId)
  }

  const heading = <div className="section-heading"><div><h2>把词和意思配起来。</h2><p>左边点一个单词，右边点它的意思。配错了会记一笔，配对成功的词根熟练度就往上涨。</p></div><div className="queue-total"><strong>{dueCount}</strong><span>个词根到时间了</span></div></div>
  if (board.length === 0) return <section className="page-section review-page">{heading}<div className="empty-state"><span className="eyebrow">暂时没有</span><h3>还没有可以配对的词</h3><p>完成词根拆解后，就可以在这里复习词根。</p></div></section>

  if (allMatched) return <section className="page-section review-page">{heading}<div className="match-result"><span className="eyebrow">这一轮配完了</span><h3>{results.every((item) => item.correct) ? '全对，一个都没配错。' : '配完了，错的已经记到词根上。'}</h3><ul className="match-summary">{board.map((entry) => <li key={entry.rootId}><span className={`morpheme-chip ${getMorpheme(entry.rootId).color}`}>词根</span><strong>{getMorpheme(entry.rootId).displayText}</strong><span>{getMorpheme(entry.rootId).meaningCn}</span><em>{results.find((item) => item.rootId === entry.rootId)?.correct ? '一次配对成功' : '配错过'}</em></li>)}</ul><button className="primary-button" onClick={() => onFinishRound(results)}>记下来 <span>→</span></button></div></section>

  return <section className="page-section review-page">{heading}<div className="match-board">
    <div className="match-column" role="group" aria-label="单词" style={{ display: 'contents' }}>{leftOrder.map((rootId, index) => { const entry = byRoot.get(rootId); if (!entry) return null; const isMatched = matched.includes(rootId); const isWrong = wrongPair?.left === rootId; return <button className={`match-tile word ${isMatched ? 'matched' : ''} ${isWrong ? 'shake' : ''} ${pickedLeft === rootId ? 'picked' : ''}`} key={rootId} aria-pressed={pickedLeft === rootId} disabled={isMatched} onClick={() => pick(rootId, 'left')} style={{ gridColumn: 1, gridRow: index + 1 }}><small>{getMorpheme(rootId).displayText}</small><strong>{displayWord(entry.word.word)}</strong>{isMatched && <em className="match-mark" aria-hidden="true">✓</em>}</button> })}</div>
    <div className="match-column" role="group" aria-label="意思" style={{ display: 'contents' }}>{rightOrder.map((rootId, index) => { const entry = byRoot.get(rootId); if (!entry) return null; const isMatched = matched.includes(rootId); const isWrong = wrongPair?.right === rootId; return <button className={`match-tile meaning ${isMatched ? 'matched' : ''} ${isWrong ? 'shake' : ''} ${pickedRight === rootId ? 'picked' : ''}`} key={rootId} aria-pressed={pickedRight === rootId} disabled={isMatched} onClick={() => pick(rootId, 'right')} style={{ gridColumn: 2, gridRow: index + 1 }}><strong>{entry.word.modernMeaningCn}</strong>{isMatched && <em className="match-mark" aria-hidden="true">✓</em>}</button> })}</div>
  </div></section>
}


