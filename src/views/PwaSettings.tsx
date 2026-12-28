import { useSyncExternalStore } from 'react'

type InstallEvent = Event & { prompt(): Promise<unknown> }
type State = {
  offline: 'unavailable' | 'preparing' | 'ready' | 'failed'
  installed: boolean
  prompt?: InstallEvent
}

// 安装邀请经常早于设置页出现，保留它直到用户主动点击。
let state: State = {
  offline: 'unavailable',
  installed: window.matchMedia?.('(display-mode: standalone)').matches ||
    !!(navigator as Navigator & { standalone?: boolean }).standalone,
}
const listeners = new Set<() => void>()
function update(change: Partial<State>) {
  state = { ...state, ...change }
  listeners.forEach(listener => listener())
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  update({ prompt: event as InstallEvent })
})
window.addEventListener('appinstalled', () => update({ installed: true, prompt: undefined }))

export async function trackOfflineSetup(register: () => Promise<ServiceWorkerRegistration>) {
  update({ offline: 'preparing' })
  try {
    const reg = await register()
    const check = () => {
      if (reg.active?.state === 'activated') update({ offline: 'ready' })
      else if (!reg.installing && !reg.waiting && !reg.active) update({ offline: 'failed' })
    }
    const worker = reg.installing ?? reg.waiting ?? reg.active
    worker?.addEventListener('statechange', check)
    check()
  } catch {
    update({ offline: 'failed' })
  }
}

const status = {
  unavailable: '当前环境无法离线保存，请在支持离线功能的浏览器里通过 HTTPS 打开。',
  preparing: '正在保存练习内容，请保持联网。',
  ready: '离线练习已就绪。扩展词典按查询缓存。',
  failed: '离线内容未保存成功，请联网后重新加载。',
}

function installHint() {
  if (/MicroMessenger/i.test(navigator.userAgent)) return '点微信右上角「…」，在系统浏览器中打开后添加到主屏幕。'
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return '在 Safari 中点「分享」，再选「添加到主屏幕」。'
  }
  return '可在浏览器菜单中查找「安装应用」或「添加到主屏幕」。'
}

export function PwaSettings() {
  const { offline, installed, prompt } = useSyncExternalStore(subscribe, () => state)
  async function install() {
    if (!prompt) return
    update({ prompt: undefined })
    try { await prompt.prompt() } catch { /* 浏览器拒绝时仍显示手动安装方法。 */ }
  }
  return <div className="settings-row pwa-settings">
    <div>
      <strong>{installed ? '已安装 · 词根背单词' : '添加到主屏幕'}</strong>
      <p role="status">{status[offline]}</p>
      {!installed && !prompt && <p>{installHint()}</p>}
    </div>
    {!installed && prompt && <button className="primary-button" type="button" onClick={install}>安装应用</button>}
  </div>
}
