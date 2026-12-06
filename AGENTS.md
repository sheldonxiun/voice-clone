# Repository Guidelines

本文件是仓库的权威说明；`CLAUDE.md` 保留同一主题的精简版本，修改命令或架构时请同步更新两处。

## 项目概览

本机个人使用的声音克隆与文本转语音工具：上传 30–90 秒的 MP3/WAV 参考音频，在 Fish Audio 创建私有声音，再选择声音、输入文字生成 MP3。本机使用 **Next.js 16 App Router + React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui + SQLite**，只监听回环地址。另有独立的 Cloudflare Workers + D1 云端版本，可公开访问或使用 Access 保护，共享声音库和 Fish 额度；两端均不提供独立用户账户、任务队列、批处理或生成历史。

## 命令

### Cloudflare 云端版本

云端与本机实现隔离：`src/cloudflare/web/app` 经 `vite.cloud.config.ts` 静态导出到 `dist/client`，`src/cloudflare/worker.ts` 提供原生 Workers API，D1 schema 在 `migrations/`，部署配置在 `deploy/wrangler.jsonc`。本机仍使用下述 Next.js + SQLite 命令。

```powershell
npm run cloud:build
npm run cloud:typecheck
npm run cloud:db:migrate       # 仅本地模拟 D1
npm run cloud:preview
node scripts/voices-e2e.mjs --cloud
node scripts/cloud-resource-check.mjs
npm run cloud:db:migrate:remote
npm run cloud:deploy
```

云端从空 D1 库开始，共享声音库和 Fish 账户，单文件 50,000,000 字节、表单 51,000,000 字节；本机保持 50/51 MiB。云端静态首页由 API 挂载加载，无服务端初始声音。原生 fetch/FormData 不与本机 undici 混用；Workers 包不得包含 node:sqlite 或 ProxyAgent。上传用实际计数流+原生 multipart 与 File 分块解析，TTS 前缀校验后流式传输。创建占位存 D1 且不确定失败不自动释放；刷新租约与游标存 D1，状态仅 UPDATE。

所有静态资源和 API 先检查固定 APP_ORIGIN。当前部署显式 `ACCESS_MODE=public`，无需登录，任何访问者均能使用共享库、消耗 Fish 额度和删除模型；来源校验不是身份认证。`access`、缺失或未知模式值均验证 Access JWT，缺少团队域名/Audience 拒绝访问；DEV_LOCAL 仅在 HTTP 回环地址预览时跳过 JWT，生产不能以此绕过 Access。FISH_API_KEY 存 Secret，创建声音需模型写入权限（models:write），云端禁止 FISH_PROXY。部署配置含现有账户的资源 ID 和来源，自行部署须替换。免费版 CPU/内存及真实 Fish 完整流程须线上验证，不自动开通付费。部署步骤与维护见 `docs/cloudflare-deployment.md`。

所有命令在项目根目录执行（Node.js 24+，因为使用 `node:sqlite`）：

```powershell
npm install
Copy-Item .env.example .env   # 然后填写 FISH_API_KEY（bash: cp .env.example .env）

# 开发（固定 127.0.0.1:3000）
npm run dev

# 生产构建与启动
npm run build
npm run start

# 类型检查与测试
npm run typecheck
npm test
node scripts/voices-e2e.mjs          # 先构建，使用 Edge 和本地模拟上游验收创建、训练、合成播放下载、删除及移动布局
npm run test:watch                    # 监听模式
npx vitest run src/lib/fish.test.ts   # 单个文件
```

需要代理时，pip 与 Fish 请求分别配置；本应用在 `.env` 设置 `FISH_PROXY`，不会隐式使用系统代理。

本项目没有 ESLint/Prettier 脚本，提交前用 `npm run typecheck` 与 `npm test` 验证。

## 目录

```
src/app/              # App Router 页面、layout 与全局样式（globals.css 存放主题 token）
src/app/api/voices/   # GET/POST 声音；[id] DELETE
src/app/api/tts/      # POST 合成
src/components/       # voice-studio.tsx 状态容器 + clone/library/tts 面板（各配 *.module.css）
src/components/ui/    # 仅 button 与 alert-dialog
src/lib/              # config、fish、db、audio-duration、body-limit、voice-name、errors、request-guard、types
data/                 # voices.db（含 -wal/-shm，不提交）
docs/fish-audio/      # Fish Audio 官方文档摘录；改上游请求前先查这里
DESIGN.md             # 配色/布局/交互与验收口径；改 UI 前先读
TODO.md               # 任务清单；开工前写入，验证后勾选
```

## 架构要点

