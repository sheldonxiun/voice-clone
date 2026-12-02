> ## Documentation Index
> Fetch the complete documentation index at: https://docs.fish.audio/llms.txt
> Use this file to discover all available pages before exploring further.

# Changelog

> Complete release history and version updates for all Fish Audio products

**Voice Agents native iOS and Android SDKs**

November 30, 2026

## Voice Agents native iOS and Android SDKs

The `FishAgent` Swift package and the `agent-android-core` Kotlin library add live voice agent calls to native iOS and Android apps. Both are at 1.0.0 and behave like the Web and React Native SDKs, with the same session options, events, error codes, and end reasons. Neither has a UI: your app builds the screen from the state the SDK publishes.

On iOS, the SDK asks for the microphone permission and routes audio between the loudspeaker, the receiver, and headsets. On Android, it runs the foreground service that keeps the microphone working in the background, routes audio, and has a helper to ask for the microphone permission.

[iOS SDK](https://docs.fish.audio/agents/deploy/ios.md) | [Android SDK](https://docs.fish.audio/agents/deploy/android.md)

**Voice Agent test progress, run history, cancellation, and folders**

November 30, 2026

## Voice Agent test progress, run history, cancellation, and folders

An agent's **Tests** page now shows live progress while tests are running, marks waiting tests as **Queued**, and adds **Cancel run** to stop tests that have not started while letting tests in progress finish. A new **Run history** view lists past runs from both the console and the API, lets you inspect historical results, and adds **Rerun failed** to start a new run of non-passing tests. You can also organize tests into shared workspace folders, move them by menu, multi-select, or drag and drop, and run a single folder or selection on its own.

Over the API, test batches return `run_count`, `queued`, `running`, `cancelled`, and `cancelled_at`, and [Get Test Batch](https://docs.fish.audio/api-reference/endpoint/agent/get-test-batch.md) accepts `include_runs=false` to poll counts without run payloads. [Cancel Test Batch](https://docs.fish.audio/api-reference/endpoint/agent/cancel-test-batch.md) (`POST /v1/agent/agents/{agent_id}/test-batches/{batch_id}/cancel`) cancels queued runs in a batch, `/v1/agent/test-folders` manages test folders, and [Run Tests](https://docs.fish.audio/api-reference/endpoint/agent/run-tests.md) accepts `all` (`{"all": true}`) and `folder_id`. Test batches can also carry an optional `name`, set on [Run Tests](https://docs.fish.audio/api-reference/endpoint/agent/run-tests.md), updated with [Update Test Batch](https://docs.fish.audio/api-reference/endpoint/agent/update-test-batch.md), or edited from an opened run in **Run history**.

Five updates apply to existing API clients. A test run's `status` can now be `cancelled`, so clients validating status values must accept it. A batch can now have cancelled runs, counted in `cancelled` and not in `errors`, so a pipeline gating on `failed == 0` and `errors == 0` must also require `cancelled == 0` (or check `passed == run_count`), and a gate on `pass_rate` should require `cancelled == 0` as well, otherwise a cancelled batch passes. [List Test Batches](https://docs.fish.audio/api-reference/endpoint/agent/list-test-batches.md) now orders batches by their newest run rather than their first run, so overlapping batches may return in a different order. Every test object also includes `folder_id`, set to `null` outside any folder. Calling [Run Tests](https://docs.fish.audio/api-reference/endpoint/agent/run-tests.md) without a scope (no body or `{}`) is deprecated in favor of `{"all": true}`, though existing calls keep working.

[Agent Tests](https://docs.fish.audio/agents/test/agent-tests.md#run-every-test-for-an-agent) | [Cancel Test Batch](https://docs.fish.audio/api-reference/endpoint/agent/cancel-test-batch.md) | [Test Folders API](https://docs.fish.audio/api-reference/endpoint/agent/list-test-folders.md)

**n8n node 0.5.0**

November 27, 2026

## n8n node 0.5.0

The Fish Audio node for n8n adds the `s2.1-pro`, `s2.1-pro-free` and `drama-3` models, a Language option for text to speech, and a model choice for speech to text. New nodes use `s2.1-pro` and `transcribe-1-pro`; nodes already in your workflows keep their model. When a request fails and stops the workflow, the error shows the Fish Audio trace ID and error code if the API returned them.

The package is now published as `@fishaudio/n8n-nodes-fishaudio`. The previous package, `n8n-nodes-fishaudio`, keeps working.

[n8n integration](https://docs.fish.audio/developer-guide/integrations/n8n.md) | [Release notes](https://github.com/fishaudio/fish-audio-n8n/releases/tag/v0.5.0)

**Python SDK 1.6.0: word timestamps**

November 25, 2026

## Python SDK 1.6.0: word timestamps

`fish-audio-sdk` 1.6.0 adds text to speech with word-level timestamps. `client.tts.convert_with_timestamps()` returns the audio with the start and end time of each word, and `client.tts.stream_with_timestamps()` yields audio and timings as they arrive, in both the sync and async clients. Timings are already on the timeline of the complete audio, also for long text generated in several chunks.

[Word timestamps](https://docs.fish.audio/features/text-to-speech.md#word-timestamps) | [Generate speech with captions](https://docs.fish.audio/developer-guide/sdk-guide/cookbook/speech-with-captions.md) | [Release notes](https://github.com/fishaudio/fish-audio-python/releases/tag/fish-audio-sdk-v1.6.0)

**JavaScript SDK 0.2.0**

November 25, 2026

## JavaScript SDK 0.2.0

`fish-audio` 0.2.0 on npm adds realtime speech to text with `transcribe-stream-1` (`speechToText.convertRealtime()`, Node.js only), a `model` option for `speechToText.convert()`, the `s2.1-pro`, `s2.1-pro-free` and `drama-3` models in the `Backends` type, multi-speaker text to speech, and more TTS request fields. `require("fish-audio")` works again.

Upgrade notes: the default TTS model is now `s2.1-pro` (0.1.0 sent the deprecated `s1`), `opus_bitrate` is in bits per second, reference audio must be a `File`, and Node.js 20 or later is required.

[JavaScript SDK reference](https://docs.fish.audio/api-reference/sdk/javascript/api-reference.md#upgrade-notes) | [Release notes](https://github.com/fishaudio/fish-audio-typescript/releases/tag/v0.2.0)

**Python SDK 1.5.0: realtime speech to text**

November 24, 2026

## Python SDK 1.5.0: realtime speech to text

`fish-audio-sdk` 1.5.0 adds realtime speech to text with `transcribe-stream-1` (Preview). `client.asr.stream_websocket()` takes an iterator (an async iterator in the async client) of raw audio chunks in signed 16-bit little-endian mono PCM, and yields the session's events, such as the final transcript of each turn and, with `drafts=True`, live drafts. `client.asr.transcribe()` takes a `model` argument: `model="transcribe-1-pro"` sets the `model` request header for you.

`client.tts.stream()` now yields HTTP audio as it arrives instead of after the whole response has been received.

[Release notes](https://github.com/fishaudio/fish-audio-python/releases/tag/fish-audio-sdk-v1.5.0)

**Voice Agents React Native SDK and widget**

November 21, 2026

## Voice Agents React Native SDK and widget

`@fishaudio/agent-react-native` adds live voice agent calls to iOS and Android apps built with Expo or bare React Native, handling microphone permissions, platform audio routing, background calls, and an Expo config plugin on top of the same `useConversation` hook API as the React SDK.

`@fishaudio/agent-widget-react-native` provides a drop-in floating call button and call panel with live transcripts, text input, mute controls, inline tool activity, an optional consent step, and a minimized in-call pill.

[React Native SDK](https://docs.fish.audio/agents/deploy/react-native.md) | [React Native Widget](https://docs.fish.audio/agents/deploy/react-native-widget.md)

**Background sound and voice effects for Voice Agents**

November 19, 2026

## Background sound and voice effects for Voice Agents

Voice agents now support looping background ambience (`voice.background_sound`) across web, phone, and WhatsApp calls, with seven built-in presets (`office`, `call_center`, `restaurant`, `cafe`, `city_street`, `phone_line`, `phone_line_digital`), configurable volume, and custom audio uploads via `/v1/agent/background-sounds`.

Web calls also support voice effects (`voice.effect`) to simulate a `phone` line or an `intercom` speaker when previewing or demoing agents in the browser or mobile apps.

[Background sound & voice effect](https://docs.fish.audio/agents/build/background-sound-voice-effect.md) | [Background Sounds API](https://docs.fish.audio/api-reference/endpoint/agent/list-background-sounds.md)

**Voice Agents**

November 18, 2026

## Voice Agents

Voice Agents, our hosted platform for real-time voice agents, is now generally available. Build and publish agents in the Builder console or through the `/v1/agent/*` REST API with draft and versioned workflows, knowledge bases, webhook/client/system tools, custom LLMs and fallback models, simulation tests, post-call analysis, and webhooks.

Deploy agents through the embeddable widget and client SDKs, or connect telephony via purchased phone numbers, BYO SIP trunks, and WhatsApp Business Calling with inbound/outbound calls, warm and cold transfers, and keypad menus. Every account starts with a \$5 trial balance; conversations are billed at a promotional rate of \$0.035 per minute through December 31, 2026 (standard rate \$0.07 per minute).

[Voice Agents Overview](https://docs.fish.audio/agents/overview.md) | [Quickstart](https://docs.fish.audio/agents/quickstart.md) | [Pricing & Limits](https://docs.fish.audio/agents/pricing.md)

**Drama 3 audio infill**

November 18, 2026

## Drama 3 audio infill

Edit part of an existing recording without re-recording it using `POST /v1/audio/infill` with `model: drama-3`. Send the original audio, the full revised `transcript`, and the span to replace in seconds (`prefix_seconds`, `suffix_seconds`) or frames (`prefix_frames`, `suffix_frames`), and Drama 3 regenerates only that span in the speaker's voice taken from the surrounding audio.

You can also join or continue separate recordings with `prefix_audio` and optional `suffix_audio`. Requests accept `multipart/form-data` or `application/msgpack`, and sending `Accept: text/event-stream` streams the output along with the regenerated span's timestamps.

[Audio Infill](https://docs.fish.audio/features/text-to-speech/audio-infill.md) | [Audio Infill API](https://docs.fish.audio/api-reference/endpoint/openapi-v1/audio-infill.md)

**Swedish and Malay normalization**

November 13, 2026

## Swedish and Malay normalization

Text normalization now has rules for Swedish (`sv`) and Malay (`ms`). Without `language`, Swedish text is detected. Malay is detected only when the detection is confident, so set `language` to `ms` for text entirely in Malay.

[Supported normalization languages](https://docs.fish.audio/features/text-to-speech.md#supported-normalization-languages)

**Exposed API key revocation**

November 13, 2026

## Exposed API key revocation

Revoke exposed Fish Audio API keys without signing in using `POST /apikey/revoke`. Built for secret scanners, partners, security researchers, and key owners, each request accepts up to 1,000 keys in `credentials`, permanently deletes any matching keys, notifies the key creator (and team owner for team keys) by email, and always returns an empty `202` response.

[Revoke Exposed API Keys](https://docs.fish.audio/api-reference/endpoint/apikey/revoke-api-keys.md)

**Live 3 full-duplex model**

November 10, 2026

## Live 3 full-duplex model

Live 3 is our full-duplex speech model for Voice Agents (`voice.engine: "live3"`). Instead of waiting for a caller to finish before generating speech, a single model listens while it speaks and decides when to backchannel, wait, respond, or stop on real interruptions and mid-turn corrections.

New agents start on Live 3 by default for English sessions. Choose from eight built-in Live 3 voices (`clara`, `nora`, `harper`, `patricia`, `owen`, `marco`, `milo`, `jonah`) or any Voice Library voice, and tune turn-taking with situation prompts (`P2` phone support, `DT` drive-thru, or `AIR` airline). Sessions in other languages automatically use the agent's cascade text-to-speech model.

[Live 3 (full duplex)](https://docs.fish.audio/agents/build/voice-language.md#live-3-full-duplex) | [Cascade vs. full duplex](https://docs.fish.audio/agents/concepts.md#cascade-vs-full-duplex)

**Pronunciation dictionaries API, alias rules, and IPA on Drama 3**

November 6, 2026

## Pronunciation dictionaries API, alias rules, and IPA on Drama 3

Manage versioned pronunciation dictionaries programmatically through `/v1/pronunciation-dictionaries` alongside the web app, with endpoints to create, update, version, compare, and delete dictionaries using your API key.

Dictionary rules now support `type: "alias"` for plain-text replacements (such as expanding `km/h` to `kilometers per hour`) in addition to `phoneme` rules, and `drama-3` now accepts IPA phonemes in both pronunciation dictionaries and inline phoneme tags.

[Pronunciation Dictionaries](https://docs.fish.audio/developer-guide/core-features/fine-grained-control/pronunciation-dictionaries.md) | [Pronunciation Dictionaries API](https://docs.fish.audio/api-reference/endpoint/pronunciation-dictionary/list-dictionaries.md)

**transcribe-1 retirement**

October 29, 2026

## transcribe-1 retirement

`transcribe-1` is deprecated and will be retired on December 31, 2026, together with S1. After that date, the requests it serves are served by `transcribe-1-pro` and billed as `transcribe-1-pro`, at the same price. This includes requests with no `model` header, or one that does not match exactly, and requests through the OpenAI-, Groq-, OpenRouter-, and ElevenLabs-compatible endpoints.

To migrate, send the `model: transcribe-1-pro` header on `POST /v1/asr`. For plain transcripts without speaker markers or event cues, also send `diarize=false` and `tag_audio_events=false`.

[Migrate from transcribe-1](https://docs.fish.audio/developer-guide/models-pricing/migrate-from-transcribe-1.md) | [Model deprecations](https://docs.fish.audio/developer-guide/models-pricing/deprecations.md)

**Realtime Speech to Text (transcribe-stream-1)**

October 20, 2026

## Realtime Speech to Text (`transcribe-stream-1`)

Stream live 16-bit PCM audio over `wss://api.fish.audio/v1/asr/realtime` for turn-by-turn transcription powered by `transcribe-stream-1`. Beyond live `draft` transcripts with `settled_text`, Smart Turn Detection (`auto`, `vad`, and `manual` modes) handles eager end-of-turn signals, backchannel detection, and background awareness, alongside conversation context (`context.terms`, `context_add`, `context.history`), speaker diarization, and optional sound event tags (`results.tag_audio_events`).

Sessions run up to 60 minutes. `transcribe-stream-1` is also available as a speech recognition model in Voice Agents (`fish_audio:transcribe-stream-1`).

[Realtime Speech to Text](https://docs.fish.audio/features/speech-to-text/realtime.md) | [WebSocket reference](https://docs.fish.audio/api-reference/endpoint/websocket/asr-realtime.md)

**More normalization languages**

October 20, 2026

## More normalization languages

Text normalization now has rules for Turkish (`tr`) and Tagalog (`tl`, `fil`), and Portuguese follows Brazilian conventions, so `pt-BR` is supported too. Without `language`, Turkish and Tagalog text is detected, and Chinese written mostly in Traditional characters uses the Traditional Chinese rules.

[Supported normalization languages](https://docs.fish.audio/features/text-to-speech.md#supported-normalization-languages)

**TTS language field**

October 16, 2026

## TTS language field

Text-to-speech requests accept an optional `language` field, a BCP-47 tag of the text such as `en`, `es-MX`, or `zh-TW`. It selects the rules used to spell out numbers, dates, units, and symbols before synthesis, and the language used for word timestamps. It does not change the voice, accent, or audio quality. Omit it to keep detecting the language per text chunk.

Available on `POST /v1/tts`, the with-timestamps routes, and the WebSocket start event. The official SDKs don't expose it yet.

[Language](https://docs.fish.audio/features/text-to-speech.md#language) | [Supported normalization languages](https://docs.fish.audio/features/text-to-speech.md#supported-normalization-languages)

**Drama 3**

October 13, 2026

## Drama 3

Text-to-speech model you direct in plain language. Describe tone, pacing, and character without a fixed set of audio tags.

Use model ID `drama-3` in the API.

[Drama 3 guide](https://docs.fish.audio/features/text-to-speech/drama-3.md) | [Text to Speech API](https://docs.fish.audio/api-reference/endpoint/openapi-v1/text-to-speech.md)

**Fish Audio S1 retirement**

October 8, 2026

## Fish Audio S1 retirement

S1 is deprecated and will be retired on December 31, 2026. After that date, requests that specify `s1` are served by `s2.1-pro` and billed as `s2.1-pro`, at the same price.

To migrate, switch the model ID to `s2.1-pro` and convert `(parenthesis)` emotion tags to `[bracket]` tags.

[Migrate from S1](https://docs.fish.audio/developer-guide/models-pricing/migrate-from-s1.md) | [Model deprecations](https://docs.fish.audio/developer-guide/models-pricing/deprecations.md)

**Transcribe 1 Pro**

September 18, 2026

## Transcribe 1 Pro

Speech-to-text model for short clips and long recordings, including multi-speaker conversations. Transcripts can include inline speaker markers, speaker turns, and emotion and vocal-event cues.

Use model ID `transcribe-1-pro` on `POST /v1/asr`

[Speech to Text](https://docs.fish.audio/features/speech-to-text.md) | [Models overview](https://docs.fish.audio/developer-guide/models-pricing/models-overview.md)

**Fish Audio S2.1 Pro**

June 23, 2026

## Fish Audio S2.1 Pro

Production text-to-speech model that improves on S2-Pro in quality, latency, and throughput. Supports 83 languages on one model, with the same `[bracket]` natural-language control and multi-speaker dialogue as S2.

Use model ID `s2.1-pro` for production workloads that need TTFA and DPA guarantees. `s2.1-pro-free` is the same model at no cost through November 30, 2026 for testing, prototyping, development, and smaller businesses, under fair-use limits and without those guarantees.

[Read more about S2.1 Pro](https://fish.audio/blog/s2-1-pro-free-api/) | [Models overview](https://docs.fish.audio/developer-guide/models-pricing/models-overview.md)

**Fish Audio S2**

March 2026

## Fish Audio S2

Next-generation text-to-speech model with inline emotion cues, multi-speaker dialogue support, and 80+ languages.

S2 introduces `[bracket]` syntax for natural language control over emotion and paralinguistic cues (e.g., `[whisper]`, `[laugh]`, `[emphasis]`). Tags are treated as standard text rather than dedicated control tokens, so you are not limited to a fixed set of expressions. Built on the Qwen3-4B backbone and fully open-source.

Use model ID `s2-pro` in the API. At launch, S1 remained supported for existing integrations; it is now deprecated and will be retired on December 31, 2026 (see [Migrate from S1](https://docs.fish.audio/developer-guide/models-pricing/migrate-from-s1.md)).

[GitHub](https://github.com/fishaudio/fish-speech) | [HuggingFace](https://huggingface.co/fishaudio)

**Fish Audio S1**

June 2025

## Fish Audio S1

Historic rebrand from Fish Speech to Fish Audio. #1 ranking on TTS-Arena2 with industry-leading performance.

S1 (4B params): 0.008 WER, 0.004 CER - Available on Fish Audio Playground
S1-mini (0.5B params): 0.011 WER, 0.005 CER - Open source on Hugging Face

64+ emotional expressions with RLHF integration and multilingual support for English, Chinese, Japanese, and more.

[Read More about S1](https://fish.audio/blog/introducing-s1/)

**v1.5.1**

May 27, 2025

## v1.5.1

Fixed critical PyTorch security settings and improved inference speed significantly. Added ONNX export support for better deployment options and enhanced text processing for Arabic and Hebrew languages. Includes bug fixes for Apple Silicon (MPS) compatibility and reorganized library structure for cleaner codebase.

**v1.5.0**

December 21, 2024

## v1.5.0

Introduced v1.5 model architecture with improved dataset handling and bearer token authentication for APIs.

Added reference audio caching by hash for faster performance and better Apple Silicon support. Includes OpenAPI documentation refactoring and base64 reference data support in JSON format.

**v1.4.3**

November 23, 2024

## v1.4.3

Introduced Fish Agent for conversational AI with streaming capabilities and real-time interactions.

Added comprehensive Korean language documentation and fixed critical non-English speech issues. Improved WebUI streaming functionality and PyTorch version compatibility.

**v1.4.2**

October 25, 2024

## v1.4.2

Documentation-focused release with comprehensive updates for v1.4, macOS support, and multiple language translations.

Improved Docker support and API enhancements for JSON format handling. Added audio selection to WebUI and fixed various stability issues including cache handling and backend performance.

**v1.4.1**

September 15, 2024

## v1.4.1

Infrastructure improvements focused on Docker optimization and multi-platform builds.

Updated PyTorch version and replaced audio backend from sox for better performance. Enhanced CI/CD pipeline with buildx support and fixed various Docker-related issues.

**v1.4.0**

September 12, 2024

## v1.4.0

Major release with new VQGAN architecture for improved audio quality and faster inference.

Updated WebUI with enhanced interface and better language switching. Added Japanese documentation translation and fixed inference warmup issues for better performance.

**v1.2.1**

September 8, 2024

## v1.2.1

Replaced Whisper with SenseVoice for better ASR and added native Apple Silicon support.

Includes Portuguese (Brazil) localization, streaming audio functionality, and CPU-only inference improvements. Pinned PyTorch to 2.3.1 to fix inference speed issues and aligned API with official closed-source version.

**v1.2**

July 18, 2024

## v1.2

Introduced auto-reranking system for better results along with bilingual support and model quantization.

Replaced standard Whisper with Faster Whisper for improved speed and added Japanese documentation. Enhanced model stability and inference performance with optimized v1.2 architecture.

**v1.1.2**

June 27, 2024

## v1.1.2

Minor release adding Chinese text normalization support and a streaming audio download button in the WebUI.

Fixed LoRA merging issues and improved Firefly performance.

**v1.1.1**

June 8, 2024

## v1.1.1

Breaking changes: Replaced zibai with uvicorn for API server, new text-splitter with byte-based length calculation, and license change to CC-BY-NC-SA 4.0.

Added Apple Silicon (MPS) support, Windows one-click installation, and automatic model downloading with resume capability. Improved WebUI with better file selection and download progress indicators.

**v1.1.0**

May 11, 2024

## v1.1.0

Added VITS decoder integration with full streaming support and queue management for real-time audio generation.

Introduced internationalization (i18n) with Spanish translation and improved Windows packaging. Optimized GPU memory usage and CPU-only inference performance while adding LoRA support to the Gradio UI.

**v1.0.0**

April 30, 2024

## v1.0.0

Major milestone release introducing new VQ-GAN architecture with VITS decoder support, LoRA fine-tuning, and streaming inference capabilities.

Breaking changes include removal of the Rust-based data server, new tokenizer replacing phonemizer, and updated model architecture (VQ + DiT + Reflow). Achieved 4x memory reduction during loading and added WebUI for training and annotation.

**v0.2.0**

December 23, 2023

## v0.2.0

First public release of Fish Speech featuring a complete text-to-speech pipeline with VQ-GAN audio codec and LLAMA-based language model.

Includes multi-language support (Chinese, English, Japanese), Gradio WebUI for inference, HTTP API server, and Docker support. Added special optimizations for Chinese users including mirror downloads and localized documentation.


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.