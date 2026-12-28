# 词根侦探 · RootDetective V1

通过**词根词缀拆解**来背英语单词的网页应用。把长单词拆成「词根 + 前缀 + 后缀」，
配合中文释义、例句与词源故事，让记忆有迹可循，而不是死记硬背。

> 本地可练 **10,080 词**，含 3,192 个词根拆解词、2,925 个复合词和 3,963 个整词。
> 词根主库有 2,284 个词素，其中 2,000 个词根，分为 42 个主题世界。

---

## 功能特性

- **三种题型**。词根题按词素拼，复合词按两个单词拼，整词先猜义再回忆拼写。日常练习每轮 10 词，结束后可查看小结。
- **查词和关联学习**。首页和地图共用搜索，精确结果和关联词优先。输错一个字母或颠倒相邻字母时，长度至少为 4 的英文查询也能获得本地拼写建议。
- **主题世界**：单词按主题世界组织，循序渐进。
- **错词本**。答错后保留，当场订正仍可完成练习。在两个不同的日期独立答对才移出。词根配对复习单独安排。
- **进度备份**。设置页支持导出 JSON，导入时可核对已学词数和错词数，再确认覆盖。浏览历史只留在本机。
- **听写模式**：隐藏拼写，凭发音 / 释义回想，强化输出记忆。
- **手机端适配**：底部导航栏 + 竖排卡片布局，移动端体验完整。
- **安装和离线练习**。在「设置」里查看安装方式和离线准备状态。首次联网保存完成后，断网仍能启动、搜索本地词库、查看词根地图和做题。
- **多端同步（脚手架）**：内置基于 Supabase 的远端适配器，可按需开启跨设备进度同步。
- **内容质量闸门**：`scripts/validate-content.mjs` 对切分、释义、例句做规则校验，保证词库干净。

---

## 技术栈

