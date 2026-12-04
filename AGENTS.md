# Repository Guidelines

本文件是仓库的权威说明；`CLAUDE.md` 保留同一主题的精简版本，修改命令或架构时请同步更新两处。

## 项目概览

本机个人使用的声音克隆与文本转语音工具：上传 30–90 秒的 MP3/WAV 参考音频，在 Fish Audio 创建私有声音，再选择声音、输入文字生成 MP3。使用 **Next.js 16 App Router + React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui + SQLite**，只监听本机，不提供登录、多用户、任务队列、批处理或生成历史。

## 命令

所有命令在项目根目录执行（Node.js 24+，因为使用 `node:sqlite`）：

```powershell
npm install
Copy-Item .env.example .env   # 然后填写 FISH_API_KEY

# 开发（固定 127.0.0.1:3000）
npm run dev

# 生产构建与启动
npm run build
npm run start

# 类型检查与测试
npm run typecheck
npm test
node scripts/voices-e2e.mjs          # 先构建，使用 Edge 和本地模拟上游验收创建、删除
npm run test:watch                    # 监听模式
npx vitest run src/lib/fish.test.ts   # 单个文件
```

需要代理时，pip 与 Fish 请求分别配置；本应用在 `.env` 设置 `FISH_PROXY`，不会隐式使用系统代理。

## 目录

```
src/app/              # App Router 页面与 route handlers
src/app/api/voices/   # GET/POST 声音；[id] DELETE
src/app/api/tts/      # POST 合成
src/components/       # VoiceStudio（客户端组件）与 shadcn/ui
src/lib/              # config、fish、db、audio-duration、body-limit、voice-name、errors、request-guard、types
data/                 # voices.db / 旧 voices.json（不提交）
docs/fish-audio/      # Fish Audio 文档汇总
```

## 架构要点

