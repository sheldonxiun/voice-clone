# 声音克隆与文本转语音

面向本机个人使用的简易工具：上传一段音频并保存克隆声音，然后选择声音、输入文字，生成语音并试听或下载 MP3。后端使用 FastAPI 和 Fish Audio HTTP API，网页使用原生 HTML、CSS、JavaScript。

音频会上传到 Fish Audio 创建私有声音模型，并非完全本地运行。请使用你有权使用的声音素材。项目不提供登录、声音公开分享、批量任务或生成历史。

## 安装与启动

需要 Python 3.12 和可访问 Python 包源、Fish Audio API 的网络。以下命令在项目根目录的 PowerShell 中执行，无需激活脚本：

```powershell
python -m venv .venv
& './.venv/Scripts/python.exe' -m pip install -r requirements-dev.txt
Copy-Item .env.example .env
```

编辑 `.env`，填写自己的 `FISH_API_KEY`，然后启动：

```powershell
& './.venv/Scripts/python.exe' -m app
```

该入口固定使用 `127.0.0.1:8000` 和单个 worker。也可以使用等效的完整命令：

```powershell
& './.venv/Scripts/python.exe' -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 1
```

在浏览器中打开 `http://127.0.0.1:8000`。声音记录使用进程内锁保护，启动命令固定使用 `127.0.0.1` 和单个 worker；修改密钥、模型或代理后需重启服务。

仅运行应用时可安装 `requirements.txt`；`requirements-dev.txt` 额外包含测试和格式化工具。依赖清单中的固定版本或兼容范围不代表整套依赖已通过运行验证；实际结果见 [TODO.md](TODO.md)。已有 `.venv` 时可跳过创建环境；已有 `.env` 时直接编辑，避免用示例文件覆盖配置。

## 配置

配置从根目录 `.env` 读取，已有系统环境变量优先。真实 `.env`、运行数据和虚拟环境已加入忽略规则。

| 变量 | 用途 | 默认值 |
| --- | --- | --- |
| `FISH_API_KEY` | Fish Audio API 密钥，仅服务端使用 | 空，调用上游接口时提示缺失 |
| `FISH_MODEL` | TTS 模型，使用明确的支持列表校验 | `s2.1-pro-free` |
| `FISH_PROXY` | 可选 HTTP 或 HTTPS 代理地址 | 空，直接连接 |
| `DATA_DIR` | 本地声音记录目录；相对路径按项目根目录解析 | 项目根目录下的 `data` |

如需通过本机代理访问 Fish Audio，在 `.env` 设置：

```dotenv
FISH_PROXY=http://127.0.0.1:7897
```

请确认该代理端口确实正在运行；项目不会启动代理，也不会隐式使用系统代理环境变量。模型不会在失败时自动切换为付费模型。免费模型的实际可用性、限流和账户权限以 Fish Audio 服务端为准。

`FISH_PROXY` 只影响应用请求，不影响 pip 下载。安装依赖需要代理时单独执行：

```powershell
& './.venv/Scripts/python.exe' -m pip install --proxy http://127.0.0.1:7897 -r requirements-dev.txt
```

## 基本使用

1. 输入声音名称，选择一个 WAV、MP3、M4A 或 Opus 音频文件，点击“克隆声音”。名称去除首尾空白后限 1–100 字符，文件不能为空且不超过 50 MiB；建议使用清晰的单人录音。
2. 克隆完成后会自动选中新声音。新声音未就绪时，每 3 秒刷新一次状态，最多追加 20 次；就绪、失败、查询异常或离开页面后停止。暂停后可点击“刷新声音”重新查询。
3. 输入 1–5,000 字符的文字，点击“生成语音”，完成后试听或下载 MP3。

声音名称、模型 ID 和状态保存在 `data/voices.json`，重启后仍可使用。上传文件在请求结束后关闭，不额外归档；合成结果只保留在当前浏览器页面，不建立服务端音频历史。删除浏览器页面不会删除 Fish Audio 上的私有声音。根目录原有音频素材不会被自动上传、切片、覆盖或删除。

请求期间会禁用对应操作按钮。失败时保留表单输入和上一份合成结果；新的合成成功后替换播放器与下载内容，并释放上一份音频资源。输入检查按文件扩展名判断音频类型，不识别真实编码，音频是否可处理仍由 Fish Audio 确认。

## 后端接口

| 方法与路径 | 输入 | 成功响应 |
| --- | --- | --- |
| `POST /api/voices` | `multipart/form-data`：`name`、`audio` | HTTP 201，`{"id":"...","name":"...","state":"trained"}` |
| `GET /api/voices` | 无 | `{"voices":[...],"warning":null}`；状态查询失败时 `warning` 提供提示 |
| `POST /api/tts` | JSON：`{"voice_id":"...","text":"你好"}` | `audio/mpeg`，文件名 `speech.mp3` |

声音状态为 `created`、`training`、`trained` 或 `failed`，只有 `trained` 可以合成。列表仅包含通过本工具保存的声音，不导入账户中其他声音。错误返回 `{"detail":"中文提示"}`。克隆和合成请求不自动重试，避免重复创建或产生重复调用。若声音已创建但本地保存失败，错误提示会提供声音 ID，请保留该 ID 并先检查本地目录权限。

以下命令在另一个 PowerShell 窗口执行；上传示例使用你自己指定的文件，不会自动选择根目录素材：

