# 开发与测试

## 环境与命令

需要 Node.js 24+，在仓库根目录 `npm install`；已有锁文件的干净环境可用 `npm ci`。仅维护根锁文件，不在子目录独立安装。Windows PowerShell 若拦截 npm.ps1，使用 `npm.cmd`。

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 本机开发，127.0.0.1:3000 |
| `npm run build` / `npm run start` | 本机生产构建 / 启动 |
| `npm run typecheck` | 应用、共享包与单测类型检查 |
| `npm test` / `npm run test:watch` | 全部单测 / 监听 |
| `npx vitest run apps/local/src/server/fish.test.ts` | 指定单测 |
| `npm run cloud:typecheck` / `npm run cloud:build` | 云端类型检查 / 静态构建 |
| `npm run cloud:db:migrate` / `npm run cloud:preview` | 本地 D1 迁移 / 回环预览 |

云端远程操作步骤见 [部署指南](cloudflare-deployment.md)。`cloud:deploy` 包含构建，不包含远程迁移。

## 目录与编码

应用位于 `apps/local`、`apps/cloudflare`，公共规则在 `packages/shared`，共享界面在 `packages/studio`；见 [架构](architecture.md)。单测与源码就近放置，公共测试音频生成工具在 `tests/fixtures`。验收脚本保留在 `scripts/`。

遵循 TypeScript strict、既有两空格缩进与 kebab-case 文件名，组件导出使用 PascalCase；样式使用 CSS Modules。主题在 `packages/studio/src/globals.css`，Tailwind 显式扫描共享组件与两套页面。shadcn 配置位于 `packages/studio/components.json`。当前没有 ESLint/Prettier，不额外引入工具。

## 配置与数据

复制根 `.env.example` 为 `.env`，填写 FISH_API_KEY。本机入口由 `scripts/local.mjs` 加载根环境，并由 `apps/local/src/instrumentation.ts` 在 Node.js 请求运行时再次加载，避免 Next.js server runtime 遗漏根密钥；环境变量仍优先于文件配置。FISH_MODEL 默认 s2.1-pro-free，FISH_PROXY 为显式可选代理，FISH_API_BASE_URL 默认官方地址。模型白名单见共享包 `fish-models.ts`。

DATA_DIR 默认根目录 data，相对路径同样从仓库根解析。不要绕开根启动命令改变数据库位置。云端开发变量保留在 `deploy/.dev.vars`，示例为同目录 `.dev.vars.example`；线上密钥使用 Secret，禁止 FISH_PROXY。

`data/`、`res/`、`.env`、`deploy/.dev.vars`、Wrangler 状态、temp、日志与构建产物均不提交。个人音频、数据库和本地备份不作为清理对象。设计截图位于 `docs/assets/screenshots`，测试截图写入 `temp/`。

VS Code 本机 `files.exclude` 可隐藏依赖、缓存、temp、本机数据和编辑器目录，不影响磁盘内容或程序运行。迁移前构建归档 `temp/root-cleanup/`、`temp/pre-workspace-dist/` 已清除；当前 Next 产物在 `apps/local/.next`，云端产物在根 `dist/`。根 package、TypeScript、Vitest 配置与项目说明保留为标准工程入口。工程检查拒绝旧根源码、配置、截图、迁移目录和上述旧构建归档回流。

## 验证

统一入口：`npm run verify` 执行工程边界、直接依赖声明、锁文件、脚本语法、文档链接、两套类型检查与单测；`npm run verify:functional` 依次构建两端、执行两套模拟浏览器验收、资源检查与 Worker 包隔离。CI 使用 Windows + Node 24，并依赖预装 Edge；本地需安装 Edge。完整结果与覆盖见 [测试矩阵](testing.md)。

根 `.editorconfig` 与 `.gitattributes` 约定 UTF-8、LF、两空格及末尾换行；工程检查拒绝源码 BOM、CRLF 和缺失末尾换行。当前项目没有 ESLint/Prettier，类型、依赖边界和实际行为通过各自门禁检查。

Vitest + Testing Library，命名 `*.test.ts(x)`；组件测试标注 jsdom 环境。使用 Vitest 全局 API，不显式导入 describe/it/expect。保持原有行为覆盖，新行为补相应测试，不设人为覆盖率百分比。

```powershell
npm run typecheck
npm run cloud:typecheck
npm test
npm run build
npm run cloud:build
node scripts/voices-e2e.mjs
node scripts/voices-e2e.mjs --cloud
node scripts/cloud-resource-check.mjs
npx wrangler deploy --dry-run --outdir .wrangler/dry-run --config deploy/wrangler.jsonc
node scripts/verify-cloud-build.mjs
```

两套 E2E 默认使用模拟上游、临时数据库和合成音频，覆盖克隆、训练、合成播放下载、删除与移动布局。资源检查覆盖大小边界、并发上传与流式音频，仅代表本地 workerd 表现。E2E 只有显式传入真实音频路径时才会实际上传；常规验证禁止这样运行。

## 协作与文档

开工前写入根 TODO，实际验证后勾选；历史记录在 `docs/history`。提交可使用 `feat(scope):`、`fix(scope):`、`docs(scope):`、`refactor(scope):` 等，说明具体目的。PR 描述问题、变更与验证；UI 变化附桌面/移动截图，不提交密钥、用户文本或个人素材。

同步 [AGENTS](../AGENTS.md)、[CLAUDE](../CLAUDE.md) 的受影响入口；UI、部署分别更新对应专题文档。结构决策记录于 `.agents/notes`，仅建立实际使用的分类目录。

README 只保留新人安装、配置、启动、使用和排障步骤；开发、架构和验证细节放在对应专题文档。已有决策仅变更路径或事实时原地更新；决定与理由改变时另写笔记并互链。纯文字精简、格式调整不单独创建决策笔记。

现有决策：[工作区与数据兼容](../.agents/notes/implemented/architecture/2026-12-13-workspace-layout.md)、[工程门禁与功能验收](../.agents/notes/implemented/process/2026-12-13-engineering-verification.md)。笔记应说明问题、决定、真实备选、收益与代价，以及已执行验证和剩余缺口；不把历史测试数量当作当前结果。
