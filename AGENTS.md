# Repository Guidelines

本文件是仓库的权威说明；`CLAUDE.md` 保留同一主题的精简版本，修改命令或架构时请同步更新两处。

## 项目概览

本机个人使用的声音克隆与文本转语音工具：上传参考音频在 Fish Audio 创建私有声音，之后选择声音、输入文字生成 MP3。后端为 FastAPI，前端为原生 HTML/CSS/JS（无构建步骤、无 npm 依赖），用户数据只保存在本地 `data/voices.json`。不提供登录、多用户、任务队列、批处理或生成历史。根目录的 MP3 是原始素材，不会被程序读取或修改。

## 命令

所有命令在项目根目录的 PowerShell 中执行，使用项目虚拟环境（无需激活）：

```powershell
# 首次安装
python -m venv .venv
& './.venv/Scripts/python.exe' -m pip install -r requirements-dev.txt
Copy-Item .env.example .env   # 然后填写 FISH_API_KEY

# 启动（固定 127.0.0.1:8000、单 worker）
& './.venv/Scripts/python.exe' -m app

# 后端测试（全部 / 单文件 / 单个用例）
& './.venv/Scripts/python.exe' -m pytest
& './.venv/Scripts/python.exe' -m pytest tests/test_fish.py
& './.venv/Scripts/python.exe' -m pytest tests/test_api.py -k tts

# 前端逻辑测试（Node.js 20+，无需 npm install）
node --test tests/frontend-flow.cjs tests/frontend.test.cjs

# 可选真实浏览器冒烟测试（Node.js 22+、Edge、ffmpeg；产物写入 .cache/）
node tests/browser-smoke.cjs

# 检查与格式化
& './.venv/Scripts/python.exe' -m ruff check app tests
& './.venv/Scripts/python.exe' -m ruff format --check app tests
```

需要代理时，pip 与应用代理必须分别配置：pip 加 `--proxy http://127.0.0.1:7897`，应用在 `.env` 设置 `FISH_PROXY`。应用设置 `trust_env=False`，不会隐式使用系统代理。

## 代码结构

```
app/
  config.py      # Settings dataclass；.env + 环境变量（环境变量优先）
  errors.py      # AppError(status_code, message)，消息直接返回浏览器
  schemas.py     # Voice / VoicesResponse / TTSRequest
  store.py       # VoiceStore：voices.json 的进程内线程安全持久化
  fish.py        # FishAudioClient：同步 httpx 客户端，封装上游 API
  limits.py      # UploadSizeLimitMiddleware：解析前限制上传大小
  security.py    # LocalOriginMiddleware：Origin 校验与安全响应头
  main.py        # create_app() 注册路由/中间件/lifespan；末尾 app = create_app()
  __main__.py    # python -m app 入口
  static/        # index.html、app.js、style.css（直接由后端托管）
tests/           # pytest（后端）+ node:test（前端）+ 可选浏览器冒烟
docs/fish-audio/ # Fish Audio 官方文档汇总、原文备份与 OpenAPI 规范
```

## 架构要点

