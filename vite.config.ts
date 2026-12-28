import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 测试时（vitest worker）不要加载 plugin-react@6：它在 vitest worker 里会抛
// "Cannot read properties of undefined (reading 'config')"，让所有测试文件直接挂掉。
// 测试全是纯领域函数、无 JSX，不需要 React 插件。dev/build 不受影响。
// 不直接用 process：仓库没装 @types/node，tsc -b 会报 TS2591。从 globalThis 上拿，
// 运行时行为完全一样（vitest/node 都注入 process.env）。
const nodeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
const isTest = nodeEnv?.VITEST === 'true' || nodeEnv?.NODE_ENV === 'test'
export default defineConfig({
  plugins: isTest ? [] : [react(), {
    name: 'offline-app',
    apply: 'build',
    enforce: 'post',
    // 外部样式下载期间允许浏览器先画出内联启动页，main.tsx 在样式就绪后切换。
    transformIndexHtml(html) {
      return html.replaceAll('<link rel="stylesheet"', `<link rel="stylesheet" media="print" data-app-css onload="this.media='all'"`)
    },
    async generateBundle(_, bundle) {
      // dist 里可能保留上次发布的文件。只取这次构建的产物，包含动态 import 的词条详情。
      const assets = Object.keys(bundle).filter(name => /\.(js|css)$/.test(name)).sort()
      const worker = await this.fs.readFile('public/sw.js', { encoding: 'utf8' })
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: worker
          .replace("const CACHE_VERSION = 'dev'", `const CACHE_VERSION = 'v${Date.now().toString(36)}'`)
          .replace('const BUILD_ASSETS = []', `const BUILD_ASSETS = ${JSON.stringify(assets)}`),
      })
    },
  }],
  // 避开常用的 5173，开发和预览默认使用独立端口。
  server: {
    port: 5180,
  },
  preview: {
    port: 5180,
  },
  // dist 是「前端成品 + 词典接口」的 IIS 站点根：构建产物写进 dist，
  // 但 dist 里同时有 bin/(dll 会被 IIS 占用锁定)、App_Data/、Dict.aspx 等接口文件。
  // 若让 Vite 清空 dist，删 bin 会失败并导致整个构建中止（前端不产出）——所以禁用它。
  // 前端旧产物（assets/index.html）由 scripts/deploy-iis.mjs 负责清理。
  build: {
    emptyOutDir: false,
    rollupOptions: {
      output: {
        // 把「生成的内容数据」单独拆一个 chunk：它体积最大(约1MB)且变动最少，
        // 与应用代码分开后，改业务代码不会让用户重下这份数据（缓存命中）。
        manualChunks(id: string) {
          if (id.includes('node_modules')) return 'vendor'
          if (id.includes('/src/domain/data.ts')) return 'content'
          return undefined
        },
      },
    },
  },
})
