# 文档导航

| 文档 | 内容 |
| --- | --- |
| [项目首页](../README.md) | 简介、快速开始与常用命令 |
| [开发指南](development.md) | 工作区、配置、测试和贡献约定 |
| [测试矩阵](testing.md) | 功能覆盖、验证命令、实际结果与线上边界 |
| [架构说明](architecture.md) | 模块边界、API、持久化与生命周期 |
| [设计说明](design.md) | 配色、布局、播放器和交互验收 |
| [Cloudflare 部署](cloudflare-deployment.md) | 首次部署、更新、访问模式与维护 |
| [Fish 文档](fish-audio/README.md) | 官方文档摘录；调整上游请求前阅读 |
| [安全策略](../SECURITY.md) | 漏洞报告与安全边界 |
| [当前任务](../TODO.md) | 待办与最近验证 |
| [历史任务](history/completed-tasks.md) | 原始验证与已完成任务记录 |
| [历史云端方案](history/cloudflare-deployment-plan.md) | 实施前方案，不能作为当前操作指南 |

`assets/screenshots/` 保留原有设计截图；模拟 E2E 的新截图写入被忽略的 `temp/`。当前行为以代码和专题文档为准，历史记录保留当时事实。

## 决策记录

- [工作区与数据兼容](../.agents/notes/implemented/architecture/2026-12-13-workspace-layout.md)：为什么拆分应用、共享包，以及必须保留的数据和配置路径。
- [工程门禁与功能验收](../.agents/notes/implemented/process/2026-12-13-engineering-verification.md)：为什么使用现有工具建立检查入口，以及模拟测试的边界。

README 面向首次使用；专题文档说明当前操作和实现；决策笔记记录原因、备选与代价；历史文档保留当时记录。