```powershell
# 创建并保存私有声音，返回 id、name、state
curl.exe -X POST http://127.0.0.1:8000/api/voices -F "name=sample" -F "audio=@C:/path/to/sample.mp3"

# 查看保存的声音及状态
Invoke-RestMethod http://127.0.0.1:8000/api/voices

# 使用上一步返回且 state 为 trained 的 ID 生成 MP3
$ttsBody = @{ voice_id = "替换为声音ID"; text = "你好，这是语音测试。" } | ConvertTo-Json -Compress
Invoke-WebRequest -Method Post -Uri http://127.0.0.1:8000/api/tts -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($ttsBody)) -OutFile ./speech.mp3
```

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| 安装时报 `No matching distribution found`，启动时报 `ModuleNotFoundError` | 确认命令使用项目 `.venv`，查看 pip 前面的连接错误并检查包源、网络或代理；连接受限也可能产生找不到版本的最终提示，不能据此认定包不存在。仅创建虚拟环境不会安装应用依赖。 |
| HTTP 503，提示缺少 `FISH_API_KEY` | 填写根目录 `.env` 后重启；确认系统环境变量没有用空值覆盖文件。 |
| HTTP 401 / 402 / 429 | 分别检查密钥、账户额度或服务限流提示；程序不会更换模型或自动重试。 |
| HTTP 409，声音尚未就绪 | 刷新声音状态，只有 `trained` 可合成；`failed` 需检查参考音频。 |
| HTTP 413 / 422 | 检查文件不超过 50 MiB、扩展名、非空输入和文字长度；整个上传请求额外限制为 51 MiB。 |
| HTTP 502 / 504，网络失败或超时 | 检查 Fish Audio 网络及 `FISH_PROXY`；上游连接超时为 10 秒，读写超时为 180 秒。克隆结果不确定时先检查 Fish Audio 上是否已创建声音，再决定重试。 |
| 本地保存失败或记录损坏 | 检查 `DATA_DIR` 权限、磁盘空间或恢复 `voices.json` 备份；保存失败不代表远端克隆失败，保留错误中提供的 ID。 |

## 开发与验证

后端测试使用 Python 开发依赖。前端交互测试需要 Node.js 20 或更高版本，使用内置测试工具，无需安装 npm 包：

```powershell
# 自动化后端测试：使用模拟上游响应，不消耗 Fish Audio 额度
& './.venv/Scripts/python.exe' -m pytest

# 前端表单、状态轮询、错误恢复及音频资源交互：模拟 DOM 和接口
node --test tests/frontend-flow.cjs tests/frontend.test.cjs

# 可选：真实 Edge 浏览器 + 本地模拟接口验证，需要 Node 22+、Edge 和 ffmpeg
node tests/browser-smoke.cjs

# Python 代码检查与格式检查
& './.venv/Scripts/python.exe' -m ruff check app tests
& './.venv/Scripts/python.exe' -m ruff format --check app tests

# 修改 Python 代码后按需格式化
& './.venv/Scripts/python.exe' -m ruff format app tests
```

Python 遵循 PEP 8，使用 Ruff 检查导入和常见错误并格式化。新增功能应补充相应测试；提交文档前检查 Markdown 标题、相对链接和命令。开发前先登记 [TODO.md](TODO.md)，完成后更新状态。

真实验证需要有效密钥、可访问的网络和明确选择的参考音频。建议先用一段有权使用的短录音创建声音，再用一句文字验证生成、播放和下载。模拟测试通过不代表上游账户和网络已验证；实际验证进度见待办文件。

本次验证中，31 项前端模拟交互测试通过，14 个 Python 文件语法检查通过。Python 虚拟环境已从本机缓存安装 `httpx`、`pytest` 及其依赖，但完整安装仍未成功：当前执行环境限制连接 PyPI 的 TCP 请求，报告 `WinError 10013`，这不代表所需包不存在。五个后端测试文件在收集阶段因缺包中断，后端验收和完整服务启动尚未通过。当前未配置 `.env` 或 `FISH_API_KEY`，真实克隆与合成尚未验证；模拟交互测试也不替代浏览器中的播放、下载及完整流程验收。

已尝试运行 Edge 浏览器检查：浏览器与调试连接能建立，但页面进程报告 `failed to launch`（错误码 49）；另一次 GPU 进程日志报告访问拒绝状态 `0xC0000022`，未完成布局、实际播放和下载验收。脚本会捕获崩溃和退出、保存 CDP 事件并清理自己启动的进程。它只访问本地模拟接口，并用 ffmpeg 生成短 MP3；运行记录和截图等产物保存在 `.cache/browser-check-*`，不会使用或修改根目录录音。可通过环境变量 `EDGE_PATH` 指定 Edge 或 Chromium 浏览器路径。

已检查本机 pip、uv 缓存和其他 Python 环境，没有找到缺失的运行依赖。若当前受限环境不能联网安装，请在允许安装依赖的 PowerShell 中执行上面的安装命令，再重新运行 pytest、Ruff 和浏览器检查；也可以提供包含所有传递依赖、适配 Windows Python 3.12 的离线 wheel 包。新增的 TTS HTTP 错误场景测试仍需依赖安装完成后执行。

## 目录

- `app/`：服务端接口、配置、Fish Audio 客户端、本地存储和基础网页。
- `tests/`：模拟接口与存储测试。
- `docs/fish-audio/`：已有的 [Fish Audio 调研资料](docs/fish-audio/README.md) 和官方页面备份。
- `data/`：运行时声音记录，不提交。

