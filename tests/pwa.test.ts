import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

/**
 * PWA 的三个零件散在不同位置（public/ 的 manifest 与 sw.js、根目录的 index.html、
 * src/main.tsx 里的注册逻辑），任何一个漏改动都不会报错，只会「装上不像 App」。
 * 这里用静态检查把它们串起来：字段齐全、图标文件真在、html 有引用、注册被打上生产环境守卫。
 */
const repoRoot = new URL('..', import.meta.url)
const read = (relative: string) => readFileSync(new URL(relative, repoRoot), 'utf8')

const manifest = JSON.parse(read('public/manifest.webmanifest'))
const indexHtml = read('index.html')
const mainTsx = read('src/main.tsx')
const serviceWorker = read('public/sw.js')

describe('PWA 配置', () => {
  it('manifest 具备安装所需的必填字段', () => {
    expect(manifest.name).toBeTruthy()
    expect(manifest.short_name).toBeTruthy()
    expect(manifest.start_url).toBe('./')
    expect(manifest.display).toBe('standalone')
    expect(manifest.icons.length).toBeGreaterThan(0)
  })

  it('安装图标尺寸和 PNG 实际尺寸一致，覆盖桌面和手机', () => {
    expect(manifest.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ sizes: '192x192', purpose: 'any' }),
      expect.objectContaining({ sizes: '512x512', purpose: 'any' }),
      expect.objectContaining({ sizes: '512x512', purpose: 'maskable' }),
    ]))
    for (const icon of manifest.icons) {
      const png = readFileSync(new URL('public/' + icon.src, repoRoot))
      expect(png.toString('ascii', 1, 4)).toBe('PNG')
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes)
    }
    expect(indexHtml).toContain('href="/icons/apple-touch-icon.png"')
    expect(readFileSync(new URL('public/icons/apple-touch-icon.png', repoRoot)).readUInt32BE(16)).toBe(180)
  })

  it('index.html 引用了 manifest 并声明了 theme-color', () => {
    expect(indexHtml).toMatch(/<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"/)
    expect(indexHtml).toMatch(/<meta\s+name="theme-color"/)
  })

  it('Service Worker 覆盖安装、激活、拦截三类事件', () => {
    for (const event of ['install', 'activate', 'fetch']) {
      expect(serviceWorker).toContain(`addEventListener('${event}'`)
    }
  })

  it('Service Worker 带版本号，且上线后可以靠它清掉旧缓存', () => {
    expect(serviceWorker).toMatch(/const CACHE_VERSION = '[^']+'/)
    // activate 里必须按版本号清理；只增不清理会让用户一直吃旧资源。
    expect(serviceWorker).toContain('caches.delete(key)')
  })

  it('只在生产构建注册 Service Worker，避免干扰 Vite HMR', () => {
    expect(mainTsx).toContain("navigator.serviceWorker.register('/sw.js')")
    expect(mainTsx).toMatch(/import\.meta\.env\.PROD\s+&&\s+'serviceWorker' in navigator/)
  })
})

describe('弱网启动', () => {
  function boot() {
    const window = new EventTarget()
    const page = new Map()
    const documentElement = {
      setAttribute: (key: string, value: string) => page.set(key, value),
      removeAttribute: (key: string) => page.delete(key),
    }
    const script = indexHtml.match(/<script>([\s\S]*?)<\/script>/)![1]
    runInNewContext(script, { window, document: { documentElement }, setTimeout, clearTimeout })
    return { window, status: () => page.get('data-boot') }
  }

  it('等待 8 秒后显示重试，应用就绪后取消提示和计时器', () => {
    vi.useFakeTimers()
    try {
      const { window, status } = boot()
      vi.advanceTimersByTime(7999)
      expect(status()).toBeUndefined()
      vi.advanceTimersByTime(1)
      expect(status()).toBe('slow')
      window.dispatchEvent(new Event('app-ready'))
      window.dispatchEvent(new Event('unhandledrejection'))
      expect(status()).toBeUndefined()
      const fast = boot()
      fast.window.dispatchEvent(new Event('app-ready'))
      vi.advanceTimersByTime(10000)
      expect(fast.status()).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('启动脚本报错时无需等待超时', () => {
    const { window, status } = boot()
    window.dispatchEvent(new Event('error'))
    expect(status()).toBe('failed')
    expect(indexHtml).toContain('重新加载')
  })
})
