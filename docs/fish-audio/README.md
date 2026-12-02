# Fish Audio API 文档汇总（以官方文档为准）

> 整理日期：2026-12-01
> 官方来源：https://docs.fish.audio/introduction 、https://docs.fish.audio/api-reference/introduction
> 本目录结构：
> - `context7-notes.md` — context7 查询结果摘要
> - `official/` — 从官方站点下载的 Markdown 原文（66 页，路径与官网一致）+ OpenAPI 规范
>   - `official/llms.txt` — 官方文档总索引
>   - `official/api-openapi.json` — 机器可读的规范 OpenAPI（来自 https://api.fish.audio/openapi.json）
>   - `official/urls.txt` — 已下载页面的 URL 列表
> - 未下载：Voice Agents（`/agents/*`）相关页面，与本项目无关，需要时可从 `llms.txt` 获取

---

## 1. 基础信息

| 项 | 值 |
|---|---|
| Base URL | `https://api.fish.audio` |
| 认证 | `Authorization: Bearer <API_KEY>`（环境变量约定 `FISH_API_KEY`） |
| 获取 Key | https://fish.audio/app/developers/get-started/ |
| 模型选择 | **HTTP header `model`**（TTS 和 ASR 都是） |
| SDK | Python `pip install fish-audio-sdk`（`from fishaudio import FishAudio`）；JS `npm install fish-audio`（Node 20+）；Go `github.com/fishaudio/fish-audio-go` |
| 追踪 | 支持 W3C `traceparent` header |

⚠️ **新账户没有 API 余额**：使用付费模型会返回 `402`。开发测试请用 `model: s2.1-pro-free`。

## 2. 端点一览

| 功能 | 方法与路径 | 原文 |
|---|---|---|
| 文本转语音 | `POST /v1/tts` | `official/api-reference/endpoint/openapi-v1/text-to-speech.md` |
| TTS 流式 + 字级时间戳（SSE） | `POST /v1/tts/stream/with-timestamp` | `.../text-to-speech-stream-with-timestamps.md` |
| WebSocket TTS 实时流 | `wss://api.fish.audio/v1/tts/live` | `.../websocket/tts-live.md` |
| 语音转文字 | `POST /v1/asr` | `.../openapi-v1/speech-to-text.md` |
| 实时 ASR | `wss://api.fish.audio/v1/asr/realtime` | `.../websocket/asr-realtime.md` |
| 音频局部重生成 | `POST /v1/audio/infill`（drama-3） | `.../openapi-v1/audio-infill.md` |
| 声音设计（文字描述生成声音） | `POST /v1/voice-design` | `.../openapi-v1/voice-design.md` |
| **创建声音模型（克隆）** | `POST /model` | `.../model/create-model.md` |
| 列出模型 | `GET /model` | `.../model/list-models.md` |
| 获取模型 | `GET /model/{id}` | `.../model/get-model.md` |
| 更新模型 | `PATCH /model/{id}` | `.../model/update-model.md` |
| 删除模型 | `DELETE /model/{id}` | `.../model/delete-model.md` |
| 查询余额 | `GET /wallet/{user_id}/api-credit`（user_id=`self`） | context7 |
| 吊销泄露的 Key | `/apikey/revoke` | `.../apikey/revoke-api-keys.md` |

## 3. 模型

### TTS（`model` header）
| 模型 | 说明 | 价格 (USD / 百万 UTF-8 字节) |
|---|---|---|
| `s2.1-pro` | **推荐生产模型**；header 缺省/无法识别时的默认回退 | $15 |
| `s2.1-pro-free` | 与 s2.1-pro 同模型，$0，公平使用限制，无 TTFA/DPA 保证 | $0 |
| `s2-pro` | 上一代 S2，多说话人、自然语言表情控制 | $15 |
| `drama-3` | 方括号 `[...]` 自然语言导演指令、多人对话 | $50 |
| `s1` | 已弃用，**2026-12-31 下线**，之后由 s2.1-pro 接管 | $15 |

> 1M UTF-8 字节 ≈ 18 万英文单词 ≈ 12 小时语音。注意中文一个汉字占 3 字节。
> 支持语言包括英语、中文、日语、德语等，详见 `models-overview.md`。

### ASR（`model` header）
- `transcribe-1-pro`（推荐，需显式发送 header；多说话人、长录音、情绪标注）— $0.36/音频小时
- `transcribe-1`（header 缺失或不匹配时使用，2026-12-31 下线）— $0.36/音频小时
- `transcribe-stream-1`（实时，Preview）— $0.36/会话小时

## 4. 文本转语音 `POST /v1/tts`

请求体：`application/json` 或 `application/msgpack`。响应：分块传输的音频二进制。

