# TODO

## 精简文本转语音设置区（2026-12-03）

- [x] 移除“文本转语音”中的“删除模型”按钮，删除统一从“我的模型”卡片进入。
- [x] 保留下拉选择；增加选中模型同步，避免列表加载后下拉显示为空。
- [x] 验证：npm test 11 个文件、119 项通过；npm run typecheck、npm run build 通过。

## 创建进度展示（2026-12-03）

- [x] 移除“创建新模型 / 我的模型”子标签，创建表单固定在上、我的模型列表固定在下。
- [x] 点击“创建模型”完成校验后滚动到下方“我的模型”中的“模型创建进度”。
- [x] 进度面板显示创建中、创建成功（训练中/完成）或创建失败；失败时保留名称/音频，提供“重试创建/返回修改”，成功状态不再显示额外按钮。
- [x] 验证：npm test 11 个文件、119 项通过；npm run typecheck、npm run build 通过。

## 真实删除与同名重建（2026-12-03）

- [x] DELETE 先删除 Fish Audio 上游模型，再删除本地记录；上游 404 视为已删除。
- [x] 上游删除失败时保留本地记录并返回错误，避免出现无法管理的孤儿模型。
- [x] 删除确认文案改为“同时删除本地与 Fish Audio，且不可恢复”。
- [x] 端到端验证：创建 201 → 删除 204 → 上游查询 404；同名再次创建 201 → 再次删除 204 → 上游 404。
- [x] 验证：npm test 11 个文件、119 项通过；npm run typecheck、npm run build 通过。

## 删除交互（2026-12-03）

- [x] 删除与确认按钮显式使用 type="button"，避免表单提交式跳转。
- [x] 删除后保持当前工作区/视图，并恢复弹窗打开前的滚动位置。
- [x] 验证：npm test 11 个文件、119 项通过；npm run typecheck、npm run build 通过。

## 修复模型创建失败（2026-12-03）

- [x] 定位根因：undici fetch 与全局 FormData 混用，请求体被序列化为 text/plain，Fish 返回 415，应用映射为 502“结果不确定”。
- [x] FishClient 改用 undici 导出的 FormData。
- [x] 增加本地 HTTP 服务回归测试，断言请求为 multipart/form-data。
- [x] 端到端验证：应用创建返回 201、GET 列表包含新模型；测试模型已从本地与 Fish Audio 删除。
- [x] 验证：npm test 11 个文件、119 项通过；npm run typecheck、npm run build 通过。

## 模型创建成功与我的模型（2026-12-03）

- [x] 增加“声音克隆 / 文本转语音”顶部工作区，创建表单与我的模型列表同页展示。
- [x] 创建成功后显示“模型创建进度”绿色成功提示，以及“创建新模型”“查看所有模型”操作。
- [x] 模型卡片展示名称、状态、创建时间，可“使用此模型”、删除，并支持分页。
- [x] API Voice 增加可选 `createdAt`，数据库读取 `created_at`，创建成功后立即返回。
- [x] 补充组件与数据层测试，保持轮询、删除确认、TTS 与 Blob 生命周期。
- [x] 更新 README、AGENTS、CLAUDE。
- [x] 验证：`npm test` 11 个文件、119 项通过；`npm run typecheck`、`npm run build` 通过；Headless Edge 核对工作台与模型列表。

## 模型名称规则与查重（2026-12-03）

- [x] 新增 `src/lib/voice-name.ts`：去除首尾/连续空白，NFKC + 小写生成查重键，1–100 字符，拒绝控制字符。
- [x] 前端输入时即时提示“已存在同名模型，请修改模型名称。”并阻止提交。
- [x] 后端创建前查询数据库，同名返回 409 且不调用 Fish Audio。
- [x] 补充名称规则、路由 409、组件提示测试。
- [x] 更新 README、AGENTS、CLAUDE。
- [x] 验证：`npm test` 11 个文件、119 项通过；`npm run typecheck` 通过。

## 界面改为步骤式（2026-12-03）

- [x] 按截图改为“上传音频文件 / 模型信息 / 选择声音并生成”三步布局。
- [x] 上传区改为虚线点击区域；已有文件时显示绿色文件行（文件名、大小、时长）与移除按钮。
- [x] 保持原有轮询、删除确认、TTS、Blob 生命周期与本机校验逻辑。
- [x] 更新组件测试、README、AGENTS、CLAUDE。
- [x] 验证：`npm test` 11 个文件、119 项通过；`npm run typecheck`、`npm run build` 通过；Headless Edge 截图核对样式。

## 参考音频限制（2026-12-03）

- [x] 前端每次仅允许选择 1 个音频文件，后端校验 FormData 中只有一个 `audio`。
- [x] 仅支持 MP3/WAV；前端 `accept` 与后端扩展名、实际格式同时校验。
- [x] 时长限制 30–90 秒；新增 `src/lib/audio-duration.ts`，WAV 按 data/byteRate，MP3 按 Xing/VBRI 或逐帧累计。
- [x] 补充音频时长解析、上传路由与格式/时长/多文件测试。
- [x] 更新 README、AGENTS、CLAUDE。
- [x] 验证：`npm test` 11 个文件、119 项通过；`npm run typecheck`、`npm run build` 通过。
- [x] 本地生产服务实测：29/91 秒、M4A、伪装 MP3、多文件均返回 422，未调用 Fish Audio。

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

- [x] `npm test`：11 个测试文件、119 项通过。
- [x] `npm run typecheck` 通过。
- [x] `npm run build` 通过（App Router 页面与 3 个 API 路由）。
- [x] `npm run dev` 在 `127.0.0.1:3000` 启动；页面加载、CSP、GET 声音列表正常。
- [x] 真实 Fish TTS：200、`audio/mpeg`、约 3.3 秒。
- [x] Edge + Next 页面：水合、播放、下载 42 KB MP3 通过。
- [x] 真实 Fish 克隆验收：2026-12-05 05:04（上海），Edge 上传系统合成语音，页面创建接口返回 201。
- [x] Playwright 已覆盖创建和删除。模拟上游和真实 Fish 均通过，页面确认删除返回 204，重新加载后隔离数据库列表为空。

## 后续决策

- [x] 本轮真实克隆首次提交成功，历史 502 未复现，维持现有重试行为。
- [x] 修复并发同名克隆、状态刷新饥饿、时长边界与工作台测试。 本轮验证：123 项测试、类型检查和生产构建均通过。 前端及路由测试使用模拟 Fish Audio 接口。

## 工作室主题改版

- [x] 核对交互与测试基线
- [x] 暖白与深色主题、页头与导航
- [x] 克隆表单、创建进度、模型列表和删除弹窗
- [x] 合成表单、播放器与下载
- [x] 类型检查、单元测试和生产构建
- [ ] 用户启动后检查手机、平板和桌面布局