- **运行模型**：Next App Router；所有 API route handler 显式 `runtime = "nodejs"`、`dynamic = "force-dynamic"`；首页同样 `runtime = "nodejs"`、`dynamic = "force-dynamic"`，请求时服务端读取 SQLite 并作为 `initialVoices` 传给 VoiceStudio。SQLite 是进程内同步访问，单实例运行，不要引入多 worker/多实例共享同一数据库文件的写入假设。
- **数据层**：`src/lib/db.ts` 使用 `node:sqlite` 的 `DatabaseSync`，表 `voices(id, name, state, created_at)`，启用 WAL 和 busy_timeout；`Voice.createdAt` 为可选的 ISO 时间，接口原样返回。`VoiceStore.list/get/insert/update/delete`；`update` 只更新已存在记录，返回 `false`，绝不追加，避免刷新复活删除项。默认路径为 `DATA_DIR/voices.db`，单例由 `getVoiceStore()` 懒加载。
- **Fish 客户端**：`src/lib/fish.ts` 使用 `undici` fetch；可选 `ProxyAgent`。`createVoice` 使用 multipart（`type=tts`、`visibility=private`、`train_mode=fast`、`voices` 文件），必须使用 `undici` 导出的 `FormData`；与全局 `FormData` 混用会被序列化为 `text/plain`，导致上游 415/502。`next.config.mjs` 的 `serverExternalPackages` 必须保留 `undici`，否则服务端会拿到全局实现。`getVoice` 默认 5 秒超时，`synthesize` 校验 MIME 和 ID3/MP3 帧头。克隆/合成都**不重试**；502/504 在克隆时改为“结果不确定，先检查 Fish Audio”的提示。
- **状态刷新**：`GET /api/voices` 只查询 `created`/`training` 声音；同一声音用模块级 `Set` 做 single-flight（预算耗尽后下轮从首个未处理模型继续）；每个声音 5 秒超时，整次刷新 8 秒预算，剩余不足 250ms 时停止并追加 `warning`；`store.update` 只更新已存在记录；单个失败汇总为 `warning`；最后重新读取数据库再返回。
- **上传**：`POST /api/voices` 先用 `Content-Length` 预检（>51 MiB 返回 413），再由 `src/lib/body-limit.ts` 的 `readLimitedBody` 按实际累计字节限制请求体（超限立即取消流并返回 413），然后解析表单；名称 1–100 字符；名称会去除首尾/连续空白，并用 NFKC + 小写键查重，创建期间占用名称键，数据库已有同名时返回 409；每次只接受 1 个文件，仅限 `.mp3`/`.wav`，且扩展名与实际音频格式必须匹配；时长 30–90 秒（WAV 按 data/byteRate，MP3 按 Xing/VBRI 或逐帧累计）；文件非空、≤50 MiB。上游成功但 SQLite 保存失败时返回 500，消息包含声音 ID 并提示不要重复克隆。
- **删除**：`DELETE /api/voices/[id]` 先调用 Fish Audio 删除上游模型（404 视为已删除），成功后删除本地 SQLite 记录，返回 204；本地不存在返回 404；上游删除失败时保留本地记录并返回错误。前端用 shadcn AlertDialog 明确提示会同时删除上游且不可恢复。
- **本机防护**：`src/lib/request-guard.ts` 的 `assertLocalHost` 校验 Host 为 127.0.0.1/localhost/::1；`assertLocalWrite` 额外要求 Origin 与 scheme+Host 完全同源（缺少 Origin 的 curl 允许）。GET 声音列表也校验 Host。`next.config.mjs` 附加 CSP、X-Frame-Options、nosniff、Referrer-Policy；CSP 仅在开发环境允许 `unsafe-eval` 与 `ws:`/`wss:`，生产环境不允许。
- **前端**：VoiceStudio 将声音库展示在克隆模块下方，侧栏提供克隆声音和文本转语音入口，查看声音库按钮滚动定位到模型区域；文本转语音保留独立工作区，共享声音列表、草稿、请求与音频 URL。克隆页支持拖放、文件移除、进度反馈和失败重试；声音库支持名称搜索、状态筛选、分页、加载骨架、选中高亮、删除确认并选中就绪声音用于合成。桌面端主区标题栏吸顶并适配锚点偏移。列表超时 30 秒，克隆及合成超时 200 秒，待训练状态每 3 秒轮询最多 20 次。合成失败保留旧音频，替换或 pagehide 时释放 URL。pagehide 中止在途请求；从 bfcache 恢复（pageshow persisted）时清除被中止请求的忙状态、提示结果不确定并重新加载列表。文本转语音下拉与声音库同样按创建时间倒序。
- **前端**：首页服务端读取 SQLite 作为初始声音列表，首屏 HTML 直接包含声音库与 TTS 可选项；挂载后的刷新和训练轮询静默进行（不置 `listing`），只有手动「刷新声音」显示加载态。文本转语音面板与删除确认弹窗使用 `next/dynamic` 按需加载，Radix 与 TTS 代码不进入首屏 bundle。VoiceStudio 将声音库展示在克隆模块下方，侧栏提供克隆声音和文本转语音入口，查看声音库按钮滚动定位到模型区域；文本转语音保留独立工作区，共享声音列表、草稿、请求与音频 URL。克隆页支持拖放、进度反馈和失败重试；声音库支持分页、删除确认并选中就绪声音用于合成。列表超时 30 秒，克隆及合成超时 200 秒，待训练状态每 3 秒轮询最多 20 次。合成失败保留旧音频，替换或 pagehide 时释放 URL。pagehide 中止在途请求；从 bfcache 恢复（pageshow persisted）时清除被中止请求的忙状态、提示结果不确定并重新加载列表。文本转语音下拉与声音库同样按创建时间倒序。
- **错误**：可预期错误抛 `AppError`，统一 `{"detail":"中文提示"}`；不把请求体、密钥或上游响应体写入错误/日志。