| 字段 | 默认 | 说明 |
|---|---|---|
| `text` | **必填** | 要合成的文本 |
| `reference_id` | null | 声音模型 ID；多说话人传数组，文本中用 `<\|speaker:0\|>` 标记（S2 系列与 drama-3） |
| `references` | null | 内联参考音频 `[{audio, text}]`，零样本即时克隆，**仅支持 MessagePack** |
| `format` | `mp3` | `wav` / `pcm` / `mp3` / `opus` |
| `sample_rate` | null | null 时 44100 Hz（opus 为 48000） |
| `mp3_bitrate` | 128 | 64 / 128 / 192 |
| `opus_bitrate` | -1000 | -1000(自动) / 24000 / 32000 / 48000 / 64000 |
| `latency` | `balanced` | `normal` 最佳质量 / `balanced` / `low` 最低延迟 |
| `temperature` | 0.7 | 随机性 |
| `top_p` | 0.7 | 核采样 |
| `prosody` | null | `{speed: 1, volume: 0, normalize_loudness: true}` |
| `chunk_length` | 300 | 文本分段大小 |
| `min_chunk_length` | 50 | 最小分段字符数 |
| `normalize` | true | 文本规范化（数字、日期等读法） |
| `language` | null | BCP-47，如 `zh-CN`；仅影响文本规范化与时间戳，不影响音色 |
| `max_new_tokens` | 1024 | 每段最大音频 token |
| `repetition_penalty` | 1.2 | 重复惩罚 |
| `condition_on_previous_chunks` | true | 以前一段音频为上下文保持音色一致 |
| `early_stop_threshold` | 1 | 提前停止阈值 |
| `pronunciation_dictionary` | null | 发音词典（引用 `{id, version}` 或内联 `items`） |

```bash
curl -X POST https://api.fish.audio/v1/tts \
  -H "Authorization: Bearer $FISH_API_KEY" \
  -H "Content-Type: application/json" \
  -H "model: s2.1-pro-free" \
  -d '{"text": "你好，欢迎使用 Fish Audio。", "reference_id": "<voice_id>", "format": "mp3"}' \
  --output out.mp3
```

## 5. 声音克隆

两种方式：
1. **持久模型**：`POST /model` 训练一次，得到可复用的 `_id`，之后作为 `reference_id` 使用。
2. **即时克隆**：每次 TTS 请求在 `references` 中内联参考音频 + 文本（需 MessagePack；SDK 自动处理）。

### `POST /model`（multipart/form-data）
| 字段 | 说明 |
|---|---|
| `type` | 固定 `tts` |
| `title` | **必填**，模型名称 |
| `voices` | **必填**，音频文件，1–20 个 |
| `texts` | 可选，对应文本（≤20），不填则自动 ASR |
| `visibility` | `private`（默认）/ `unlist` / `public`（API 请求 public 会被降级为 private） |
| `train_mode` | 固定 `fast`（创建后即可用） |
| `description` / `tags` / `cover_image` | 可选（public 模型需封面） |
| `enhance_audio_quality` | 默认 true，去噪 + 音量归一化 |
| `generate_sample` | 默认 false |
| `voice_design_signatures` | 来自 `/v1/voice-design` 的签名 |

返回模型对象，含 `_id` 和 `state`（`created` → `trained` / `failed`；fast 模式通常直接 `trained`）。

```bash
curl -X POST https://api.fish.audio/model \
  -H "Authorization: Bearer $FISH_API_KEY" \
  -F type=tts -F title="My Voice" -F visibility=private -F train_mode=fast \
  -F voices=@sample.wav -F "texts=参考音频里说的原文"
```

```python
from fishaudio import FishAudio
client = FishAudio()  # 读取 FISH_API_KEY
voice = client.voices.create(title="My Voice", voices=[open("sample.wav","rb").read()])
audio = client.tts.convert(text="现在我用克隆的声音说话。", reference_id=voice.id)
```

### 样本要求与建议
- 格式：`.wav` / `.mp3` / `.m4a` / `.opus`
- 每段至少 **10 秒**；1–2 分钟清晰的单人语音效果更好
- 干净、单声道、单说话人；避免背景音乐、混响、多人重叠
- 提供准确的 `texts` 可改善发音
- 更多见 `official/developer-guide/best-practices/voice-cloning.md`

### 模型列表 `GET /model` 查询参数
`page_size`, `page_number`, `title`, `tag`, `self`（只看自己的）, `author_id`, `language`, `title_language`, `visibility`, `licensed`, `sort_by`

## 6. 错误码

错误返回 JSON `{status, message, reason?}`（网关层的部分 413/5xx 可能无 JSON）。

| 状态 | 含义 | 处理 |
|---|---|---|
| 400 | 参数无效或 reference_id 不存在 | 修正请求 |
| 401 | API Key 缺失/无效 | 检查 `Authorization: Bearer` |
| 402 | 无余额 | 用 `s2.1-pro-free` 或充值 |
| 403 | 无权限 | 检查 Key 权限与资源归属 |
| 404 | 模型/声音不存在 | 核对 ID |
| 429 | 超出并发限制 | 退避重试，遵守 `Retry-After` |
| 5xx | 服务端错误 | 退避重试 |

## 7. 速率限制（按**并发请求数**）

| 套餐 | 月费 | 并发 |
|---|---|---|
| Pay as you go | $0 | 5 |
| Starter | $20 | 10 |
| Growth | $100 | 15 |
| Scale | $500 | 50 |
| Enterprise | 定制 | 定制 |

充值不提升并发；ASR 与 TTS 共享并发额度。`QPS ≈ 并发数 / 平均请求时长(秒)`。
认证、校验、余额、并发及服务错误不计费。

## 8. 中文相关
- 中文音素控制（带声调数字拼音）：`official/developer-guide/core-features/fine-grained-control/chinese.md`
- 情绪控制：`official/developer-guide/core-features/emotions.md`
- 发音词典：`official/developer-guide/core-features/fine-grained-control/pronunciation-dictionaries.md`
