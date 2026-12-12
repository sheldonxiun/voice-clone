# 声音克隆与文本转语音

上传参考音频创建声音模型，再输入文字生成 MP3，可在线播放和下载。克隆与合成由 Fish Audio 提供，需要自己的 API 密钥及可用额度。

## 本机运行

### 1. 准备

- 安装 Node.js 24 或更高版本（包含 npm）。
- 下载本仓库并解压，或通过 Git 克隆到本机。
- 在 Fish Audio 控制台申请 API 密钥，创建声音需要 `models:write` 权限。

### 2. 安装与配置

在项目文件夹中打开终端，执行：

```powershell
npm install
Copy-Item .env.example .env
```

macOS / Linux 将第二行换为 `cp .env.example .env`。已有 `.env` 时跳过复制，避免覆盖配置。

用文本编辑器打开根目录 `.env`，填写密钥并保存：

```dotenv
FISH_API_KEY=你的密钥
```

其他配置先保留默认值。需要代理时填写 `FISH_PROXY=http://127.0.0.1:你的代理端口`。

### 3. 启动

```powershell
npm run dev
```

打开 <http://127.0.0.1:3000>，使用期间保持终端运行，按 `Ctrl+C` 停止。修改 `.env` 后需要重新启动。

### 4. 使用

1. 在「克隆声音」中选择一个 **30–90 秒的 MP3 或 WAV**，本机文件上限为 50 MiB。建议使用清晰、单人、无背景音乐的录音。
2. 填写声音名称，点击「提交并在 Fish Audio 创建」，等待声音库中的模型变为「已就绪」。
3. 点击模型上的「用于文本转语音」，输入文字（最多 5,000 字符），点击「生成语音」。
4. 播放试听，或点击「下载 MP3」保存。

删除模型会同时删除 Fish Audio 上的声音，无法恢复。创建超时或提示结果不确定时，先到 Fish Audio 核对，避免重复创建。请使用本人或已获授权的声音素材。

## 常见问题

| 问题 | 处理方式 |
| --- | --- |
| PowerShell 提示无法运行 `npm.ps1` | 将命令中的 `npm` 换为 `npm.cmd` |
| 提示未配置密钥 | 检查根目录 `.env` 中的 `FISH_API_KEY`，保存后重启 |
| 创建声音返回 403 | 检查 Fish 密钥的 `models:write` 权限与工作区权限 |
| 无法连接 Fish Audio | 检查网络；需要代理时在 `.env` 配置 `FISH_PROXY` |
| 模型还不能合成 | 等待「已就绪」，也可点击「刷新声音」 |

本机声音列表保存在 `data/voices.db`，声音模型保存在 Fish Audio。不要删除数据目录或分享 `.env`。

## 云端部署

需要部署到 Cloudflare 时，按 [部署指南](docs/cloudflare-deployment.md) 操作，本机与云端声音列表不自动同步。

仓库部署配置中的资源 ID 和站点地址必须替换为自己的。默认公开模式允许所有访问者创建、合成和删除共享模型，并消耗你的 Fish 额度；需要限制人员时按指南配置 Access。

## 开发与维护

所有命令在项目根目录执行：

| 命令 | 用途 |
| --- | --- |
| `npm run build`，完成后 `npm run start` | 生产构建与启动 |
| `npm run verify` | 工程检查、类型检查与单元测试 |
| `npm run verify:functional` | 完整模拟功能验收，需要 Edge 浏览器 |

开发配置与目录见 [开发指南](docs/development.md)，功能覆盖见 [测试矩阵](docs/testing.md)，其他说明见 [文档导航](docs/README.md)。

## 许可证

[MIT](LICENSE) · [安全策略](SECURITY.md)
