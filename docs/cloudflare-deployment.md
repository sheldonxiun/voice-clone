# Cloudflare Workers 部署与维护

本机版本继续使用 Next.js + SQLite；云端使用 vinext 静态导出的同一工作台、原生 Workers API 和 D1。云端从空库开始，不迁移本机记录，不保存音频历史，不使用 R2。

## 当前部署状态（2026-12-07）

按当日部署记录，正式版本为 `6848eb13-0b1d-4bd5-b2c9-f95c9fcb01ae`，启用 `ACCESS_MODE=public`，不需要团队域名或 Audience；Fish 密钥存加密 Secret。首页、静态资源和声音列表返回 200，跨站写请求 403，同源非法输入 422；临时诊断入口已移除（404）。用户更新 Fish 权限后，模型列表 200、创建空表单 422，原模型写入权限 403 已解除。

最近本机复验：17 个测试文件、295 项测试与两套类型检查通过；发布包、双环境构建及模拟上游 E2E 的既有结果见 TODO.md。上述权限探测未上传音频或创建模型，不能代替真实克隆/合成与边缘 CPU/内存验收；密钥轮换是否完成未核验。下方 Access 部署记录仅供追溯，不代表当前配置。本次文档同步未重新部署或探测线上服务。

## 访问模式

### Fish 密钥权限

创建克隆声音需要 Fish API 密钥具有 `models:write` 权限。仅能读取模型或调用 TTS 的密钥不一定能创建声音；2026-12-07 线上探测确认过列表 200、创建接口 403 并缺少此 scope。到 Fish API Keys 页面开启模型写入权限，或创建带该权限的新密钥，再更新 Worker 的 `FISH_API_KEY` Secret 并部署。模型权限由 Fish 管理，关闭 Cloudflare Access 不会赋予该权限。不要通过重复上传音频验证权限。

用户更新后已验证：模型列表 200，创建空表单返回预期的参数错误 422，不再返回权限 403。正式版本 `6848eb13-0b1d-4bd5-b2c9-f95c9fcb01ae` 已恢复，临时诊断入口已移除；未提交音频、未验证真实克隆/合成。

### 公开模式与 Access 模式

- `deploy/wrangler.jsonc` 的 `ACCESS_MODE: "public"` 为显式公开模式：首页、资源和 API 不要求登录，任何知道网址的人都能操作共享声音库、消耗 Fish 额度或删除上游模型。固定 HTTPS APP_ORIGIN、写请求同源检查、音频限制和安全响应头仍保留；来源校验不是身份认证。
- 恢复保护时将模式设为 `"access"`，按下文配置 Access 团队域名和 Audience 并重新部署。未设置或其他模式值均执行 Access 验证，缺少配置拒绝访问。
- Fish API 密钥始终使用 Worker 的 `FISH_API_KEY` Secret。公开模式不向浏览器提供密钥，不需要把本机 `.env` 上传。
- 若曾在 Cloudflare 控制台开启站点 Access，程序的公开模式不会关闭平台登录页；需在 Worker 的 Access 页面自行关闭该保护。

### 切换公开模式前的部署记录

- 地址：`https://voice-clone-studio.sheldon-voiceclone.workers.dev`。
- 已发布版本：`af9f7e79-36ff-49f2-accc-14b62d35749c`；已配置固定 APP_ORIGIN，预览 URL 关闭。
- D1 已完成迁移，无待执行迁移；声音与创建占位均为 0，未导入本机数据。
- 282 项测试、两套类型检查与生产构建、云端模拟 Fish E2E 和本地资源边界检查通过；50,000,000 字节上传成功，超限返回 413，并发受限返回 429，TTS 流与删除通过。
- Access 团队域名、Audience 及 Fish Secret 尚未配置，站点暂不可用。线上首页、静态资源、API 和伪造 JWT 请求返回 503，跨站写请求返回 403；响应含 no-store 与 DENY。
- 后续从下方首次部署步骤 6 继续：配置全站 Access 与允许人员，填入团队域名和 Audience 后重新部署，最后设置 Fish Secret。当前 Wrangler OAuth 不含 Access 管理权限。
- 尚未验收授权成员登录、真实 Fish 功能和边缘 CPU/内存；本地资源测试不能替代免费版线上验收。未开通付费。

## 本地验证

```powershell
npm install
npm test
npm run typecheck
npm run cloud:typecheck
npm run build
npm run cloud:build
node scripts/voices-e2e.mjs
node scripts/voices-e2e.mjs --cloud
node scripts/cloud-resource-check.mjs
```

两个 e2e 默认只使用模拟 Fish、生成的测试音频和临时数据库。`--cloud` 禁止传入真实音频路径。截图写入忽略的 `temp/`，不会访问真实 Fish。

云端开发预览：将 `deploy/.dev.vars.example` 复制为 `deploy/.dev.vars`，按需启动本地模拟上游，然后运行 `npm run cloud:db:migrate`、`npm run cloud:preview`。`DEV_LOCAL=true` 仅对 HTTP 回环地址有效；生产 HTTPS 即使误设该变量，也不能绕过 Access 验证。不要将测试配置部署到生产。

## 资源与首次部署

1. 使用 `npx wrangler login` 完成官方浏览器授权，确认账户使用 Workers Free；不要开通付费服务。
2. 执行 `npx wrangler d1 create voice-clone-studio`，将返回的数据库 ID 写入 `deploy/wrangler.jsonc` 的 `database_id`。多个账户时明确选择目标账户。
3. 执行 `npm run cloud:db:migrate:remote`，创建云端空数据库。不要导入本机 SQLite。
4. 构建并检查发布包：

   ```powershell
   npm run cloud:build
   npx wrangler deploy --config deploy/wrangler.jsonc --dry-run --outdir .wrangler/dry-run
   node scripts/verify-cloud-build.mjs
   ```

