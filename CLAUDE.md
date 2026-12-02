# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 任务跟踪

每次开发前将商量好的待办任务添加到 `TODO.md`，完成一项后标记为已完成。合理使用 Agent 工具创建并行子代理，每个子代理负责一个独立任务。

## 命令

所有命令在项目根目录的 PowerShell 中执行，使用项目虚拟环境：

```powershell
# 安装开发依赖（首次或更新依赖时执行）
& './.venv/Scripts/python.exe' -m pip install -r requirements-dev.txt

# 安装依赖（需代理时）
& './.venv/Scripts/python.exe' -m pip install --proxy http://127.0.0.1:7897 -r requirements-dev.txt

# 启动服务（固定 127.0.0.1:8000，单 worker）
& './.venv/Scripts/python.exe' -m app

# 后端测试（全部）
& './.venv/Scripts/python.exe' -m pytest

# 后端测试（单个文件）
& './.venv/Scripts/python.exe' -m pytest tests/test_fish.py

# 前端模拟测试（需 Node.js 20+，不需要 npm install）
node --test tests/frontend-flow.cjs tests/frontend.test.cjs

# 浏览器冒烟测试（可选，需 Node 22+、Edge、ffmpeg）
node tests/browser-smoke.cjs

# 代码检查
& './.venv/Scripts/python.exe' -m ruff check app tests

# 代码格式化
& './.venv/Scripts/python.exe' -m ruff format app tests
```

## 架构

### 整体结构

单进程 FastAPI 应用，纯同步处理请求，前端为原生 HTML/CSS/JS（无构建步骤）。

```
app/
  config.py      # Settings dataclass，从 .env 或环境变量加载
  errors.py      # AppError：带 HTTP 状态码的业务异常，消息直接返回浏览器
  schemas.py     # Pydantic 模型：Voice、VoicesResponse、TTSRequest
  store.py       # VoiceStore：voices.json 的线程安全 JSON 持久化
  fish.py        # FishAudioClient：封装 Fish Audio HTTP API 的同步 httpx 客户端
  limits.py      # UploadSizeLimitMiddleware：在 Starlette 解析前限制上传大小
  security.py    # LocalOriginMiddleware：Origin 校验与 CSP 等安全响应头
  main.py        # create_app()：注册路由、中间件、lifespan；模块末尾实例化 app
  __main__.py    # python -m app 入口，固定 uvicorn 参数
  static/        # index.html、app.js、style.css
```

### 关键依赖关系

- `main.py` 通过 `lifespan` 管理 `FishAudioClient` 生命周期，将实例挂在 `app.state.fish`；`VoiceStore` 实例挂在 `app.state.store`。
- `VoiceStore` 用进程内 `RLock`（按解析后路径共享）保护并发写入，使用临时文件 + `os.replace` 原子写入。`save()` 用于创建/追加，`update()` 只替换已存在记录，避免刷新复活删除项。**不支持多进程**，启动命令固定 `workers=1`。
- `GET /api/voices` 按声音 single-flight 刷新，短超时的 connect/pool 也不超过 5 秒；保存失败降级为 warning。
- `LocalOriginMiddleware` 对写请求校验 Origin，`TrustedHostMiddleware` 限制本机 Host，并附加 CSP/XFO/nosniff；阻止跨站克隆和 DNS rebinding。
- `FishAudioClient` 创建私有声音时不重试，避免重复克隆；`create_voice` 对 502/504 返回特殊提示，说明结果不确定。
- `UploadSizeLimitMiddleware` 只拦截 `POST /api/voices`，通过向 Starlette 抛出 `MultiPartException` 触发其内部清理，再将响应替换为 413。
- `Settings.from_env()` 优先读系统环境变量，`.env` 作为 fallback；`FISH_MODEL` 在已知列表校验，`FISH_PROXY` 校验 URL 格式。

### API 路由

| 方法 | 路径 | 实现要点 |
|------|------|---------|
| `POST /api/voices` | 克隆声音 | 验证扩展名、文件大小；先调上游，再 `store.save()`；保存失败返回 ID 供手动恢复 |
| `GET /api/voices` | 列举声音 | 对 `created`/`training` 状态逐一查询上游；single-flight，只更新已存在记录；失败汇总为 warning |
| `DELETE /api/voices/{id}` | 删除记录 | 仅删本地记录（前端需确认），不删除 Fish Audio 上游声音；返回 204 |
| `POST /api/tts` | 合成语音 | 仅接受 `state == "trained"`；验证返回内容含 ID3 或 MP3 帧头 |

### 测试约定

- Python 测试用 pytest + httpx `MockTransport`，不调用真实 Fish Audio，不消耗额度。
- 前端测试用 Node.js 内置 `node:test`，模拟 DOM 和 fetch，无需 npm 包。
- 新功能同步补测试；已覆盖 204 删除、failed/pending 可选删除、刷新竞态与 single-flight、超时上限、Origin/Host 拒绝和安全头。`tests/browser-smoke.cjs` 产物保存在 `.cache/browser-check-*`，不影响根目录录音。

## 配置速查

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `FISH_API_KEY` | 空 | 必填，服务端使用 |
| `FISH_MODEL` | `s2.1-pro-free` | 见 `config.py` 中的 `KNOWN_MODELS` |
| `FISH_PROXY` | 空 | 访问 Fish Audio 的代理，格式 `http://host:port` |
| `DATA_DIR` | `./data` | 相对路径按项目根目录解析 |

外网访问需代理（`http://127.0.0.1:7897`），包括 Fish Audio API 和 pip 安装，但两者需分别配置。
