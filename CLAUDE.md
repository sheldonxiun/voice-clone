# CLAUDE.md

This file provides concise guidance to Claude Code (claude.ai/code) when working with this repository. The authoritative version is `AGENTS.md`; update both when commands or architecture change.

## 技术栈

云端部署配置显式 `ACCESS_MODE=public`，无需团队域名/Audience；任何访问者可操作共享声音库、消耗 Fish 额度和删除模型。固定 APP_ORIGIN、写请求同源与安全头仍保留，来源校验不是身份认证。`access`、未设置或未知模式均验证 Access JWT，缺少配置拒绝访问。

Next.js 16 App Router + React 19 + TypeScript strict + Tailwind CSS v4 + shadcn/ui + `node:sqlite`。

## 命令 

云端额外命令：`npm run cloud:build`、`cloud:typecheck`、`cloud:db:migrate`（本地 D1）、`cloud:preview`、`cloud:db:migrate:remote`、`cloud:deploy`；浏览器验收 `node scripts/voices-e2e.mjs --cloud`，资源验收 `node scripts/cloud-resource-check.mjs`。完整部署说明见 `docs/cloudflare-deployment.md`。

云端使用 `src/cloudflare/web/app` + vinext 静态导出、原生 Workers API + D1，与本机 Next/SQLite/undici 隔离。云端文件 50,000,000 字节、表单 51,000,000 字节，本机保持 50/51 MiB；从空共享库开始，不迁移数据，不保存音频历史或使用 R2。模型仍在 Fish。原生 FormData/fetch 不混用 undici；File 分块解析、TTS 流式返回。D1 保存创建占位（不确定不自动释放）与刷新租约/游标，状态仅 UPDATE。所有页面、资源和 API 均检查固定 APP_ORIGIN，并按上述模式决定是否验证 Access JWT。DEV_LOCAL 仅 HTTP 回环预览时跳过 JWT，不能在生产绕过 Access；API Key 用 Secret，创建需模型写入权限（models:write），禁止云端代理。配置含现有部署资源，自行部署须替换。免费资源及真实 Fish 完整流程必须线上实测，不自动付费。

```powershell
npm install
Copy-Item .env.example .env   # 填写 FISH_API_KEY（bash: cp .env.example .env）
npm run dev                   # 127.0.0.1:3000

npm run build
npm run start
npm run typecheck
npm test
node scripts/voices-e2e.mjs          # 先构建，使用 Edge 和本地模拟上游验收创建、训练、合成播放下载、删除及移动布局
npm run test:watch            # 监听模式
npx vitest run src/lib/fish.test.ts
```

需要 Node.js 24+（`node:sqlite`）。代理只在 `.env` 的 `FISH_PROXY` 配置，不使用系统代理。没有 ESLint/Prettier 脚本，用 `npm run typecheck` 与 `npm test` 验证。

## 结构

```
src/app/api/voices/route.ts       # GET/POST
src/app/api/voices/[id]/route.ts  # DELETE 上游模型与本地记录
src/app/api/tts/route.ts          # POST 合成
src/app/globals.css               # 主题 token
src/components/voice-studio.tsx   # 客户端状态容器
src/components/*-panel.tsx        # 克隆 / 声音库 / TTS 面板，各配同名 .module.css
src/components/ui/                # 仅 button 与 alert-dialog
src/lib/db.ts                     # SQLite VoiceStore
src/lib/audio-duration.ts         # MP3/WAV 时长解析
src/lib/voice-name.ts             # 名称规范化与查重
src/lib/body-limit.ts             # 按实际字节限制请求体
src/lib/fish.ts                   # Fish Audio 客户端
src/lib/request-guard.ts          # Origin/Host 校验
src/lib/config.ts                 # 环境配置
src/lib/types.ts                  # Voice 类型
DESIGN.md                         # UI 配色/布局/验收口径
TODO.md                           # 任务清单；开工前写入，验证后勾选
```

## 架构要点

