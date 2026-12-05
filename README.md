# 声音克隆与文本转语音

本机个人使用的语音工具：上传一段 30–90 秒的 MP3/WAV 参考音频，在 Fish Audio 创建私有声音，之后选择声音、输入文字生成 MP3。应用只监听本机，不提供登录、多用户、任务队列或生成历史。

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
| `node scripts/voices-e2e.mjs` | 先构建，再使用 Edge、本地模拟上游与临时数据库验收完整流程 |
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

1. 输入名称、选择单个 MP3/WAV 音频（时长 30–90 秒，最大 50 MiB）创建私有声音。名称限 1–100 字符，会去除首尾与连续空白；与已有模型同名（忽略大小写、全角差异）时前后端都会提示修改。
2. 未就绪声音每 3 秒自动刷新，最多 20 次；可手动刷新。
3. 只有 `trained` 声音可以合成；文本限制 1–5,000 字符。
4. 生成后使用 Blob URL 播放和下载 MP3；新结果替换旧结果并释放旧 URL。
5. “删除模型”会同时删除本地 SQLite 记录和 Fish Audio 上的私有声音；上游已不存在时仍可清理本地记录，删除前会明确确认且不可恢复。
6. 侧栏提供“克隆声音 / 文本转语音”两个工作区，切换时保留输入草稿与生成结果。克隆页按准备参考音频、命名模型、提交创建三个步骤展示；右侧为音频要求，下方为“我的模型”声音库，“查看声音库”按钮滚动定位到列表。
7. 提交后在表单内展示“模型创建进度”；失败保留名称与音频，创建结果不确定时先核对 Fish Audio，避免重复克隆。模型卡片展示名称、状态和创建时间，支持分页、删除和“用于文本转语音”。
8. 播放器支持播放暂停、键盘调整进度、静音、音量与 MP3 下载；合成失败保留旧音频。删除请求有 200 秒超时，删除完成或失败后继续轮询其他训练中的模型。
9. 首屏由服务端读取 SQLite 直接渲染声音库与合成下拉；后台刷新静默进行，文本转语音与删除确认弹窗按需加载，减少打开等待。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/voices` | multipart `name` + 单个 `audio`（MP3/WAV，30–90 秒）；成功 201 返回含 `createdAt` 的 Voice，同名 409 |
| `GET` | `/api/voices` | 返回 `{voices, warning}`（含 `createdAt`），刷新未就绪声音 |
| `DELETE` | `/api/voices/[id]` | 删除 Fish Audio 模型与本地记录；上游 404 视为已删除；成功 204 |
| `POST` | `/api/tts` | JSON `{voice_id, text}`，请求体最大 64 KiB（超限 413），文本限 5,000 字符；返回 `audio/mpeg` |

错误统一返回 `{"detail":"中文提示"}`；克隆和合成不会自动重试，避免重复创建或计费。

## 数据与安全

- 声音记录保存在 `data/voices.db`（SQLite，WAL）；上传音频不归档。
- 数据库写入使用“只更新已存在记录”的语义，刷新不会复活已删除记录。
- 刷新按声音 single-flight，5 秒上游超时；单个失败降级为 `warning`。
- 写接口校验 Origin 与 Host 同源；`GET /api/voices` 也校验本机 Host；`next.config.mjs` 附加 CSP、X-Frame-Options、nosniff、Referrer-Policy。
- 服务固定监听本机，不以多进程方式运行；SQLite 连接和单例按进程使用。
- TTS 在 JSON 解析前按声明长度预检并按实际字节限制请求体，超限立即取消流；不会将请求内容写入错误信息。
- 参考音频的时长读取由文件选择、提交和失败重试共享，仅保留当前文件与解析结果；声音排序仅在列表变化时重新计算。
- 首页动态渲染并在服务端读取 SQLite 作为初始列表；后台刷新静默进行，文本转语音与删除弹窗按需加载（2026-12-05 实测声音可见约 5.3 秒 → 0.4 秒，首屏脚本 168 KB → 144 KB）。

## 验证记录

- 当前检查与验证结果见 `TODO.md` 文首。以下为历史验收记录，日期以各条为准。
- 参考音频限制：本地生产服务实测 29/91 秒、M4A、伪装 MP3、多文件均返回 422，未调用 Fish Audio（2026-12-03）。
- 真实创建：修复 multipart 编码后，从本地接口创建模型返回 201，GET 列表可见，测试用模型已从本地和 Fish Audio 删除（2026-12-03）。
- 真实删除：本地 DELETE 返回 204 后上游模型查询为 404；同名模型可再次创建并再次删除（2026-12-03）。
- `npm run typecheck`、`npm run build`、`npm run dev` 均通过。
- 前端列表请求有 30 秒超时；上传按实际接收字节限制为 51 MiB；刷新总预算 8 秒；生产 CSP 不再允许 `unsafe-eval` 或任意 WebSocket。
- 真实 Fish Audio：使用已有 `trained` 声音合成成功（MP3、44.1 kHz、约 3.3 秒）；Edge 连接 Next 页面完成播放与下载，CSP/Origin 正常。
- 历史克隆排查：曾遇到瞬时 502；修复 multipart 编码后已于 2026-12-03 验证创建与删除。更早的通用错误提示不足以还原具体失败原因，再次出现时应先核对 Fish Audio 并查看安全的详细错误，避免重复创建。

## 目录

```
src/app/             App Router 页面与 API route handlers
src/components/      VoiceStudio 与 shadcn/ui 组件
src/lib/             配置、Fish 客户端、SQLite、请求防护、类型
data/                SQLite 数据库（不提交）
docs/fish-audio/     Fish Audio 官方文档汇总
```
