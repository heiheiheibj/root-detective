import { StrictMode, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import ErrorBoundary from './ErrorBoundary'
import { trackOfflineSetup } from './views/PwaSettings'
import './styles.css'

function Root() {
  useLayoutEffect(() => { window.dispatchEvent(new Event('app-ready')) }, [])
  return <ErrorBoundary><App /></ErrorBoundary>
}

// 在外部样式就绪前保留可交互的启动提示，不让慢 CSS 阻塞首次绘制。
// 下载失败的 link 也可能有空的 sheet，只有 load 事件能确认样式可用。
const pending = document.querySelectorAll('link[data-app-css][media="print"]')
Promise.all(Array.from(pending, style => new Promise<void>(resolve => {
  style.addEventListener('load', () => resolve(), { once: true })
}))).then(() => {
  createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)

  // 等入口样式就绪后再下载离线分片，避免弱网下挤占首屏带宽。
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    void trackOfflineSetup(() => navigator.serviceWorker.register('/sw.js'))
  }
})
