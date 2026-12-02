# Fish Audio API — context7 查询结果

> 来源：context7 库 `/websites/fish_audio`（docs.fish.audio 抓取），另有 `/fishaudio/fish-audio-python`（Python SDK）。
> 查询日期：2026-12-01。官方完整原文见 `official/`，汇总见 `README.md`。

## 1. 认证与基础

- Base URL：`https://api.fish.audio`
- 认证：`Authorization: Bearer $FISH_API_KEY`
- TTS 模型通过 **HTTP header `model`** 指定（不是 body 字段）

## 2. 文本转语音 POST /v1/tts

```bash
curl --request POST https://api.fish.audio/v1/tts \
  --header "Authorization: Bearer $FISH_API_KEY" \
  --header "Content-Type: application/json" \
  --header "model: s2.1-pro-free" \
  --data '{ "text": "Hello from Fish Audio!", "format": "mp3" }' \
  --output hello.mp3
```

完整参数示例：

```json
{
  "text": "Hello! Welcome to Fish Audio.",
  "reference_id": "model-id",
  "temperature": 0.7,
  "top_p": 0.7,
  "prosody": { "speed": 1, "volume": 0, "normalize_loudness": true },
  "chunk_length": 300,
  "normalize": true,
  "format": "mp3",
  "sample_rate": 44100,
  "mp3_bitrate": 128,
  "latency": "normal",
  "max_new_tokens": 1024,
  "repetition_penalty": 1.2,
  "min_chunk_length": 50,
  "condition_on_previous_chunks": true,
  "early_stop_threshold": 1
}
```

- `model` header 可选值：`s1` / `s2-pro` / `s2.1-pro`（默认）/ `s2.1-pro-free` / `drama-3` / `s3-pro`
- 请求体支持 `application/json` 和 `application/msgpack`
- 响应 200 为分块传输（chunked）音频；错误 401 / 402 / 503 返回 `{status, message, reason}`

## 3. 声音克隆 POST /model

```bash
curl --request POST https://api.fish.audio/model \
  --header "Authorization: Bearer $FISH_API_KEY" \
  --form type=tts \
  --form title="My Voice" \
  --form "description=Cloned from a studio sample" \
  --form visibility=private \
  --form train_mode=fast \
  --form voices=@sample.wav
# 返回新模型，包含 "_id" 和 "state"
```

Python SDK（`pip install fish-audio-sdk`）：

```python
from fishaudio import FishAudio
client = FishAudio()  # 读取 FISH_API_KEY

voice = client.voices.create(
    title="My Voice",
    voices=[open("a.wav", "rb").read(), open("b.wav", "rb").read()],
    texts=["Transcript of clip A.", "Transcript of clip B."],  # 可选
    visibility="private",          # public / unlist / private
    train_mode="fast",             # 目前仅支持 fast
    enhance_audio_quality=True,    # 默认 True
)
print(voice.id, voice.state)

audio = client.tts.convert(text="Now I speak in my cloned voice.", reference_id=voice.id)
```

JavaScript SDK：`fishAudio.voices.ivc.create({ title, voices: [file], cover_image: file })` → `ModelEntity`

## 4. 实时流式

- Python：`client.tts.stream_websocket(text_iter, reference_id=..., format="mp3"|"wav"|"pcm"|"opus", latency="normal"|"balanced", speed=1.3)` → 音频 bytes 迭代器
- JS：`textToSpeech.convertRealtime({text: ""}, asyncIterable, "s2.1-pro-free")`
- 实时 ASR：`wss://api.fish.audio/v1/asr/realtime`，model `transcribe-stream-1`（Preview），MessagePack 消息；按秒计费

## 5. 账户余额

`GET /wallet/{user_id}/api-credit`（`user_id` 默认 `self`，query `check_free_credit`）
Python：`client.account.get_credits()`

## 6. 价格（TTS，按 UTF-8 字节数）

| 模型 | 价格 (USD / 百万 UTF-8 字节) |
|---|---|
| drama-3 | $50 |
| s2.1-pro | $15 |
| s2.1-pro-free | $0 |
| s2-pro | $15 |
| s1（已弃用，2026-12-31 下线） | $15 |

## 7. 免训练即时克隆（Instant Cloning）

不建模型、不落库，直接把参考音频 + 其逐字稿随请求传入，仅本次生效：

```python
from fishaudio import FishAudio
from fishaudio.types import ReferenceAudio
from fishaudio.utils import save

client = FishAudio()  # 读 FISH_API_KEY

with open("reference.wav", "rb") as f:
    audio = client.tts.convert(
        text="This sentence is spoken in the cloned voice.",
        references=[ReferenceAudio(
            audio=f.read(),
            text="Exact transcript of what is said in reference.wav.",
        )],
        model="s2.1-pro-free",
    )
save(audio, "cloned.mp3")
```

- 参考片段建议：干净无噪、10–30 秒、单人、与目标语言一致；`text` 必须是音频的**逐字稿**（准确度直接决定克隆质量）。
- 持久化克隆（`POST /model`）与即时克隆的取舍见 `official/developer-guide/sdk-guide/cookbook/oneshot-vs-persistent-cloning.md`。

## 8. `TTSClient.convert` 完整签名（Python SDK）

```python
def convert(
    self,
    *,
    text: str,
    reference_id: Optional[str] = None,          # 已建好的声音模型 ID
    references: Optional[list[ReferenceAudio]] = None,  # 即时克隆参考音频
    format: Optional[AudioFormat] = None,        # "mp3" | "wav" | "pcm" | "opus"
    latency: Optional[LatencyMode] = None,       # "normal" | "balanced"
    speed: Optional[float] = None,               # 语速倍数，写入 prosody.speed
    config: TTSConfig = TTSConfig(),
    model: Union[Model, str] = "s2.1-pro",       # 同时作为 HTTP header `model` 发送
    request_options: Optional[RequestOptions] = None,
) -> bytes:
```

- `stream()` 参数完全一致，返回迭代器；`convert()` 等价于 `stream(...).collect()`。
- 异常类型：`ValidationError`（请求非法）、`RateLimitError`（429）等，见 `fishaudio.exceptions`。
- 客户端初始化：`FishAudio()` 读环境变量 `FISH_API_KEY`，或 `FishAudio(api_key="...")`。
- API key 获取：https://fish.audio/app/api-keys
