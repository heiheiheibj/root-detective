// Vite 将当前构建的 JS、CSS（含动态分片）和版本号写进这两个常量。
const CACHE_VERSION = 'dev'
const BUILD_ASSETS = []
const SHELL_CACHE = `rootdetective-shell-${CACHE_VERSION}`
const RUNTIME_CACHE = `rootdetective-runtime-${CACHE_VERSION}`
const INDEX = new URL('./index.html', self.location.href).href
const ICONS = ['./icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png']

async function installShell() {
  const index = await fetch(INDEX, { cache: 'reload' })
  if (!index.ok) throw new Error('无法下载启动页')
  const html = await index.clone().text()
  if (!html.includes('id="root"') || !/<script[^>]+type="module"/i.test(html)) {
    throw new Error('启动页不完整')
  }
  const urls = new Set(BUILD_ASSETS.map(path => new URL(path, INDEX).href))
  for (const match of html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi)) {
    const url = new URL(match[1], INDEX)
    if (url.origin === self.location.origin) urls.add(url.href)
  }

  // 缺少任何必要模块都不接管页面。防止静态服务器把丢失的 JS 重写为 200 的 HTML。
  const cache = await caches.open(SHELL_CACHE)
  const required = [...urls].filter(url => /\.(js|css)$/.test(new URL(url).pathname))
  await Promise.all(required.map(async url => {
    const response = await fetch(url)
    const type = response.headers.get('content-type') || ''
    const expected = new URL(url).pathname.endsWith('.css') ? /text\/css/i : /javascript|ecmascript/i
    if (!response.ok || !expected.test(type)) {
      throw new Error('离线资源不可用 ' + url)
    }
    await cache.put(url, response)
  }))
  await cache.put(INDEX, index)
  // 个别图标缺失不影响离线练习。
  const optional = [...urls].filter(url => !required.includes(url))
  await Promise.all([...optional, ...ICONS].map(url => cache.add(url).catch(() => undefined)))
  await self.skipWaiting()
}

self.addEventListener('install', event => event.waitUntil(installShell()))

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(key =>
      /^rootdetective-(shell|runtime)-/.test(key) && key !== SHELL_CACHE && key !== RUNTIME_CACHE
    ).map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})

// 首页和带 hash 的资源必须来自同一版。已安装后直接打开本地首页，浏览器在后台检查新版 SW。
async function openApp(request) {
  const cache = await caches.open(SHELL_CACHE)
  const index = await cache.match(INDEX, { ignoreVary: true })
  if (index) return index
  try {
    return await fetch(request)
  } catch {
    return new Response('<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><p>离线文件已丢失，请联网后重试。</p><a href="/">重新打开</a>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }
}

async function staticResource(request) {
  // Vite 带 Vary: Origin，<script crossorigin> 与安装时的 fetch 可能有不同请求头。
  // 仅对本应用的同源公开文件忽略 Vary，仍精确匹配路径和查询串。
  const shell = await caches.open(SHELL_CACHE)
  const precached = await shell.match(request, { ignoreVary: true })
  if (precached) return precached
  const runtime = await caches.open(RUNTIME_CACHE)
  const cached = await runtime.match(request, { ignoreVary: true })
  if (cached) return cached
  const response = await fetch(request)
  if (response.status === 200 && response.type === 'basic' && !response.headers.get('content-type')?.includes('text/html')) {
    await runtime.put(request, response.clone()).catch(() => undefined)
  }
  return response
}

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(openApp(request))
    return
  }
  if (/^\/(assets|dict-shards|icons|audio)\//.test(url.pathname) ||
      url.pathname === '/manifest.webmanifest' || url.pathname === '/favicon.svg') {
    event.respondWith(staticResource(request))
  }
})