- API route handler 全部 `runtime = "nodejs"`、`dynamic = "force-dynamic"`；首页同样动态渲染，请求时服务端读取 SQLite 作为初始声音列表。SQLite 同步访问，单实例运行。
- `VoiceStore`：WAL、`list/get/insert/update/delete`；`update` 只更新已存在记录，绝不追加；默认 `DATA_DIR/voices.db`。
- `FishClient`：undici、可选 ProxyAgent；multipart 必须使用 undici 的 `FormData`（混用全局 FormData 会退化为 text/plain、上游 415/502）；`next.config.mjs` 的 `serverExternalPackages` 必须保留 `undici`；克隆/合成不重试；克隆 502/504 提示结果不确定；5 秒状态查询超时；MP3 MIME/帧头校验。
- `GET /api/voices`：仅刷新 created/training；模块级 Set single-flight（预算耗尽后下轮从首个未处理模型继续）；每声音 5 秒超时、整次 8 秒预算、剩余 <250ms 停止；失败汇总 warning；最后重读数据库。
- `POST /api/voices`：`Content-Length` 预检 + `readLimitedBody` 实际字节限制（51 MiB）；名称 1–100、规范化后查重，创建期间占用名称键（同名 409），仅 1 个文件，限 MP3/WAV，时长 30–90 秒；本地保存失败带声音 ID，不要重复克隆。
- `POST /api/tts`：仅接受 `voice_id`/`text`；请求体按声明长度预检与实际字节限制为 64 KiB（超限 413），文本限 5,000 字符；声音不存在 404、非 trained 409、输入非法 422；返回 `audio/mpeg`。
- `DELETE`：先删 Fish Audio 上游（404 视为已删除），再删本地 SQLite，成功 204、本地不存在 404；上游失败保留本地；AlertDialog 提示不可恢复。
- `assertLocalHost` / `assertLocalWrite`：Host 限本机；写请求 Origin 必须与 scheme+Host 同源；GET 列表也校验 Host。
- `next.config.mjs` 附加 CSP、X-Frame-Options、nosniff、Referrer-Policy。
- UI：VoiceStudio 将声音库展示在克隆模块下方，侧栏提供克隆声音和文本转语音入口，查看声音库按钮滚动定位到模型区域；文本转语音保留独立工作区，共享声音列表、草稿、请求与音频 URL。克隆页支持拖放、文件移除、进度反馈和失败重试；声音库支持名称搜索、状态筛选、分页、加载骨架、选中高亮、删除确认并选中就绪声音用于合成。桌面端主区标题栏吸顶并适配锚点偏移。列表超时 30 秒，克隆及合成超时 200 秒，待训练状态每 3 秒轮询最多 20 次。合成失败保留旧音频，替换或 pagehide 时释放 URL。pagehide 中止在途请求；bfcache 恢复时清除忙状态、提示结果不确定并重新加载。TTS 下拉与声音库同样按创建时间倒序。
- UI：首页服务端带出初始声音列表；挂载刷新与训练轮询静默，手动刷新才显示加载态；文本转语音面板与删除弹窗用 `next/dynamic` 按需加载。VoiceStudio 将声音库展示在克隆模块下方，侧栏提供克隆声音和文本转语音入口，查看声音库按钮滚动定位到模型区域；文本转语音保留独立工作区，共享声音列表、草稿、请求与音频 URL。克隆页支持拖放、进度反馈和失败重试；声音库支持分页、删除确认并选中就绪声音用于合成。列表超时 30 秒，克隆及合成超时 200 秒，待训练状态每 3 秒轮询最多 20 次。合成失败保留旧音频，替换或 pagehide 时释放 URL。pagehide 中止在途请求；bfcache 恢复时清除忙状态、提示结果不确定并重新加载。TTS 下拉与声音库同样按创建时间倒序。

## 测试

Vitest + Testing Library；测试不访问真实 Fish。组件测试用 `// @vitest-environment jsdom`。不要从 `vitest` 直接 import `describe/it/expect`，使用全局 API（当前环境有兼容问题）。

## 配置

| 变量 | 默认值 |
| --- | --- |
| `FISH_API_KEY` | 空（必填） |
| `FISH_MODEL` | `s2.1-pro-free`（白名单见 `src/lib/config.ts`） |
| `FISH_PROXY` | 空 |
| `FISH_API_BASE_URL` | `https://api.fish.audio` |
| `DATA_DIR` | `./data` |

不要提交 `.env`、`data/`、`.cache/` 或音频；未经确认不要处理根目录音频素材。
- 创建结果不确定时保留安全的连接/超时原因及上游 HTTP 状态码，并提示先核对 Fish Audio；不自动重试，不回显上游响应体。

- TTS 自定义播放器与深色橙色 UI 一致，通过原生 HTMLAudioElement 事件同步播放、时间、进度与音量；支持键盘操作及 MP3 下载。
- 删除请求与克隆、合成一样有 200 秒前端超时；删除结束或克隆失败后继续轮询其余待训练声音。Fish 响应体读取超时保留 504，拒绝非音频 MIME 时取消响应流。
- `src/components/ui` 仅保留当前使用的 button 与 alert-dialog；Vitest 使用 Vite 内置 `resolve.tsconfigPaths` 解析路径别名。
- 前端音频时长探测缓存当前 File 的解析 Promise，选择、提交、重试共享读取；重置或更换文件时替换缓存，不保存原始字节。组件卸载后不得继续发起克隆请求。声音排序按 voices 变化缓存，每个日期仅解析一次。
- 可用技能：Sentry `code-review` 检查正确性、安全、性能与测试覆盖；Vercel `vercel-react-best-practices` 指导 React/Next.js 优化。按实际收益选规则，保留本项目单实例与本机运行约束。
