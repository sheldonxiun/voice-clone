> ## Documentation Index
> Fetch the complete documentation index at: https://docs.fish.audio/llms.txt
> Use this file to discover all available pages before exploring further.

# Coding Assistant Quickstart

> Build with Fish Audio using your AI coding assistant: install the skill and start prompting in a minute

Install the Fish Audio **agent skill** and your coding agent (Claude Code, Cursor, Codex, and others) writes correct, current Fish Audio code: right method names, units, and error types, instead of guessing. Here's the fastest path.

**1. Install the skill**

```bash theme={null}
npx skills add https://docs.fish.audio
```

This installs the Fish Audio skills (a canonical copy in `.agents/skills/`, with symlinks for Claude Code and Cursor). Run `npx skills update` later to refresh them.

> [card] fish-audio-sdk
>
> Python (`fish-audio-sdk`) and JavaScript (`fish-audio`): exact method signatures, sync + async, model selection, and the real exception types.

> [card] fish-audio-api
>
> Raw REST + WebSocket for any language: auth, endpoints, MessagePack/JSON/multipart rules, and the streaming protocol.

> [card] fish-audio-agents
>
> Voice agents over the Agents API: create and publish an agent, reach it in the console, on your own page, or by phone, and read the conversation back.

**2. Set your API key**

