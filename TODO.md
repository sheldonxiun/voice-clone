# TODO

## Next.js 迁移（2026-12-02）

- [x] 搭建 Next.js 16 + React 19 + TypeScript + Tailwind v4 + shadcn/ui 基础工程。
- [x] 使用 `node:sqlite` 实现声音数据层（WAL、update-only、单例、测试）。
- [x] 实现 Fish Audio 配置与客户端（代理、超时、错误映射、不重试）。
- [x] 实现 `/api/voices` GET/POST、`/api/voices/[id]` DELETE、`/api/tts`。
- [x] 实现 shadcn/ui 页面、轮询、删除确认、播放/下载与 Blob 生命周期。
- [x] 实现 Origin/Host 校验和 CSP 等安全头。
- [x] 更新 README、AGENTS、CLAUDE、TODO 和 `.env.example`。
- [x] 清理旧技术栈文件、缓存和文档描述。
- [x] 增加列表请求 30 秒超时、audio 错误提示和 pagehide Blob 释放。
- [x] 按实际接收字节限制上传请求，不只信任 Content-Length。
- [x] 增加 8 秒刷新总预算，避免 pending 声音过多导致长时间请求。
- [x] 声明 Node >=24、移除未使用的 zod、生产 CSP 移除 unsafe-eval 和任意 ws。
- [x] 补充 body-limit、克隆/TTS/列表超时 UI 测试。

## 验证

> 未勾选项是真实上游验收和可选测试，不代表功能缺失；代码路径已有测试覆盖。

- [x] `npm test`：9 个测试文件、93 项通过。
- [x] `npm run typecheck` 通过。
- [x] `npm run build` 通过（App Router 页面与 3 个 API 路由）。
- [x] `npm run dev` 在 `127.0.0.1:3000` 启动；页面加载、CSP、GET 声音列表正常。
- [x] 真实 Fish TTS：200、`audio/mpeg`、约 3.3 秒。
- [x] Edge + Next 页面：水合、播放、下载 42 KB MP3 通过。
- [ ] 真实 Fish 克隆在 Next 版本轮上游返回瞬时 502（未产生重复声音、未自动重试）；克隆代码路径由 Fish/路由测试覆盖，待上游稳定后从页面重试一次。
- [ ] 可选：增加 Playwright 端到端测试和真实删除验收。

## 后续决策

- [ ] 如果 Fish 克隆 502 反复出现，记录上游状态码和请求时间，再决定是否增加手动重试按钮（不要自动重试）。