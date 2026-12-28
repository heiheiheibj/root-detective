import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const origin = 'https://example.test'
const worker = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
const html = `<script type="module" crossorigin src="/assets/index-1.js"></script>
  <link rel="modulepreload" href="${origin}/assets/vendor.js">
  <link rel="stylesheet" href="./assets/app.css">
  <script src="//other.test/analytics.js"></script>
  <div id="root"></div>`

// 执行真实 SW 事件处理器，模拟预览服务的 Vary: Origin 响应。
function setup(badModule = false) {
  const handlers = new Map<string, (event: unknown) => void>()
  const self = {
    location: new URL('/sw.js', origin),
    addEventListener: (key: string, handler: (event: unknown) => void) => handlers.set(key, handler),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn() },
  }
  const cachesByName = new Map<string, Map<string, Response>>()
  const caches = {
    keys: async () => [...cachesByName.keys()],
    delete: async (key: string) => cachesByName.delete(key),
    open: async (name: string) => {
      const entries = cachesByName.get(name) ?? new Map<string, Response>()
      cachesByName.set(name, entries)
      return {
        add: async () => {},
        put: async (url: string, response: Response) => entries.set(url, response),
        match: async (req: string | Request, options?: CacheQueryOptions) => {
          if (typeof req !== 'string' && req.headers.has('Origin') && !options?.ignoreVary) return
          return entries.get(typeof req === 'string' ? req : req.url)?.clone()
        },
      }
    },
  }
  const fetch = vi.fn(async (url: string) => {
    if (!url.startsWith(origin + '/')) throw new Error('跨域请求')
    if (url.endsWith('index.html') || (badModule && url.endsWith('vendor.js'))) {
      return new Response(html, { headers: { 'Content-Type': 'text/html' } })
    }
    const mime = url.endsWith('.css') ? 'text/css' : 'text/javascript'
    return new Response(url, { headers: { 'Content-Type': mime, Vary: 'Origin' } })
  })
  runInNewContext(worker.replace('const BUILD_ASSETS = []', 'const BUILD_ASSETS = ["assets/shard-00.js"]'),
    { self, caches, fetch, URL, Response })
  function lifecycle(name: string) {
    return new Promise<void>((resolve) => handlers.get(name)!({ waitUntil: resolve }))
  }
  function request(path: string, mode = 'cors') {
    const request = { method: 'GET', url: new URL(path, origin).href, mode, headers: new Headers({ Origin: origin }) }
    let response: Promise<Response> | undefined
    handlers.get('fetch')!({ request, respondWith: (result: Promise<Response>) => { response = result } })
    return response
  }
  return { lifecycle, request, fetch, self, caches }
}

describe('Service Worker 离线安装', () => {
  it('首次安装后直接停服，入口、样式、预加载和动态分片都能命中', async () => {
    const { lifecycle, request, fetch } = setup()
    await lifecycle('install')
    expect(fetch).toHaveBeenCalledTimes(5)
    fetch.mockRejectedValue(new Error('offline'))
    expect(await (await request('/?from=wechat', 'navigate'))?.text()).toBe(html)
    expect(await (await request('/index.html'))?.text()).toBe(html)
    for (const path of ['/assets/index-1.js', '/assets/vendor.js', '/assets/app.css', '/assets/shard-00.js']) {
      expect(await (await request(path))?.text()).toBe(origin + path)
    }
    expect(request('https://other.test/assets/test.js')).toBeUndefined()
    expect(request('/api/user')).toBeUndefined()
    expect(fetch).toHaveBeenCalledTimes(5)
  })

  it('入口依赖被重写成 HTML 时不激活残缺的新版本', async () => {
    const { lifecycle, self } = setup(true)
    await expect(lifecycle('install')).rejects.toThrow('离线资源不可用')
    expect(self.skipWaiting).not.toHaveBeenCalled()
  })

  it('升级仅删除本应用的旧缓存', async () => {
    const { lifecycle, caches } = setup()
    await caches.open('another-app')
    await caches.open('rootdetective-shell-old')
    await caches.open('rootdetective-runtime-old')
    await lifecycle('install')
    await lifecycle('activate')
    expect(await caches.keys()).toEqual(['another-app', 'rootdetective-shell-dev'])
  })
})