[Create a key](https://docs.fish.audio/developer-guide/getting-started/api-key.md) and export it; the code your agent writes reads it from the environment:

```bash theme={null}
export FISH_API_KEY="your_api_key_here"
```

**3. Ask your agent**

Prompt in plain language; it uses the correct client, methods, and error types:

> [card] TTS in a cloned voice
>
> "Generate speech with Fish Audio in a cloned voice and save it to a file."

> [card] Transcribe with timestamps
>
> "Transcribe `speech.wav` with Fish Audio and print the segments."

> [card] Stream from an LLM
>
> "Stream an LLM's tokens to Fish Audio TTS over the WebSocket."

> [card] Raw API, any language
>
> "Call the Fish Audio TTS REST API from Go, no SDK."

> [card] Build a voice agent
>
> "Build a Fish Audio voice agent that takes orders for my bakery, and give me a browser demo I can talk to."

## Install options

```bash All skills theme={null}
npx skills add https://docs.fish.audio
```

```bash One skill theme={null}
npx skills add https://docs.fish.audio --skill fish-audio-sdk
```

```bash Target an agent theme={null}
# claude-code, cursor, codex, ...
npx skills add https://docs.fish.audio -a claude-code
```

```bash List / inspect first theme={null}
npx skills add https://docs.fish.audio --list
```

> [card] [AI Coding Assistants: full guide](https://docs.fish.audio/developer-guide/resources/coding-agents.md)
>
> Targeting specific agents, the Fish Audio MCP server, and reading the skills
> before you install.

## Next steps

> [card] [Get your API key](https://docs.fish.audio/developer-guide/getting-started/api-key.md)
>
> Create a key and make your first request.

> [card] [Quick Start](https://docs.fish.audio/developer-guide/getting-started/quickstart.md)
>
> Generate your first audio by hand, in any language.

> [card] [Text to Speech](https://docs.fish.audio/features/text-to-speech.md)
>
> Voices, formats, streaming, and the direct API.

> [card] [API reference](https://docs.fish.audio/api-reference/introduction.md)
>
> Endpoints, parameters, and the OpenAPI schema.

## For autonomous agents & RAG pipelines

Not a coding agent installing a skill, but an autonomous agent, RAG pipeline, or crawler? Start from these low-noise, machine-readable entry points:

* [llms.txt](https://docs.fish.audio/llms.txt): curated documentation index (read this first)
* [llms-full.txt](https://docs.fish.audio/llms-full.txt): broader context across the whole site
* [OpenAPI](https://docs.fish.audio/api-reference/openapi.json): REST schemas, parameters, and examples
* [WebSocket TTS Streaming](https://docs.fish.audio/api-reference/endpoint/websocket/tts-live.md) and [WebSocket Realtime Speech to Text](https://docs.fish.audio/api-reference/endpoint/websocket/asr-realtime.md): the WebSocket protocols, each page ending with its AsyncAPI schema

> [accordion] Canonical API facts
>
> * Base API URL: `https://api.fish.audio`
> * Authentication: `Authorization: Bearer <FISH_API_KEY>`
> * TTS model selection: optional `model` header (`s1` (deprecated), `s2-pro`, `s2.1-pro`, `s2.1-pro-free`). Recommended: `s2.1-pro` for production, `s2.1-pro-free` for the free developer tier. If omitted, the server uses `s2.1-pro`. S1 is deprecated and will be retired on December 31, 2026. After that date, requests that specify `s1` are served by `s2.1-pro`
> * ASR model selection: `model` header on `POST /v1/asr` (`transcribe-1-pro`, `transcribe-1`). Recommended: `transcribe-1-pro` (speaker turns, long recordings, emotion cues); send it explicitly. If the header is missing or not an exact match, the request is served and billed as `transcribe-1`. The `/v1/asr` entry in `openapi.json` does not yet list the `transcribe-1-pro` fields, `request_id`, `speaker_turns`, or the error `code`; for those, follow the [Speech to Text API reference](https://docs.fish.audio/api-reference/endpoint/openapi-v1/speech-to-text.md)
> * Main REST endpoints:
>   * `POST /v1/tts`
>   * `POST /v1/asr`
>   * `GET /model`
>   * `POST /model`
>   * `GET /model/{id}`
>   * `PATCH /model/{id}`
>   * `DELETE /model/{id}`
> * Real-time streaming endpoint: `wss://api.fish.audio/v1/tts/live`

> [accordion] Retrieval order
>
> 1. Read [llms.txt](https://docs.fish.audio/llms.txt) for the curated
>    documentation index. 2. Read
>    [llms-full.txt](https://docs.fish.audio/llms-full.txt) when broad site context
>    is needed. 3. Read
>    [OpenAPI](https://docs.fish.audio/api-reference/openapi.json) for REST
>    schemas, parameters, and examples. 4. Read [WebSocket TTS
>    Streaming](https://docs.fish.audio/api-reference/endpoint/websocket/tts-live.md)
>    or [WebSocket Realtime Speech to
>    Text](https://docs.fish.audio/api-reference/endpoint/websocket/asr-realtime.md)
>    for the WebSocket protocols and their AsyncAPI schemas. 5. Fetch individual
>    `.md` pages only after narrowing to a specific task.

> [accordion] High-value URLs by task
>
> **API specs**
>
> * [OpenAPI](https://docs.fish.audio/api-reference/openapi.json)
> * [AsyncAPI, WebSocket TTS Streaming](https://docs.fish.audio/api-reference/endpoint/websocket/tts-live.md)
> * [AsyncAPI, WebSocket TTS with Timestamps](https://docs.fish.audio/api-reference/endpoint/openapi-v1/text-to-speech-live-with-timestamps.md)
> * [AsyncAPI, WebSocket Realtime Speech to Text](https://docs.fish.audio/api-reference/endpoint/websocket/asr-realtime.md)
> * [API Introduction](https://docs.fish.audio/api-reference/introduction.md)
>
> **Auth & SDK setup**
>
> * [Python Authentication](https://docs.fish.audio/developer-guide/sdk-guide/python/authentication.md)
> * [JavaScript Authentication](https://docs.fish.audio/developer-guide/getting-started/api-key.md)
> * [Python SDK Overview](https://docs.fish.audio/api-reference/sdk/python/overview.md)
> * [JavaScript SDK Reference](https://docs.fish.audio/api-reference/sdk/javascript/api-reference.md)
>
> **Voice agents**
>
> * [Agents Quickstart](https://docs.fish.audio/agents/quickstart.md)
> * [Authenticated Sessions](https://docs.fish.audio/agents/deploy/authenticated-sessions.md)
> * [Phone Numbers](https://docs.fish.audio/agents/telephony/phone-numbers.md)
>
> **Core product tasks**
>
> * [Text to Speech Guide](https://docs.fish.audio/features/text-to-speech.md)
> * [Speech to Text Guide](https://docs.fish.audio/features/speech-to-text.md)
> * [Creating Voice Models](https://docs.fish.audio/features/voice-cloning.md)
> * [Emotion Control](https://docs.fish.audio/developer-guide/core-features/emotions.md)
> * [Fine-grained Control](https://docs.fish.audio/developer-guide/core-features/fine-grained-control.md)
>
> **Real-time & integrations**
>
> * [WebSocket TTS Streaming](https://docs.fish.audio/api-reference/endpoint/websocket/tts-live.md)
> * [Real-time Streaming Best Practices](https://docs.fish.audio/developer-guide/best-practices/real-time-streaming.md)
> * [Realtime Streaming (SDK)](https://docs.fish.audio/features/realtime-streaming.md)
> * [LiveKit Integration](https://docs.fish.audio/developer-guide/integrations/livekit.md)
> * [Pipecat Integration](https://docs.fish.audio/developer-guide/integrations/pipecat.md)
>
> **Models, pricing & lifecycle**
>
> * [Models Overview](https://docs.fish.audio/developer-guide/models-pricing/models-overview.md)
> * [Choosing a Model](https://docs.fish.audio/developer-guide/models-pricing/choosing-a-model.md)
> * [Pricing & Rate Limits](https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits.md)
> * [Model Deprecations](https://docs.fish.audio/developer-guide/models-pricing/deprecations.md)

> [accordion] Task routing
>
> * **Generate speech** → Quick Start, the Text to Speech guide, and `POST
>     /v1/tts`. - **Transcribe audio** → the Speech to Text guide and `POST /v1/asr`
>   with `model: transcribe-1-pro`. - **Clone or manage voices** → Creating Voice
>   Models and the `/model` endpoints. - **Stream audio in real time** → WebSocket
>   TTS Streaming and the realtime guides. - **Pick a model or estimate cost** →
>   Models Overview and Pricing & Rate Limits.

> [accordion] Notes for agents
>
> * Prefer `openapi.json` for machine-readable REST schemas, except for the `/v1/asr` gaps listed under Canonical API facts. For a WebSocket endpoint, the AsyncAPI schema is at the end of its page's `.md` export.
> * Append `.md` to any page URL to fetch the human-authored page as plain Markdown.
> * Some richer pages use interactive MDX widgets. If a fetched page contains UI or component noise, fall back to `llms.txt`, `llms-full.txt`, or the API spec files.


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.