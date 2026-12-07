# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

`AGENTS.md` 是仓库权威说明，涵盖完整架构、API 行为、测试约定和部署安全规则。开始工作前按任务阅读它以及相关专题文档；修改命令或架构时同步更新 `AGENTS.md` 与本文件。本文件只保留高频入口和跨文件关键约束。

## 常用命令

要求 Node.js 24+（本机服务使用 `node:sqlite`）。以下命令从仓库根目录执行：

```powershell
npm install
Copy-Item .env.example .env   # 配置 FISH_API_KEY
npm run dev                   # 本机 Next.js，127.0.0.1:3000
npm run build
npm run start
npm run typecheck
npm test
npm run test:watch
npx vitest run src/lib/fish.test.ts  # 单个测试文件
node scripts/voices-e2e.mjs         # 先构建；Edge + 模拟上游的浏览器验收
```

云端 Workers + D1 常用流程：

```powershell
npm run cloud:build
npm run cloud:typecheck
npm run cloud:db:migrate       # 本地 D1
npm run cloud:preview
node scripts/voices-e2e.mjs --cloud
node scripts/cloud-resource-check.mjs
npm run cloud:db:migrate:remote
npm run cloud:deploy
```

没有 ESLint/Prettier 脚本；常规验证使用 `npm run typecheck` 和 `npm test`。部署流程见 `docs/cloudflare-deployment.md`。

## 架构与关键边界

- **双运行时，刻意隔离。** 本机是 Next.js App Router + React 19 + TypeScript strict；API 使用 Node.js runtime 和 `node:sqlite`。云端由 `src/cloudflare/web/app`、vinext 静态导出和 `src/cloudflare/worker.ts` 组成，持久化使用 D1。不要在 Workers bundle 引入 `node:sqlite`、undici 或 ProxyAgent，也不要把两端的 `fetch`/`FormData` 实现混用。
- **声音生命周期跨多个模块。** `src/app/api/voices` 路由协调验证、`VoiceStore`（`src/lib/db.ts`）和 Fish 上游客户端（`src/lib/fish.ts`）；声音创建、状态刷新和删除的失败语义以 `AGENTS.md` 为准。`VoiceStore.update` 仅更新已有记录，不能退化成 upsert。创建或上游结果不确定时不自动重试，避免重复创建/误删。
- **Fish multipart 的运行时要求。** 本机 Fish 请求使用 undici；multipart 必须使用 undici 的 `FormData`，且 `next.config.mjs` 的 `serverExternalPackages` 必须保留 undici。云端使用 Workers 原生 API。修改上游请求前先查 `docs/fish-audio/` 中的官方文档摘录。
- **请求防护和部署身份不能混淆。** 本机 host/origin 校验由 `src/lib/request-guard.ts` 实施。云端固定 `APP_ORIGIN`、同源写请求和安全头不是身份认证；当前配置可公开访问并共享声音库、Fish 额度及删除能力。修改认证、来源校验或部署配置前，先阅读 `AGENTS.md` 与 `docs/cloudflare-deployment.md`。
- **UI 状态集中协调。** `src/components/voice-studio.tsx` 管理声音列表、克隆与 TTS 共享状态，面板负责各工作区；样式使用 CSS Modules，主题 token 位于 `src/app/globals.css`。改 UI 前阅读 `DESIGN.md`。保持 TTS 音频 URL、请求取消、超时、轮询和 bfcache 恢复等生命周期语义，细节见 `AGENTS.md`。
- **测试与环境。** Vitest + Testing Library；测试不访问真实 Fish。使用 Vitest 全局 `describe`/`it`/`expect`（不要从 `vitest` 导入）；组件测试标注 `// @vitest-environment jsdom`。Fish 客户端支持注入 fetcher，路由测试可 mock 上游。

## 本机配置

`.env` 中设置 `FISH_API_KEY`；可选项为 `FISH_MODEL`、`FISH_PROXY`、`FISH_API_BASE_URL` 和 `DATA_DIR`。代理仅通过 `FISH_PROXY` 配置。SQLite 为单实例同步访问，默认位于 `DATA_DIR/voices.db`。

不要未经确认处理根目录音频素材；修改前确认相关文件不是用户素材。完整限制（上传大小/时长、TTS 输入、超时和 API 状态码）以 `AGENTS.md` 为准。
