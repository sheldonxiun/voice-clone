# CLAUDE.md

This file provides concise guidance to Claude Code (claude.ai/code) when working with this repository. The authoritative version is `AGENTS.md`; update both when commands or architecture change.

## 技术栈

Next.js 16 App Router + React 19 + TypeScript strict + Tailwind CSS v4 + shadcn/ui + `node:sqlite`。

## 命令

```powershell
npm install
Copy-Item .env.example .env   # 填写 FISH_API_KEY
npm run dev                   # 127.0.0.1:3000

npm run build
npm run start
npm run typecheck
npm test
npx vitest run src/lib/fish.test.ts
```

需要 Node.js 24+（`node:sqlite`）。代理只在 `.env` 的 `FISH_PROXY` 配置，不使用系统代理。

## 结构

```
src/app/api/voices/route.ts       # GET/POST
src/app/api/voices/[id]/route.ts  # DELETE 本地记录
src/app/api/tts/route.ts          # POST 合成
src/components/voice-studio.tsx   # 客户端主界面
src/components/ui/                # shadcn/ui
src/lib/db.ts                     # SQLite VoiceStore
src/lib/body-limit.ts             # 按实际字节限制请求体
src/lib/fish.ts                   # Fish Audio 客户端
src/lib/request-guard.ts          # Origin/Host 校验
src/lib/config.ts                 # 环境配置
src/lib/types.ts                  # Voice 类型
```

## 架构要点

- API route handler 全部 `runtime = "nodejs"`、`dynamic = "force-dynamic"`；SQLite 同步访问，单实例运行。
- `VoiceStore`：WAL、`list/get/insert/update/delete`；`update` 只更新已存在记录，绝不追加；默认 `DATA_DIR/voices.db`。
- `FishClient`：undici、可选 ProxyAgent；克隆/合成不重试；克隆 502/504 提示结果不确定；5 秒状态查询超时；MP3 MIME/帧头校验。
- `GET /api/voices`：仅刷新 created/training；模块级 Set single-flight；每声音 5 秒超时、整次 8 秒预算、剩余 <250ms 停止；失败汇总 warning；最后重读数据库。
- `POST /api/voices`：`Content-Length` 预检 + `readLimitedBody` 实际字节限制（51 MiB），文件 ≤50 MiB，扩展名白名单；本地保存失败带声音 ID，不要重复克隆。
- `POST /api/tts`：仅接受 `voice_id`/`text`；声音不存在 404、非 trained 409、输入非法 422；返回 `audio/mpeg`。
- `DELETE`：只删本地 SQLite，成功 204、不存在 404；前端 AlertDialog 说明 Fish Audio 声音仍保留。
- `assertLocalHost` / `assertLocalWrite`：Host 限本机；写请求 Origin 必须与 scheme+Host 同源；GET 列表也校验 Host。
- `next.config.mjs` 附加 CSP、X-Frame-Options、nosniff、Referrer-Policy。
- UI：3 秒轮询最多 20 次、AbortController（列表 30 秒、克隆/合成 200 秒）、Blob URL 释放（含 pagehide）、DELETE 204 不解析 JSON、失败保留输入和旧音频。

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