5. 首次部署前替换仓库已有的 Worker `name`、D1 `database_id` 和 `APP_ORIGIN`，避免误用现有部署。仓库当前是 `ACCESS_MODE=public`，并非空配置；如需先拒绝访问，将模式改为 `access`，在配置完整前会拒绝请求。执行 `npx wrangler deploy --config deploy/wrangler.jsonc` 创建自己的 Worker。
6. 选择访问模式：公开模式保留 `public`，不需要 Access 团队域名或 Audience；所有访问者均能操作共享库和 Fish 额度。需要限制人员时设为 `access`，在 Cloudflare 控制台的 Worker **Access** 中保护 **All traffic**，允许指定邮箱。预览 URL 默认关闭。
7. 将下列非敏感变量填入 `deploy/wrangler.jsonc`；公开模式只需固定来源，后两项仅 Access 模式需要：

   | 变量 | 内容 |
   | --- | --- |
   | `APP_ORIGIN` | 实际 `https://voice-clone-studio.<subdomain>.workers.dev`，无路径 |
   | `ACCESS_TEAM_DOMAIN` | `<team>.cloudflareaccess.com`，不含协议或路径 |
   | `ACCESS_AUD` | 该 Access 应用的 Audience 标识 |

8. 再次部署并验收所选模式。Access 模式验证 JWT 的签名、issuer、audience 和过期时间，需确认匿名访问被拦截、授权成员可访问；公开模式确认首页、静态资源与列表可访问。两种模式都应拒绝跨站写请求。
9. 最后通过 Cloudflare 控制台 Secret，或 `npx wrangler secret put FISH_API_KEY --config deploy/wrangler.jsonc` 的交互输入配置 Fish 密钥。密钥不写入配置文件、命令参数或聊天。
10. 验证新建声音、训练状态、合成及删除。真实 Fish 克隆/合成可能消耗额度；自动验收只使用模拟服务，真实操作由用户主动发起。

## 云端行为

- 单个音频最大 50,000,000 字节（50 MB），完整表单最大 51,000,000 字节；本机仍为 50 MiB / 51 MiB。两端均限 MP3/WAV、30–90 秒。
- 静态首页不包含声音记录或密钥；挂载后通过 API 加载共享声音库，访问权限由部署模式决定。关闭观察日志，避免记录用户输入；不要为排错输出请求体或上游响应体。
- 音频按实际字节计数，表单仍会暂存 File；分块读取时长避免额外整份音频拷贝。TTS 校验音频 MIME 和前缀后流式返回。
- 每个 Worker isolate 一次仅接收一个音频上传，忙时返回 429 并提示手动重试；不排队、不自动重试。该限制用于保护内存，跨实例业务正确性仍由 D1 占位保证。
- 模型及训练素材提交给 Fish；D1 仅存声音元数据和并发控制。获准人员共享同一库及 Fish 额度，删除影响所有成员。
- 本机与云端不自动同步。使用同一个 Fish 账户时，任何一端删除上游模型会影响另一端对该模型的使用。
- 状态刷新使用 D1 30 秒租约与持久游标，维持 8 秒业务预算。异常终止后租约会过期，极端情况可能重复只读查询；状态写回始终仅更新已存在记录。
- 未配置有效固定来源时拒绝访问；Access 模式还要求完整的团队域名/Audience。静态资源和 API 均先经过 Worker 的来源与访问模式检查，API 和失败响应带 no-store。API Key 缺失时创建返回 503。

## 创建结果不确定时

`create_claims` 保存规范化名称键、owner、阶段和时间。上游请求开始后不确定失败、进程中止或保存失败都可能已创建模型；占位不会自动超时释放，禁止自动再次克隆。

先在 Fish 核对模型。若成功创建但 D1 未保存，用错误提示中的声音 ID 与名称人工核对后恢复记录；不得上传原音频重试。若确认没有创建，才可通过 D1 控制台删除对应名称键和 owner 的占位。不要清空整张占位表；`reserved` 也应先核对是否仍有请求执行。

维护时仅查询元数据：

```sql
SELECT name_key, owner, phase, created_at FROM create_claims ORDER BY created_at;
```

确定某一占位可解除后，在控制台执行带准确 `name_key` 和 `owner` 的参数匹配删除。该操作不能删除 Fish 中的声音，也不能使正在执行的创建安全地重试。

## 免费版验收与回滚

免费版关键门槛包括每请求 CPU、isolate 内存、请求数与 D1 额度。平台限制可能变化，部署前查官方最新值。50 MB 小于平台请求体上限，但不代表 CPU/内存已通过。

本地 workerd 的最大上传、并发上传及边界测试不能证明真实边缘每请求 CPU 达标；上线后用受保护请求及控制台指标核验。若出现资源超限，保留错误证据并暂停大上传方案，不自动付费、不取消服务端校验。

回滚 Worker 到已验证版本时保留 D1 和 Fish 模型；本次首次建表无需破坏性迁移。不要用删除数据库或删除上游模型的方式回滚。未完成保护配置时可禁用 workers.dev 入口，或保留应用缺配置时的拒绝访问状态。

参考：[Workers 限制](https://developers.cloudflare.com/workers/platform/limits/)、[Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)、[D1](https://developers.cloudflare.com/d1/)、[Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)。
