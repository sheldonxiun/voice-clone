> ## Documentation Index
> Fetch the complete documentation index at: https://docs.fish.audio/llms.txt
> Use this file to discover all available pages before exploring further.

# Model Deprecations

> Track deprecated models and migration timelines for Fish Audio services

## Available Models

Currently available models:

* **Fish Audio S2** (Recommended: `s2.1-pro`) - Latest generation with best performance
* **Transcribe 1 Pro** (`transcribe-1-pro`) - Speech to text

## Deprecated Models

* **s1** - S1 is deprecated and will be retired on December 31, 2026. After that date, requests that specify `s1` are served by `s2.1-pro`. See [Migrate from S1](https://docs.fish.audio/developer-guide/models-pricing/migrate-from-s1.md).
* **transcribe-1** - transcribe-1 is deprecated and will be retired on December 31, 2026. After that date, the requests it serves, including those with no `model` header and those through the compatible endpoints, are served by `transcribe-1-pro`. See [Migrate from transcribe-1](https://docs.fish.audio/developer-guide/models-pricing/migrate-from-transcribe-1.md).
* **speech-1.6** - Fish Speech v1.6 has been deprecated on February, 28th, 2026
* **speech-1.5** - Fish Speech v1.5 has been deprecated on February, 28th, 2026

> [!NOTE]
>
> We recommend using **`s2.1-pro`** for all new projects. If you use `s1`,
> follow [Migrate from S1](https://docs.fish.audio/developer-guide/models-pricing/migrate-from-s1.md)
> before December 31, 2026. If your speech-to-text requests are served by
> `transcribe-1`, follow
> [Migrate from transcribe-1](https://docs.fish.audio/developer-guide/models-pricing/migrate-from-transcribe-1.md)
> before the same date.

## Support

Need help? Check out these resources:

* [API Reference](https://docs.fish.audio/api-reference/introduction.md) - Complete API documentation
* [Create a Voice Clone](https://docs.fish.audio/api-reference/endpoint/model/create-model.md) - Create a voice clone model
* [Generate Speech](https://docs.fish.audio/api-reference/endpoint/openapi-v1/text-to-speech.md) - Generate realistic speech
* [Real-time Streaming](https://docs.fish.audio/features/realtime-streaming.md) - WebSocket for real-time streaming
* [Discord Community](https://discord.com/invite/dF9Db2Tt3Y) - Get help from the community
* [Support Email](mailto:support@fish.audio) - Contact our support team


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.