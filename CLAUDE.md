# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

`AGENTS.md` 是仓库权威说明，涵盖完整架构、API 行为、测试约定和部署安全规则。开始工作前按任务阅读它以及相关专题文档；修改命令或架构时同步更新 `AGENTS.md` 与本文件。本文件只保留高频入口和跨文件关键约束。

## 常用命令

要求 Node.js 24+（本机服务使用 `node:sqlite`）。以下命令从仓库根目录执行：

`npm run check:project` 拒绝旧根源码、迁移、截图、应用配置及迁移前构建归档回流；当前 `apps/local/.next`、根 `dist` 与 `deploy/.wrangler` 保留各自用途。

```powershell
npm install
Copy-Item .env.example .env   # 配置 FISH_API_KEY
npm run dev                   # 本机 Next.js，固定 127.0.0.1:3000
npm run build
npm run start                 # 同样只监听回环地址
npm run typecheck
npm test
npm run test:watch
npx vitest run apps/local/src/server/fish.test.ts  # 单个测试文件
node scripts/voices-e2e.mjs         # 先构建；Edge + 模拟上游的浏览器验收
```

云端 Workers + D1 常用流程：

```powershell
npm run cloud:build
npm run cloud:typecheck
npm run cloud:db:migrate       # 仅本地模拟 D1
Copy-Item deploy/.dev.vars.example deploy/.dev.vars
npm run cloud:preview          # wrangler dev，127.0.0.1:8787
node scripts/voices-e2e.mjs --cloud
node scripts/cloud-resource-check.mjs
npm run cloud:db:migrate:remote
npm run cloud:deploy
```

没有 ESLint/Prettier 脚本；常规验证使用 `npm run typecheck` 和 `npm test`，发布前再跑 `npm run build`。部署与首次配置见 `docs/cloudflare-deployment.md`。

`scripts/voices-e2e.mjs` 默认使用临时数据库和本地模拟上游，不访问真实 Fish；只有显式传入音频路径（如 `node scripts/voices-e2e.mjs ./x.wav`）才会真实上传，会消耗账号额度。

## 关键入口

| 范围 | 位置 |
| --- | --- |
| 本机 API | `apps/local/src/app/api/voices`（GET/POST）、`apps/local/src/app/api/voices/[id]`（DELETE）、`apps/local/src/app/api/tts`（POST） |
| 本机服务端与共享规则 | `apps/local/src/server/` 与 `packages/shared/src/`：`config`、`fish`、`db`、`request-guard`、`body-limit`、`audio-duration`、`voice-name`、`upload-policy` |
| 云端实现 | `apps/cloudflare/src/`：Worker、API、认证、D1 与 Fish；`apps/cloudflare/web/app`：vinext 静态工作台 |
| UI | `packages/studio/src/components/voice-studio.tsx` 管理共享状态，其余为各工作区面板；主题 token 在 `packages/studio/src/globals.css` |
| 构建与部署 | `apps/local/next.config.mjs`、`apps/cloudflare/vite.config.ts`、`deploy/wrangler.jsonc`、`deploy/migrations/` |

## 架构与关键边界

