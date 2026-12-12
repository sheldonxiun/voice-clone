# Cloudflare 部署指南

云端使用 Workers + D1，共享声音库和 Fish 额度，与本机数据不自动同步。需要 Node.js 24+、Cloudflare 账户和 Fish API 密钥（创建声音需 `models:write` 权限）。

## 首次部署

所有命令在项目根目录执行。

**1. 安装依赖并登录 Cloudflare**

```powershell
npm install
npx wrangler login
```

**2. 创建数据库**

```powershell
npx wrangler d1 create voice-clone-studio
```

**3. 修改 `deploy/wrangler.jsonc`**

仓库中已填写现有部署的信息，自行部署时替换以下配置：

| 配置 | 填写内容 |
| --- | --- |
| `name` | 自己的 Worker 名称 |
| `d1_databases[0].database_id` | 上一步返回的数据库 ID |
| `vars.APP_ORIGIN` | 自己的完整站点地址，如 `https://<Worker名称>.<账户子域名>.workers.dev`，不带路径 |
| `vars.ACCESS_MODE` | `public`：无需登录；需要登录保护见下文 |

保留数据库名称 `voice-clone-studio`，以匹配项目的迁移命令。公开模式下，任何访问者都能创建、合成和删除共享声音，使用你的 Fish 额度。

**4. 初始化数据库并部署**

```powershell
npm run cloud:db:migrate:remote
npm run cloud:deploy
```

若部署输出的网址与 `APP_ORIGIN` 不一致，修正配置后再次部署。

**5. 设置 Fish 密钥**

```powershell
npx wrangler secret put FISH_API_KEY --config deploy/wrangler.jsonc
```

按提示输入密钥，不要写入配置文件或上传 `.env`。打开站点，检查声音列表，再按需测试创建、合成和删除；真实操作会使用 Fish 额度。

## 后续更新

```powershell
npm run cloud:typecheck
npm test
npm run cloud:deploy
```

如果 `deploy/migrations/` 有新迁移，部署前先运行 `npm run cloud:db:migrate:remote`。更新密钥只需重新运行上面的 `secret put` 命令。

## 可选：限制指定人员访问

在 Cloudflare 控制台为 Worker 配置 Access，保护全部流量并设置允许人员。然后在 `deploy/wrangler.jsonc` 的 `vars` 中填写：

- `ACCESS_MODE`：改为 `access`。
- `ACCESS_TEAM_DOMAIN`：团队域名，如 `my-team.cloudflareaccess.com`，不带协议或路径。
- `ACCESS_AUD`：Access 应用的 Audience。

运行 `npm run cloud:deploy`，确认匿名访问被拦截、允许人员可以登录。切回公开模式时，也需关闭控制台中对应的 Access 保护。

## 常见问题与维护

- **站点 403 / 503**：检查 `APP_ORIGIN` 是否匹配实际网址；Access 模式还需正确配置团队域名和 Audience。创建时提示缺密钥则重新设置 Secret。
- **Fish 创建返回 403**：检查密钥是否有 `models:write` 权限，以及工作区是否允许创建声音。
- **创建超时或结果不确定**：先到 Fish 核对模型，避免重复上传。若名称一直被占用，确认没有进行中的请求或已创建模型后，仅清理 D1 `create_claims` 中匹配名称和 owner 的占位，不要清空整表。
- **上传与额度**：限单个 MP3/WAV、30–90 秒、50 MB；完整表单限 51 MB。免费版 CPU/内存仍需上线实测，项目不会自动开通付费。
- **回滚**：在 Cloudflare 回滚 Worker 版本，保留 D1 数据库和 Fish 模型。

模拟上游验收见 [测试矩阵](testing.md)，待验收事项见 [TODO](../TODO.md)，历史部署和验证见 [历史记录](history/completed-tasks.md)。平台设置参考 [Access 文档](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) 与 [Workers 限制](https://developers.cloudflare.com/workers/platform/limits/)。
