# Repository Guidelines

本文件是仓库的权威说明；`CLAUDE.md` 保留同一主题的精简版本，修改命令或架构时请同步更新两处。

## 项目概览

本机个人使用的声音克隆与文本转语音工具：上传参考音频，在 Fish Audio 创建私有声音，再选择声音、输入文字生成 MP3。使用 **Next.js 16 App Router + React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui + SQLite**，只监听本机，不提供登录、多用户、任务队列、批处理或生成历史。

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
npx vitest run src/lib/fish.test.ts   # 单个文件
```

需要代理时，pip 与 Fish 请求分别配置；本应用在 `.env` 设置 `FISH_PROXY`，不会隐式使用系统代理。

## 目录

```
src/app/              # App Router 页面与 route handlers
src/app/api/voices/   # GET/POST 声音；[id] DELETE
src/app/api/tts/      # POST 合成
src/components/       # VoiceStudio（客户端组件）与 shadcn/ui
src/lib/              # config、fish、db、errors、request-guard、types
data/                 # voices.db / 旧 voices.json（不提交）
docs/fish-audio/      # Fish Audio 文档汇总
```

## 架构要点

- **运行模型**：Next App Router；所有 API route handler 显式 `runtime = "nodejs"`、`dynamic = "force-dynamic"`。SQLite 是进程内同步访问，单实例运行，不要引入多 worker/多实例共享同一数据库文件的写入假设。
- **数据层**：`src/lib/db.ts` 使用 `node:sqlite` 的 `DatabaseSync`，表 `voices(id, name, state, created_at)`，启用 WAL 和 busy_timeout。`VoiceStore.list/get/insert/update/delete`；`update` 只更新已存在记录，返回 `false`，绝不追加，避免刷新复活删除项。默认路径为 `DATA_DIR/voices.db`，单例由 `getVoiceStore()` 懒加载。
- **Fish 客户端**：`src/lib/fish.ts` 使用 `undici` fetch；可选 `ProxyAgent`。`createVoice` 使用 multipart（`type=tts`、`visibility=private`、`train_mode=fast`、`voices` 文件），`getVoice` 默认 5 秒超时，`synthesize` 校验 MIME 和 ID3/MP3 帧头。克隆/合成都**不重试**；502/504 在克隆时改为“结果不确定，先检查 Fish Audio”的提示。
- **状态刷新**：`GET /api/voices` 只查询 `created`/`training` 声音；同一声音用模块级 `Set` 做 single-flight；`store.update` 只更新已存在记录；单个失败汇总为 `warning`；最后重新读取数据库再返回。
- **上传**：`POST /api/voices` 先检查 `Content-Length`（>51 MiB 返回 413），再解析表单；名称 1–100 字符，文件非空、≤50 MiB，扩展名限 wav/mp3/m4a/opus。上游成功但 SQLite 保存失败时返回 500，消息包含声音 ID 并提示不要重复克隆。
- **删除**：`DELETE /api/voices/[id]` 只删除本地 SQLite 记录，返回 204，不调用 Fish Audio 删除接口。前端删除前用 shadcn AlertDialog 明确提示“Fish Audio 上的私有声音仍保留”。
- **本机防护**：`src/lib/request-guard.ts` 的 `assertLocalHost` 校验 Host 为 127.0.0.1/localhost/::1；`assertLocalWrite` 额外要求 Origin 与 scheme+Host 完全同源（缺少 Origin 的 curl 允许）。GET 声音列表也校验 Host。`next.config.mjs` 附加 CSP、X-Frame-Options、nosniff、Referrer-Policy。
- **前端**：`src/components/voice-studio.tsx` 是单个客户端组件；集中管理按钮禁用、AbortController、3 秒轮询（最多 20 次）、删除确认、Blob URL 生命周期。失败保留输入和旧音频；新音频释放旧 URL。DELETE 直接处理 204，不解析 JSON。
- **错误**：可预期错误抛 `AppError`，统一 `{"detail":"中文提示"}`；不把请求体、密钥或上游响应体写入错误/日志。

## API 路由

| 方法 | 路径 | 要点 |
|------|------|------|
| `POST` | `/api/voices` | multipart `name` + `audio`；201 JSON Voice |
| `GET` | `/api/voices` | `{voices, warning}`；刷新未就绪、single-flight、no-store |
| `DELETE` | `/api/voices/[id]` | 仅删本地记录；204 |
| `POST` | `/api/tts` | JSON `{voice_id, text}`；返回 `audio/mpeg`，no-store |

## 测试约定

- Vitest + Testing Library；`src/**/*.test.ts(x)`；组件测试文件头使用 `// @vitest-environment jsdom`。
- 测试不访问真实 Fish Audio；`FishClient` 支持注入 fetcher，路由测试用 `vi.mock`。
- 修改行为需同步更新测试；当前覆盖数据层 CRUD/持久化、Fish 错误映射/MIME、API 201/204/409/422/413、实际字节上限、single-flight、update-only、Origin/Host、UI 渲染/克隆/TTS/列表超时/204 删除。
- 不要直接 `import { describe } from "vitest"`；项目使用 `globals: true`，直接使用全局 API（当前 Vitest 5 在本环境会报运行器错误）。

## 配置

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `FISH_API_KEY` | 空 | 必填，仅服务端读取；缺失时请求返回 503 |
| `FISH_MODEL` | `s2.1-pro-free` | 必须在 `src/lib/config.ts` 白名单内 |
| `FISH_PROXY` | 空 | 可选 HTTP/HTTPS 代理 |
| `FISH_API_BASE_URL` | `https://api.fish.audio` | 上游地址 |
| `DATA_DIR` | `./data` | SQLite 目录；相对项目根解析 |

## 工作约定

- 开发前把商定的任务写入 `TODO.md`，完成并实际验证后再勾选。
- 代码遵循 TypeScript strict；Tailwind v4 无 `tailwind.config`；shadcn 组件在 `src/components/ui`。
- 未经确认不要替换、切片、上传或删除根目录音频素材。
- 不要把密钥、音频内容或用户文本写入日志、错误信息或提交。