- **运行模型**：Next App Router；所有 API route handler 显式 `runtime = "nodejs"`、`dynamic = "force-dynamic"`。SQLite 是进程内同步访问，单实例运行，不要引入多 worker/多实例共享同一数据库文件的写入假设。
- **数据层**：`src/lib/db.ts` 使用 `node:sqlite` 的 `DatabaseSync`，表 `voices(id, name, state, created_at)`，启用 WAL 和 busy_timeout；`Voice.createdAt` 为可选的 ISO 时间，接口原样返回。`VoiceStore.list/get/insert/update/delete`；`update` 只更新已存在记录，返回 `false`，绝不追加，避免刷新复活删除项。默认路径为 `DATA_DIR/voices.db`，单例由 `getVoiceStore()` 懒加载。
- **Fish 客户端**：`src/lib/fish.ts` 使用 `undici` fetch；可选 `ProxyAgent`。`createVoice` 使用 multipart（`type=tts`、`visibility=private`、`train_mode=fast`、`voices` 文件），必须使用 `undici` 导出的 `FormData`；与全局 `FormData` 混用会被序列化为 `text/plain`，导致上游 415/502。`getVoice` 默认 5 秒超时，`synthesize` 校验 MIME 和 ID3/MP3 帧头。克隆/合成都**不重试**；502/504 在克隆时改为“结果不确定，先检查 Fish Audio”的提示。
- **状态刷新**：`GET /api/voices` 只查询 `created`/`training` 声音；同一声音用模块级 `Set` 做 single-flight（预算耗尽后下轮从首个未处理模型继续）；每个声音 5 秒超时，整次刷新 8 秒预算，剩余不足 250ms 时停止并追加 `warning`；`store.update` 只更新已存在记录；单个失败汇总为 `warning`；最后重新读取数据库再返回。
- **上传**：`POST /api/voices` 先用 `Content-Length` 预检（>51 MiB 返回 413），再由 `src/lib/body-limit.ts` 的 `readLimitedBody` 按实际累计字节限制请求体（超限立即取消流并返回 413），然后解析表单；名称 1–100 字符；名称会去除首尾/连续空白，并用 NFKC + 小写键查重，创建期间占用名称键，数据库已有同名时返回 409；每次只接受 1 个文件，仅限 `.mp3`/`.wav`，且扩展名与实际音频格式必须匹配；时长 30–90 秒（WAV 按 data/byteRate，MP3 按 Xing/VBRI 或逐帧累计）；文件非空、≤50 MiB。上游成功但 SQLite 保存失败时返回 500，消息包含声音 ID 并提示不要重复克隆。
- **删除**：`DELETE /api/voices/[id]` 先调用 Fish Audio 删除上游模型（404 视为已删除），成功后删除本地 SQLite 记录，返回 204；本地不存在返回 404；上游删除失败时保留本地记录并返回错误。前端用 shadcn AlertDialog 明确提示会同时删除上游且不可恢复。
- **本机防护**：`src/lib/request-guard.ts` 的 `assertLocalHost` 校验 Host 为 127.0.0.1/localhost/::1；`assertLocalWrite` 额外要求 Origin 与 scheme+Host 完全同源（缺少 Origin 的 curl 允许）。GET 声音列表也校验 Host。`next.config.mjs` 附加 CSP、X-Frame-Options、nosniff、Referrer-Policy；CSP 仅在开发环境允许 `unsafe-eval` 与 `ws:`/`wss:`，生产环境不允许。
- **前端**：`src/components/voice-studio.tsx` 是单个客户端组件；包含“声音克隆 / 文本转语音”工作区；声音克隆页“创建新模型”表单在上、“我的模型”列表在下。点击创建后滚动到下方“模型创建进度”显示创建中/成功/失败，失败时保留输入并可重试；模型以卡片展示 `createdAt`、状态，可切换用于 TTS、删除或分页浏览。集中管理按钮禁用、AbortController（列表 30 秒，克隆/合成 200 秒）、3 秒轮询（最多 20 次）、删除确认、Blob URL 生命周期（`pagehide` 时释放）。失败保留输入和旧音频；新音频释放旧 URL。DELETE 直接处理 204，不解析 JSON。
- **错误**：可预期错误抛 `AppError`，统一 `{"detail":"中文提示"}`；不把请求体、密钥或上游响应体写入错误/日志。

## API 路由

| 方法 | 路径 | 要点 |
|------|------|------|
| `POST` | `/api/voices` | multipart `name` + 单个 `audio`；MP3/WAV、30–90 秒；201 JSON Voice，同名 409 |
| `GET` | `/api/voices` | `{voices, warning}`（Voice 含 `createdAt`）；刷新未就绪、single-flight（预算耗尽后下轮从首个未处理模型继续）、no-store |
| `DELETE` | `/api/voices/[id]` | 删除上游与本地记录；上游 404 视为已删除；成功 204，本地不存在 404 |
| `POST` | `/api/tts` | 仅接受 `voice_id`、`text`；声音不存在 404，非 `trained` 409，输入非法 422；返回 `audio/mpeg`，no-store |

## 测试约定

- Vitest + Testing Library；`src/**/*.test.ts(x)`；组件测试文件头使用 `// @vitest-environment jsdom`。
- 测试不访问真实 Fish Audio；`FishClient` 支持注入 fetcher，路由测试用 `vi.mock`。
- 修改行为需同步更新测试；当前覆盖数据层 CRUD/持久化、名称规范化/查重、MP3/WAV 时长解析、Fish multipart 编码/错误映射/MIME、API 201/204/409/422/413、实际字节上限、单文件/格式/时长校验、single-flight（预算耗尽后下轮从首个未处理模型继续）、update-only、Origin/Host、UI 渲染/克隆/TTS/列表超时/204 删除。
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
- 代码遵循 TypeScript strict；Tailwind v4 无 `tailwind.config`；shadcn 组件在 `src/components/ui`。
- 未经确认不要替换、切片、上传或删除根目录音频素材。
- 不要把密钥、音频内容或用户文本写入日志、错误信息或提交。