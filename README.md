# 声音克隆与文本转语音

本机个人使用的语音工具：上传参考音频在 Fish Audio 创建私有声音，之后选择声音、输入文字生成 MP3。应用只监听本机，不提供登录、多用户、任务队列或生成历史。

使用 **Next.js 16 + React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui + SQLite**。

## 技术栈

- Next.js 16 App Router、React 19、TypeScript strict
- Tailwind CSS v4、shadcn/ui（Radix primitives）
- SQLite：Node.js 内置 `node:sqlite`，无需额外数据库服务
- Fish Audio HTTP API（服务端调用，API Key 不进入浏览器）
- Vitest + Testing Library

需要 Node.js 24+（`node:sqlite`）和可访问 Fish Audio 的网络。

## 快速开始

```powershell
cd C:\Users\Offset\Documents\Ai_PROJ\voice-clone
npm install

Copy-Item .env.example .env
notepad .env   # 填写 FISH_API_KEY

npm run dev
```

浏览器打开 `http://127.0.0.1:3000`。停止服务按 `Ctrl+C`。

如需代理，在 `.env` 设置：

```dotenv
FISH_PROXY=http://127.0.0.1:7897
```

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 开发服务器，固定 `127.0.0.1:3000` |
| `npm run build` | 生产构建 |
| `npm run start` | 启动生产构建，固定 `127.0.0.1:3000` |
| `npm run typecheck` | TypeScript 检查 |
| `npm test` | 运行全部 Vitest 测试 |
| `npm run test:watch` | 监听模式 |

单个测试文件：

```powershell
npx vitest run src/lib/fish.test.ts
```

## 配置

配置从根目录 `.env`（或 `.env.local`）读取；系统环境变量优先。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `FISH_API_KEY` | 空 | 必填，仅服务端读取；缺失时接口返回 503 |
| `FISH_MODEL` | `s2.1-pro-free` | 必须在 `src/lib/config.ts` 的白名单内 |
| `FISH_PROXY` | 空 | 可选 HTTP/HTTPS 代理；只影响 Fish 请求 |
| `FISH_API_BASE_URL` | `https://api.fish.audio` | 上游地址，通常不需要修改 |
| `DATA_DIR` | `./data` | SQLite 数据库所在目录；相对路径按项目根解析 |

真实 `.env`、`data/` 和音频文件均已加入 `.gitignore`。

## 功能

1. 输入名称、选择 WAV/MP3/M4A/Opus 音频（最大 50 MiB）创建私有声音。
2. 未就绪声音每 3 秒自动刷新，最多 20 次；可手动刷新。
3. 只有 `trained` 声音可以合成；文本限制 1–5,000 字符。
4. 生成后使用 Blob URL 播放和下载 MP3；新结果替换旧结果并释放旧 URL。
5. “删除本地记录”只删除 SQLite 中的记录，不删除 Fish Audio 上的私有声音；删除前会确认。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/voices` | multipart `name` + `audio`；返回 201 |
| `GET` | `/api/voices` | 返回 `{voices, warning}`，刷新未就绪声音 |
| `DELETE` | `/api/voices/[id]` | 只删本地记录，返回 204 |
| `POST` | `/api/tts` | JSON `{voice_id, text}`；返回 `audio/mpeg` |

错误统一返回 `{"detail":"中文提示"}`；克隆和合成不会自动重试，避免重复创建或计费。

## 数据与安全

- 声音记录保存在 `data/voices.db`（SQLite，WAL）；上传音频不归档。
- 数据库写入使用“只更新已存在记录”的语义，刷新不会复活已删除记录。
- 刷新按声音 single-flight，5 秒上游超时；单个失败降级为 `warning`。
- 写接口校验 Origin 与 Host 同源；`GET /api/voices` 也校验本机 Host；`next.config.mjs` 附加 CSP、X-Frame-Options、nosniff、Referrer-Policy。
- 服务固定监听本机，不以多进程方式运行；SQLite 连接和单例按进程使用。

## 验证状态（2026-12-02）

- Vitest：9 个测试文件、93 项通过（数据层、Fish 客户端、API、请求防护、UI）。
- `npm run typecheck`、`npm run build`、`npm run dev` 均通过。
- 前端列表请求有 30 秒超时；上传按实际接收字节限制为 51 MiB；刷新总预算 8 秒；生产 CSP 不再允许 `unsafe-eval` 或任意 WebSocket。
- 真实 Fish Audio：使用已有 `trained` 声音合成成功（MP3、44.1 kHz、约 3.3 秒）；Edge 连接 Next 页面完成播放与下载，CSP/Origin 正常。
- 真实克隆：Next 版本次上游请求遇到一次瞬时 502，未产生重复声音，接口按设计提示“结果不确定”且不重试；克隆路径由 Fish 客户端和路由测试覆盖，建议在上游稳定后从页面重试一次。

## 目录

```
src/app/             App Router 页面与 API route handlers
src/components/      VoiceStudio 与 shadcn/ui 组件
src/lib/             配置、Fish 客户端、SQLite、请求防护、类型
data/                SQLite 数据库（不提交）
docs/fish-audio/     Fish Audio 官方文档汇总
```