- **构建**：[Vite](https://vite.dev/) 8
- **框架**：[React](https://react.dev/) 19 + TypeScript 7
- **测试**：[Vitest](https://vitest.dev/) 5
- **运行时要求**：Node `^22.12.0 || ^24.0.0 || >=26.0.0`

---

## 本地运行

```bash
# 安装依赖
npm install

# 首次开发时从仓库内的词典生成查词分片，生产构建会自动执行
npm run dict:build

# 启动开发服务器
npm run dev

# 生产构建
npm run build

# 预览构建产物
npm run preview

# 运行测试
npm test

# 校验词库内容质量闸门
npm run validate:content

# 统计考试词表中的独立可练词数
npm run practice:coverage
```

---

## 部署（纯前端）

本项目的学习功能和兜底查词都由前端完成。构建时会把 `App_Data/dict.db` 转成 `public/dict-shards/` 下的分片 JSON，浏览器只在本地词库未命中时懒加载需要的分片。生产环境只需要静态托管 `dist/`，不要求 IIS、ASP.NET、Node 或 Python。

### 构建并打包

```bash
npm run deploy
```

`npm run build` 会先执行 `npm run dict:build`，再构建前端和词典分片。

### 静态托管

- 网站**物理路径 = 本项目根目录下的 `dist/`**（不是项目根目录）。
- 默认文档设为 `index.html`。
- `dist/dict-shards/` 是浏览器懒加载的词典分片，不能省略。

### PWA 和微信弱网启动

- 将同一批构建产物部署到 HTTPS 站点根目录。先上传静态资源，最后更新 `index.html` 和 `sw.js`，两者都应允许浏览器及时检查更新。用本机 `npm run preview` 可以测试离线模式，开发模式不注册 Service Worker。
- 手机进入「更多 → 设置」。支持直接安装时可点「安装应用」。在微信中可通过右上角菜单用系统浏览器打开，在 iPhone 上可用 Safari 的「分享 → 添加到主屏幕」。不同浏览器的本地进度可能不互通，换浏览器前可先导出进度。
- 看到「离线练习已就绪」后即可断网。内置词库、复合词、词根地图和词条详情随应用一起保存。扩展词典按查询缓存，未加载的分片仍需联网。发音取决于本机语音或可用的音频文件。
- 启动提示内嵌在 HTML 里。主脚本或样式失败时立即显示重试按钮，等待超过 8 秒时也可以手动重试。网络恢复后如果资源加载成功，页面会自动进入学习界面。首次访问连 HTML 都没有收到时，浏览器无法显示站内提示。

### 两层职责

| 层 | 技术 | 作用 | 是否必需 |
| --- | --- | --- | --- |
| 前端 | React + Vite（静态文件） | 拼词、复习、错词本等全部学习功能，词库打包进 JS | 必需 |
| 词典 | `dict-shards/*.json`（浏览器懒加载） | 兜底词典：查词根库里没有的词，返回音标 + 释义 | 搜陌生词时加载 |

### 为什么本地只用 NPM 也能跑

`npm run dev` 和 `npm run preview` 默认都使用 **5180** 端口，若端口已被占用，以终端实际输出为准。词典分片由同一个静态服务器提供，不再请求 `/Dict.aspx`。

> 上传服务器时记得整个 `dist/` 一起传，尤其是 `dict-shards/`。以后若换了 `dict.db` 词库，重新运行 `npm run dict:build`。

### 旧版接口兼容

仓库仍保留 `Dict.aspx` 和 `server.py`，用于旧部署或兼容已有 IIS 站点。新前端不依赖它们。若需要运行旧版 Python 服务：

```powershell
# 先构建前端，并确认 dist/App_Data/dict.db 已存在
npm run build
$env:HOST = '127.0.0.1'
$env:PORT = '8000'
python server.py
```

- 它提供旧版 `/Dict.aspx` 词典接口，也顺带托管 `dist/` 下的前端静态文件。
- 受限环境若 `0.0.0.0` 绑定被拒，可 `HOST=127.0.0.1 PORT=8765 python server.py`。

---

## 目录结构

```
src/
  domain/        领域模型与内容（data.ts 由脚本生成，含词库与错词本）
  data/          本地存储 / 设置 / 云端同步适配器
  views/         查词、地图、练习和小结
scripts/         内容生成与校验管线（构建词根、选词、拆词素、例句、组装、闸门）
tests/           单元测试（Vitest）
docs/            设计文档与素材
```

---

## 词库与内容生成

词库由 `scripts/` 下的管线生成：构建词根表 → 选词 → 词素拆分 → 生成释义/例句 →
组装进 `src/domain/data.ts` → 跑质量闸门。重新生成可参考：

```bash
npm run content:all
```

复合词和整词快照可分别用 `npm run compounds:build` 和 `npm run practice:build` 从 `App_Data/dict.db` 生成。正常构建与测试使用仓库快照，无需读取数据库。

考试词表按中考、高考、四级、六级标签取并集。原表有 7,111 个规范化词形，`reservior` 是 `reservoir` 的误拼。纠错后共 7,110 个独立词条，分别有 3,144 个词根题、3 个复合题、3,963 个整词题。搜索旧拼写时会提示纠正，旧档案沿用正确拼写下的进度。覆盖率衡量能否进入练习，例句与词源拆解的覆盖范围另计。

---

## 多端同步（Supabase，可选）

默认仅本地存储。如需开启跨设备同步，在项目根目录创建 `.env`：

```env
VITE_SUPABASE_URL=https://<your-project>.supabase.co
VITE_SUPABASE_ANON_KEY=<your-anon-key>
```

远端需有一张 `profiles` 表（Postgres）：

```sql
create table profiles (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
```

> 同步为纯 `fetch` 实现的轻量脚手架：未配置上述环境变量时自动降级为本地模式，
> 不引入额外依赖。开启 RLS 时，请为 anon key 配置允许按 `id` upsert / select 的策略。

---

## License

见仓库 [`LICENSE`](./LICENSE) 文件。
