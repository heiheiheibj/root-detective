import { useEffect, useState } from 'react'

// 未安装离线包时，首次打开地图或词条仍有可能等不到动态模块。
export function LoadingState({ label, failed }: { label: string; failed?: boolean }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (failed) return
    const timer = window.setTimeout(() => setSlow(true), 8000)
    return () => window.clearTimeout(timer)
  }, [failed])
  return <div className="empty-state" role="status">
    {failed || slow ? <>
      <p>{failed ? '内容加载失败，请检查网络后重试。' : '网络有点慢，可以继续等待或重新加载。'}</p>
      <button className="primary-button" onClick={() => window.location.reload()}>重新加载</button>
    </> : label}
  </div>
}
