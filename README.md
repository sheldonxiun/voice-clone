# 声音克隆与文本转语音

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A524-339933?logo=nodedotjs&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-yellow.svg)

本机个人使用的语音工作台，基于 [Fish Audio](https://fish.audio) 提供两个功能：

1. **声音克隆** —— 上传 30–90 秒的 MP3/WAV 参考音频，在 Fish Audio 创建私有声音模型。
2. **文本转语音** —— 选择一个已就绪的声音模型，输入文字生成 MP3，可在线播放和下载。

服务只监听 `127.0.0.1:3000`，不提供登录、多用户、任务队列或生成历史；Fish Audio 只在服务端调用，`FISH_API_KEY` 不进入浏览器，克隆与合成失败不自动重试。项目为个人自用、按需维护，接口与行为可能随上游调整。

技术栈：**Next.js 16 App Router + React 19 + TypeScript strict + Tailwind CSS v4 + shadcn/ui + SQLite**。

## 主要功能

**声音克隆**

- 拖放或选择单个 MP3/WAV；前端预检格式、大小与时长，接入后再次校验扩展名与实际音频格式一致。
- 名称 1–100 字符，自动去除首尾与连续空白；与已有模型同名（忽略大小写与全角差异）时直接提示，不发起请求。
- 创建过程展示进度状态卡；失败保留名称与音频便于重试；上游 502/504 提示结果不确定，先核对再克隆。
- 声音库卡片展示名称、状态与创建时间，按创建时间倒序，每页 6 个；支持名称搜索与「全部 / 可用 / 进行中 / 失败」筛选，筛选变化回到第一页，加载中显示骨架，空结果可一键清除筛选。
- 未就绪声音每 3 秒轮询，最多 20 次，也可手动刷新；删除前明确提示会同时删除本地记录与上游模型且不可恢复。

**文本转语音**

- 只有 `trained` 声音可合成，文本 1–5,000 字符，支持 Ctrl/⌘ + Enter 提交。
- 生成结果用 Blob URL 播放与下载；播放器支持播放暂停、键盘调整进度、静音、音量与 MP3 下载。
- 合成失败保留上一段音频；替换或用页面离开时释放旧 URL。

**界面与加载**

- 深色暖灰 + 橙色主操作，桌面端主区标题栏吸顶并适配锚点偏移，390px 窄屏改为流式布局。
- 首页服务端读取 SQLite 直接输出声音库与合成下拉；首屏之后的刷新与训练轮询静默进行。
- 文本转语音面板与删除确认弹窗按需加载，Radix 与 TTS 代码不进入首屏包。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | Next.js 16 App Router、React 19、TypeScript strict |
| 样式 | Tailwind CSS v4（无 `tailwind.config`，主题 token 在 `src/app/globals.css`）、shadcn/ui、CSS Module |
| 数据 | `node:sqlite` 的 `DatabaseSync`，WAL + busy_timeout，默认 `data/voices.db` |
| 上游 | Fish Audio HTTP API，`undici` + 可选 `ProxyAgent` |
| 测试 | Vitest + Testing Library；E2E 用 `playwright-core` 驱动本机 Edge |

需要 Node.js 24+（`node:sqlite`）与可访问 Fish Audio 的网络。项目没有 ESLint/Prettier 脚本。

## 快速开始

```bash
git clone https://github.com/sheldonxiun/voice-clone.git
cd voice-clone

npm install
cp .env.example .env      # PowerShell: Copy-Item .env.example .env
# 编辑 .env，填入在 Fish Audio 控制台申请的 FISH_API_KEY

npm run dev
```

打开 <http://127.0.0.1:3000>，`Ctrl+C` 停止服务。

需要代理时只改 `.env`，应用不会隐式使用系统代理：

```dotenv
FISH_PROXY=http://127.0.0.1:7897
```

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 开发服务器，固定 `127.0.0.1:3000` |
| `npm run build` / `npm run start` | 生产构建与启动，同样只监听本机 |
| `npm run typecheck` | TypeScript 检查 |
| `npm test` | 运行全部 Vitest 测试 |
| `npm run test:watch` | 监听模式 |
| `npx vitest run src/lib/fish.test.ts` | 只跑单个文件 |
| `node scripts/voices-e2e.mjs` | 先构建，再用 Edge 跑完整流程（默认本地模拟上游 + 临时数据库 + 测试音频） |

E2E 默认不访问真实 Fish；只有显式传入音频路径（`node scripts/voices-e2e.mjs ./x.wav`）才会真实上传，会消耗账号额度。

## 配置

配置从根目录 `.env`（或 `.env.local`）读取，系统环境变量优先。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `FISH_API_KEY` | 空 | 必填，仅服务端读取；缺失时接口返回 503 |
| `FISH_MODEL` | `s2.1-pro-free` | 白名单：`s1`、`s2-pro`、`s2.1-pro`、`s2.1-pro-free`、`drama-3`、`s3-pro`（见 `src/lib/config.ts`） |
| `FISH_PROXY` | 空 | 可选 HTTP/HTTPS 代理，只影响 Fish 请求 |
| `FISH_API_BASE_URL` | `https://api.fish.audio` | 上游地址，通常不需要改 |
| `DATA_DIR` | `./data` | SQLite 目录，相对路径按项目根解析 |

## 接口

| 方法 | 路径 | 要点 |
| --- | --- | --- |
| `POST` | `/api/voices` | multipart `name` + 单个 `audio`；MP3/WAV、30–90 秒、≤50 MiB；成功 201 返回含 `createdAt` 的 Voice，同名 409，校验失败 422，超限 413 |
| `GET` | `/api/voices` | 返回 `{voices, warning}`，顺带刷新 `created`/`training` 声音；no-store |
| `DELETE` | `/api/voices/[id]` | 先删上游再删本地；上游 404 视为已删除；成功 204，本地不存在 404 |
| `POST` | `/api/tts` | JSON `{voice_id, text}`；请求体上限 64 KiB、文本 5,000 字符；不存在 404、未就绪 409、参数非法 422；返回 `audio/mpeg` |

错误统一为 `{"detail":"中文提示"}`；不把请求体、密钥或上游响应体写进错误信息与日志。

## 实现要点

- **运行模型**：所有 route handler 与首页均为 `runtime = "nodejs"`、`dynamic = "force-dynamic"`；首页请求时读 SQLite 并作为 `initialVoices` 交给 VoiceStudio。
- **数据层**：`VoiceStore` 提供 `list/get/insert/update/delete`；`update` 只更新已存在记录并返回布尔值，刷新不会复活已删除项。
- **Fish 客户端**：multipart 必须使用 `undici` 导出的 `FormData`（与全局 FormData 混用会退化为 `text/plain`，上游返回 415/502），因此 `next.config.mjs` 的 `serverExternalPackages` 必须保留 `undici`。
- **状态刷新**：模块级 `Set` 做 single-flight；单个声音 5 秒超时、整次刷新 8 秒预算，剩余不足 250ms 停止并追加 `warning`；单个失败只降级为提示，最后重读数据库再返回。
- **上传限制**：`Content-Length` 预检后仍按实际累计字节限制请求体（51 MiB），超限立即取消流；时长由 WAV 的 data/byteRate 或 MP3 的 Xing/VBRI/逐帧累计解析。
- **本机防护**：`assertLocalHost` 校验 Host 属于 `127.0.0.1`/`localhost`/`::1`；`assertLocalWrite` 额外要求 Origin 与 scheme+Host 同源（无 Origin 的 curl 允许）；`next.config.mjs` 附加 CSP、X-Frame-Options、nosniff、Referrer-Policy，生产环境不允许 `unsafe-eval`。
- **前端**：列表请求 30 秒超时，克隆/合成/删除 200 秒超时；`pagehide` 中止在途请求，从 bfcache 恢复时清除忙状态、提示结果不确定并重新加载列表。

## 目录

```text
src/app/                 App Router 页面、layout、全局样式与 API route handlers
src/app/api/voices/      GET/POST 声音；[id] DELETE
src/app/api/tts/         POST 合成
src/components/          voice-studio.tsx 状态容器 + clone/library/tts 面板（各配 *.module.css）
src/components/ui/       仅 button 与 alert-dialog
src/lib/                 config、fish、db、audio-duration、body-limit、voice-name、errors、request-guard、types
scripts/voices-e2e.mjs   Edge + 本地模拟上游的端到端验收
data/                    voices.db（含 -wal/-shm，不提交）
docs/fish-audio/         Fish Audio 官方文档摘录，改上游请求前先查
DESIGN.md                配色、布局、交互与验收口径
TODO.md                  任务清单与最近验证记录
AGENTS.md / CLAUDE.md    仓库协作说明
SECURITY.md              漏洞报告与安全策略
LICENSE                  MIT 许可证
```

## 测试与验收

- `npm test` 覆盖数据层 CRUD、名称规范化与查重、MP3/WAV 时长解析、Fish multipart 编码与错误映射、各接口状态码与字节上限、single-flight 刷新、Origin/Host 校验以及主要 UI 交互。
- `npm run typecheck` 与 `npm run build` 是提交前的最低验证；行为变更需同步更新测试。
- `node scripts/voices-e2e.mjs` 用本机 Edge 走完创建、训练、搜索筛选、合成、播放/下载、删除，并检查桌面与 390px 布局。
- 最近的验证结果与历史记录见 `TODO.md` 文首。

## 项目边界

不做登录与多用户、生成历史、批量任务、音频归档、跨设备访问，也不在克隆或合成失败后自动重试。声音库只记录模型 ID、名称、状态与创建时间，参考音频不落盘归档。

## 隐私与数据

- `FISH_API_KEY` 只从服务端 `.env` 读取，不会下发到浏览器；`.env`、`data/`、音频文件与构建产物均在 `.gitignore` 中。
- 本机 SQLite 只保存模型 ID、名称、状态与创建时间，不保存参考音频；上传的音频仅在创建声音时转发给 Fish Audio，请同时阅读其隐私政策与服务条款。
- 提交 issue 或 PR 时，请勿附带真实的 `.env`、数据库文件、生成的音频或他人声音样本。

## 贡献

欢迎通过 Issue 反馈问题，或先开 Issue 讨论方案后再提交 PR。

- 提交前运行 `npm run typecheck` 与 `npm test`；涉及 UI 或完整流程时再跑 `node scripts/voices-e2e.mjs`。
- 行为变更需同步更新测试与 `AGENTS.md` / `CLAUDE.md`，UI 变更同步 `DESIGN.md`，完成项写入 `TODO.md`。
- 保持项目定位：单机、单实例、无登录、无任务队列；不要为测试引入真实 Fish Audio 调用或真实密钥。
- 默认使用 TypeScript strict 与现有组件、样式约定，不引入新的 UI 依赖库。

## 安全

详细流程见 [SECURITY.md](SECURITY.md)。

- 发现安全漏洞或密钥泄露，请通过仓库 **Security → Report a vulnerability** 私密反馈，不要公开创建 Issue；若该入口未启用，先开一个不含任何细节的 Issue 请求私下联系。
- `FISH_API_KEY` 一旦泄露，请立即到 Fish Audio 控制台轮换；仅在本地删除文件不足以消除泄露，还需清理提交历史。
- 本应用只监听本机，默认不对外网开放；若自行暴露到网络，需要额外的鉴权与 TLS，不在本项目支持范围内。

## 免责声明

- 本项目与 Fish Audio 无隶属或背书关系，仅调用其公开 HTTP API。使用前需自行注册账号、配置 API Key，并遵守其服务条款、计费规则与速率限制。
- 声音克隆涉及生物特征信息：请确保你对参考音频拥有合法使用权，或已取得声音本人的明确授权；不得用于冒充他人、欺诈、虚假信息、骚扰或其他违法用途。
- 合成音频请按所在地区法律与平台规则标注合成属性；因使用本项目产生的费用、内容与法律风险由使用者自行承担。
- 软件按“现状”提供，不附带任何明示或暗示担保。

## 致谢

感谢 [Fish Audio](https://fish.audio) 提供声音克隆与语音合成 API，以及 [Next.js](https://nextjs.org)、[React](https://react.dev)、[Tailwind CSS](https://tailwindcss.com)、[shadcn/ui](https://ui.shadcn.com)、[Radix UI](https://www.radix-ui.com)、[undici](https://undici.nodejs.org)、[Lucide](https://lucide.dev)、[Vitest](https://vitest.dev) 与 [Testing Library](https://testing-library.com) 等开源项目。

## 许可证

本项目基于 [MIT License](LICENSE) 开源，Copyright (c) 2026 sheldonxiun。