## API 路由

| 方法 | 路径 | 要点 |
|------|------|------|
| `POST` | `/api/voices` | multipart `name` + 单个 `audio`；MP3/WAV、30–90 秒；201 JSON Voice，同名 409 |
| `GET` | `/api/voices` | `{voices, warning}`（Voice 含 `createdAt`）；刷新未就绪、single-flight（预算耗尽后下轮从首个未处理模型继续）、no-store |
| `DELETE` | `/api/voices/[id]` | 删除上游与本地记录；上游 404 视为已删除；成功 204，本地不存在 404 |
| `POST` | `/api/tts` | 仅接受 `voice_id`、`text`；请求体按声明长度预检与实际字节限制为 64 KiB（超限 413），文本限 5,000 字符；声音不存在 404，非 `trained` 409，输入非法 422；返回 `audio/mpeg`，no-store |

## 测试约定

- Vitest + Testing Library；`src/**/*.test.ts(x)`；组件测试文件头使用 `// @vitest-environment jsdom`。
- 测试不访问真实 Fish Audio；`FishClient` 支持注入 fetcher，路由测试用 `vi.mock`。
- 修改行为需同步更新测试；当前覆盖数据层 CRUD/持久化、名称规范化/查重、MP3/WAV 时长解析、Fish multipart 编码/错误映射/MIME、API 201/204/409/422/413、实际字节上限、单文件/格式/时长校验、single-flight（预算耗尽后下轮从首个未处理模型继续）、update-only、Origin/Host、UI 渲染/克隆/TTS/列表超时/204 删除、服务端初始声音与静默刷新。
- 项目使用 `globals: true`，测试中直接使用全局 API，不要显式从 `vitest` 导入 `describe`/`it`/`expect`。

## 配置

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `FISH_API_KEY` | 空 | 必填，仅服务端读取；缺失时请求返回 503 |
| `FISH_MODEL` | `s2.1-pro-free` | 白名单：`s1`、`s2-pro`、`s2.1-pro`、`s2.1-pro-free`、`drama-3`、`s3-pro` |
| `FISH_PROXY` | 空 | 可选 HTTP/HTTPS 代理 |
| `FISH_API_BASE_URL` | `https://api.fish.audio` | 上游地址 |
| `DATA_DIR` | `./data` | SQLite 目录；相对项目根解析 |

## 工作约定

- 开发前把商定的任务写入 `TODO.md`，完成并实际验证后再勾选。
- 代码遵循 TypeScript strict；Tailwind v4 无 `tailwind.config`，主题 token 在 `src/app/globals.css`；面板样式用 CSS Module，shadcn 组件在 `src/components/ui`。
- 未经确认不要替换、切片、上传或删除根目录音频素材。
- 不要把密钥、音频内容或用户文本写入日志、错误信息或提交。
- 创建结果不确定时保留安全的连接/超时原因及上游 HTTP 状态码，并提示先核对 Fish Audio；不自动重试，不回显上游响应体。

- TTS 自定义播放器与深色橙色 UI 一致，通过原生 HTMLAudioElement 事件同步播放、时间、进度与音量；支持键盘操作及 MP3 下载。
- 删除请求与克隆、合成一样有 200 秒前端超时；删除结束或克隆失败后继续轮询其余待训练声音。Fish 响应体读取超时保留 504，拒绝非音频 MIME 时取消响应流。
- `src/components/ui` 仅保留当前使用的 button 与 alert-dialog；Vitest 使用 Vite 内置 `resolve.tsconfigPaths` 解析路径别名。
- 前端音频时长探测缓存当前 File 的解析 Promise，选择、提交、重试共享读取；重置或更换文件时替换缓存，不保存原始字节。组件卸载后不得继续发起克隆请求。声音排序按 voices 变化缓存，每个日期仅解析一次。
- 可用技能：Sentry `code-review` 检查正确性、安全、性能与测试覆盖；Vercel `vercel-react-best-practices` 指导 React/Next.js 优化。按实际收益选规则，保留本项目单实例与本机运行约束。