- **双运行时，刻意隔离。** 本机是 Next.js App Router + React 19 + TypeScript strict；API 使用 Node.js runtime 和 `node:sqlite`。云端由 vinext 静态导出 + Workers 原生 API + D1 组成。两端的 API 路径与响应结构保持一致，但实现、数据和限制独立；不要在 Workers bundle 引入 `node:sqlite`、undici 或 ProxyAgent，也不要把两端的 `fetch`/`FormData` 实现混用。
- **声音生命周期跨多个模块。** `apps/local/src/app/api/voices` 路由协调验证、`VoiceStore`（`apps/local/src/server/db.ts`）和 Fish 上游客户端（`apps/local/src/server/fish.ts`）；声音创建、状态刷新和删除的失败语义以 `AGENTS.md` 为准。`VoiceStore.update` 仅更新已有记录，不能退化成 upsert。创建或上游结果不确定时不自动重试，避免重复创建/误删。
- **Fish multipart 的运行时要求。** 本机 Fish 请求使用 undici；multipart 必须使用 undici 的 `FormData`，且 `apps/local/next.config.mjs` 的 `serverExternalPackages` 必须保留 `undici`。云端使用 Workers 原生 API。修改上游请求前先查 `docs/fish-audio/` 中的官方文档摘录。
- **请求防护和部署身份不能混淆。** 本机 host/origin 校验由 `apps/local/src/server/request-guard.ts` 实施。云端固定 `APP_ORIGIN`、同源写请求和安全头不是身份认证；当前配置显式 `ACCESS_MODE=public`，任何访问者都能使用共享声音库、Fish 额度和删除能力。修改认证、来源校验或部署配置前，先阅读 `AGENTS.md` 与 `docs/cloudflare-deployment.md`。
- **数据与限制两端不同。** 本机 SQLite 为单进程同步访问（`DATA_DIR/voices.db`），上传上限 50 MiB、表单 51 MiB；云端 D1 从空库开始、不迁移本机数据，上限为 50,000,000 / 51,000,000 字节。云端禁止 `FISH_PROXY`，密钥只能通过 Worker Secret 配置。
- **UI 状态集中协调。** `packages/studio/src/components/voice-studio.tsx` 管理声音列表、克隆与 TTS 共享状态，面板负责各工作区；样式使用 CSS Modules，主题 token 位于 `packages/studio/src/globals.css`。改 UI 前阅读 `docs/design.md`。保持 TTS 音频 URL、请求取消、超时、轮询和 bfcache 恢复等生命周期语义，细节见 `AGENTS.md`。
- **测试与环境。** Vitest + Testing Library；`apps/**/*.test.ts(x)`、`packages/**/*.test.ts(x)`，环境默认 node。使用 Vitest 全局 `describe`/`it`/`expect`（不要从 `vitest` 导入）；组件测试标注 `// @vitest-environment jsdom`。测试不访问真实 Fish；Fish 客户端支持注入 fetcher，路由测试可 mock 上游。

## 本机配置

`.env` 中设置 `FISH_API_KEY`；可选项为 `FISH_MODEL`（白名单见 `apps/local/src/server/config.ts`）、`FISH_PROXY`、`FISH_API_BASE_URL` 和 `DATA_DIR`。代理仅通过 `FISH_PROXY` 配置，应用不会隐式使用系统代理。

## 工作约定

- README 保留新人操作，专题文档承载技术细节。架构和流程决策按 write-notes-like-deepseek 原地同步已有笔记；新决定另建并互链，纯文案调整不新建。文档导航与决策入口见 [docs](docs/README.md)，验证结果必须标明实际范围。

- 开发前把商定的任务写入 `TODO.md`，完成并实际验证后再勾选；文首是最近验证记录。
- 行为变更同步更新测试和 `AGENTS.md` / 本文件；UI 变更同步 `docs/design.md`；部署相关同步 `docs/cloudflare-deployment.md`。
- 不要未经确认替换、切片、上传或删除根目录或 `res/` 下的音频素材。
- 可预期错误统一为 `{"detail":"中文提示"}`；不把请求体、密钥、音频内容、用户文本或上游响应体写入错误和日志。
- 创建、合成、删除失败都不自动重试；上游 502/504 的克隆结果不确定时，保留状态码并提示先核对 Fish Audio。当前工作台在结果待核对时阻止再次创建，手动解除不发请求，不释放 D1 占位。

## 工作区兼容

工程门禁：`npm run verify`；完整模拟验收：`npm run verify:functional`。提交前运行两者，失败不得勾选完成。CI 使用相同命令；详见 [测试矩阵](docs/testing.md)。遵循 `.editorconfig`，检查不得只留在 temp 脚本中。

根命令和单一锁文件保持兼容，先在根目录 `npm install`。应用只能依赖共享包，共享包不能引用应用。根 `.env`、`data/`、`res/`、`deploy/.dev.vars` 和 `deploy/.wrangler/state` 保留；本机统一通过 `scripts/local.mjs` 启动，Node.js 请求运行时由 `apps/local/src/instrumentation.ts` 确保根环境配置可见。详细目录和验证步骤见 [开发指南](docs/development.md)。
