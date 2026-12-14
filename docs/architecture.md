# 架构与模块边界

本项目包含两个独立部署的应用和两个共享源码包，使用 npm workspaces、单一根锁文件。不引入账户、队列、生成历史或跨端数据库同步。

```text
apps/local ───────┬── packages/studio ── packages/shared
apps/cloudflare ─┘                            ▲
       └─────────────────────────────────────┘
```

## 应用与共享包

- `apps/local/src/app`：Next.js 页面及 API；`src/server`：SQLite、undici、环境配置与本机请求防护。首页按请求读取本机声音，单进程运行。
- `apps/cloudflare/src`：Worker 入口、D1、Access、原生 Fish 客户端；`web/app`：独立静态页面。浏览器挂载后加载声音，无服务端初始数据。
- `packages/shared/src`：Voice 类型、音频解析、名称规范化、上传策略、Fish 模型常量、请求体限制和错误；不引用应用、Node 专属模块或 UI。
- `packages/studio/src`：两端共用工作台、组件、播放器、CSS Modules 和主题；只依赖共享规则。TTS 和删除弹窗保留动态加载。

应用通过 `@voice-clone/shared/*`、`@voice-clone/studio/*` 导入共享源码；包内优先相对导入。禁止共享包引用应用、两应用相互引用。平台存储与网络实现分别保留，不合并 SQLite/D1 或两套 FormData。

## 路径与持久化

所有公开命令在仓库根运行。`scripts/local.mjs` 使用 Next 环境加载器读取根目录环境文件，再将默认、相对或绝对 DATA_DIR 转为绝对路径后启动应用；系统环境变量优先。默认数据库仍为根目录 `data/voices.db`。Next 产物位于 `apps/local/.next`。

Wrangler 配置和开发 Secret 仍位于 `deploy/`，本地 D1 显式沿用 `deploy/.wrangler/state`；迁移移至 `deploy/migrations`，内容、文件名与数据库标识不变。云端静态产物仍为根目录 `dist/client`，不改变线上资源与访问模式。

## API 与生命周期

### 接口

云端沿用相同路径与响应结构，单文件限制 50,000,000 字节、完整表单 51,000,000 字节；本机为 50/51 MiB。云端刷新和创建并发由 D1 协调，所有请求先检查固定来源并按部署模式决定是否验证 Access JWT。

| 方法 | 路径 | 要点 |
| --- | --- | --- |
| `POST` | `/api/voices` | multipart `name` + 单个 `audio`；MP3/WAV、30–90 秒、≤50 MiB；成功 201 返回含 `createdAt` 的 Voice，同名 409，校验失败 422，超限 413 |
| `GET` | `/api/voices` | 返回 `{voices, warning}`，顺带刷新 `created`/`training` 声音；no-store |
| `DELETE` | `/api/voices/[id]` | 先删上游再删本地；上游 404 视为已删除；成功 204，本地不存在 404 |
| `POST` | `/api/tts` | JSON `{voice_id, text}`；请求体上限 64 KiB、文本 5,000 字符；不存在 404、未就绪 409、参数非法 422；返回 `audio/mpeg` |

错误统一为 `{"detail":"中文提示"}`；不把请求体、密钥或上游响应体写进错误信息与日志。

### 本机实现要点

- **运行模型**：所有 route handler 与首页均为 `runtime = "nodejs"`、`dynamic = "force-dynamic"`；首页请求时读 SQLite 并作为 `initialVoices` 交给 VoiceStudio。
- **数据层**：`VoiceStore` 提供 `list/get/insert/update/delete`；`update` 只更新已存在记录并返回布尔值，刷新不会复活已删除项。
- **Fish 客户端**：multipart 必须使用 `undici` 导出的 `FormData`（与全局 FormData 混用会退化为 `text/plain`，上游返回 415/502），因此 `apps/local/next.config.mjs` 的 `serverExternalPackages` 必须保留 `undici`。
- **状态刷新**：模块级 `Set` 做 single-flight；单个声音 5 秒超时、整次刷新 8 秒预算，剩余不足 250ms 停止并追加 `warning`；单个失败只降级为提示，最后重读数据库再返回。
- **上传限制**：`Content-Length` 预检后仍按实际累计字节限制请求体（51 MiB），超限立即取消流；时长由 WAV 的 data/byteRate 或 MP3 的 Xing/VBRI/逐帧累计解析。
- **本机防护**：`assertLocalHost` 校验 Host 属于 `127.0.0.1`/`localhost`/`::1`；`assertLocalWrite` 额外要求 Origin 与 scheme+Host 同源（无 Origin 的 curl 允许）；`apps/local/next.config.mjs` 附加 CSP、X-Frame-Options、nosniff、Referrer-Policy，生产环境不允许 `unsafe-eval`。
- **前端**：列表请求 30 秒超时，克隆/合成/删除 200 秒超时；`pagehide` 中止在途请求，从 bfcache 恢复时清除忙状态、提示结果不确定并重新加载列表。列表用请求序号，克隆、合成、删除用当前 `AbortController` 判断响应是否仍有效。提交时立即锁定草稿，页面离开后尚未完成的音频解析不得触发上传。克隆结果待核对时，表单和提交处理函数都阻止再次创建。该保护仅存在于当前工作台，解除时不发请求，也不释放 D1 占位。


完整安全与行为约束见 [AGENTS](../AGENTS.md)，视觉与交互见 [设计说明](design.md)，本次结构选择见 [决策记录](../.agents/notes/implemented/architecture/2026-12-13-workspace-layout.md)。