- **全同步单进程**：路由使用普通 `def`，Starlette 将其放入线程池执行；`FishAudioClient` 是阻塞的 `httpx.Client`。因此存储只需进程内锁，启动固定 `workers=1`，不要引入多进程或多 worker。
- **生命周期**：`main.py` 的 `lifespan` 创建 `FishAudioClient` 并挂到 `app.state.fish`，退出时关闭；`VoiceStore` 在 `create_app()` 中创建并挂到 `app.state.store`。测试通过 `create_app(settings, transport=httpx.MockTransport(...))` 注入假上游。
- **持久化**：`VoiceStore` 按解析后的路径共享 `RLock`（同路径多实例也互斥），写入走临时文件 + `fsync` + `os.replace` 原子替换；读取时校验 JSON 结构、去重 ID，损坏则报错且不覆盖原文件。`save()` 按 ID 覆盖或追加。
- **不重试**：克隆和合成请求都不自动重试，避免重复创建声音或重复计费。`create_voice` 对 502/504 换成“结果不确定，先去 Fish Audio 查看”的提示；本地保存失败时错误信息会带上声音 ID，提示不要重复克隆。
- **状态刷新**：`GET /api/voices` 只对 `created`/`training` 的声音调用上游，逐个查询、失败不中断并汇总为 `warning`。刷新使用 5 秒短超时，connect/pool 也限制在 5 秒内；按声音加 single-flight 去重，并用 `VoiceStore.update()` 只更新已存在记录，避免并发刷新重复调用上游、回退状态或复活已删除记录。单个保存失败降级为 warning，刷新后重新读取 store 再返回。
- **状态归一化**：`schemas.Voice` 把未知上游状态映射为 `created`（前端显示“准备中”），避免上游新增状态导致 502。只有 `trained` 允许合成。
- **上传限制**：`UploadSizeLimitMiddleware` 只作用于 `POST /api/voices`，在 Starlette 解析 multipart 前按实际字节数（不信任 Content-Length）限制为 51 MiB，通过抛出 `MultiPartException` 复用其临时文件清理，再把响应替换为 413。接口层另校验单文件 50 MiB、扩展名和空文件。
- **删除语义**：`DELETE /api/voices/{id}` **只删本地记录**，返回 204，不删除 Fish Audio 上的私有声音；用于清理上游已删除或克隆失败的记录。前端删除前要求确认，并明确提示 Fish Audio 声音仍会保留。
- **错误响应**：所有可预期错误抛 `AppError`，统一返回 `{"detail": "中文提示"}`；校验错误固定返回通用 422 文案，绝不回显请求体（可能含私密文本或音频）。
- **本地请求防护**：`security.py` 的 `LocalOriginMiddleware` 对写入方法要求 Origin 与请求 Host 完全同源（允许命令行缺失），并附加 CSP、X-Frame-Options、nosniff 和 Referrer-Policy；`TrustedHostMiddleware` 拒绝未知 Host，阻止跨站克隆和 DNS rebinding。
- **前端**：`app.js` 为单个 IIFE，集中管理按钮禁用、轮询（3 秒、最多 20 次，离开页面停止）、请求取消（`AbortController` 集合）和最近一次音频的 `ObjectURL` 生命周期；替换结果时释放旧 URL，失败时保留旧结果与输入。`request()` 直接处理 204 空响应；所有声音都可选中删除，但只有 `trained` 可合成；删除会先停止轮询并要求确认。

## API 路由

| 方法 | 路径 | 要点 |
|------|------|------|
| `POST` | `/api/voices` | multipart `name` + `audio`；先调上游再 `store.save()`；返回 201 |
| `GET` | `/api/voices` | 返回 `{voices, warning}`，刷新未就绪声音 |
| `DELETE` | `/api/voices/{id}` | 仅删除本地记录，返回 204 |
| `POST` | `/api/tts` | JSON `{voice_id, text}`；要求 `trained`；返回 `audio/mpeg` 且 `Cache-Control: no-store` |
| `GET` | `/` 与 `/static/*` | 托管 `app/static/` |

`docs_url`/`openapi_url` 已关闭，不暴露交互式文档。

## 测试约定

- 后端 pytest + `httpx.MockTransport` + FastAPI `TestClient`，不访问真实 Fish Audio、不消耗额度；`tests/test_limits.py` 单独覆盖上传限制，`test_store.py` 覆盖并发/损坏/权限。
- 前端用 Node 内置 `node:test` + `vm` 模拟 DOM 与 fetch，读取真实的 `app/static/app.js`/index.html，不引入 npm 包。
- 修改行为需同步更新对应测试；新增接口至少覆盖成功路径和主要错误码。
- 已覆盖 DELETE 204、failed/pending 声音可选删除、刷新与删除竞态、single-flight、保存失败降级、短超时上限、Origin/Host 拒绝和安全响应头；浏览器冒烟包含一次真实 204 删除。
- 依赖版本：`requirements.txt` 中多为兼容范围，仅 `httpx` 固定；`httpx` 与 Starlette TestClient 存在弃用告警，属已知情况。

## 配置

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `FISH_API_KEY` | 空 | 必填，仅服务端使用；缺失时接口返回 503 |
| `FISH_MODEL` | `s2.1-pro-free` | 必须在 `config.KNOWN_MODELS` 内，否则启动即报错 |
| `FISH_PROXY` | 空 | 仅接受 http/https URL；不自动回退到系统代理 |
| `DATA_DIR` | `./data` | 相对路径按项目根目录解析 |

上游模型通过请求头 `model` 传递。新账户无余额，付费模型会返回 402；失败时不会自动切换模型。真实 `.env`、`data/`、`.cache/` 和音频文件均已加入 `.gitignore`。

## 工作约定

- 开发前把商定的任务写入 `TODO.md`，完成后更新状态；未实际验证的项保持未勾选。
- 修改 Markdown 后检查标题层级、相对链接和命令；代码遵循 PEP 8，行宽 100，导入排序由 Ruff 处理（`pyproject.toml` 已配置）。
- 未经确认不要替换、切片、上传或删除根目录音频素材。
- 不要把密钥、音频内容或用户文本写入日志或错误信息。
