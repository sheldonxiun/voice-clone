> ## Documentation Index
> Fetch the complete documentation index at: https://docs.fish.audio/llms.txt
> Use this file to discover all available pages before exploring further.

# Realtime: LLM tokens → speech

> Pipe a streaming LLM response straight into speech over a WebSocket as tokens arrive

## Prerequisites

> [accordion] Create a Fish Audio account
>
> Sign up for a free Fish Audio account to get started with our API.
>
> 1. [Sign up on fish.audio](https://fish.audio/app/developers/get-started/?utm_source=docs\&utm_medium=prerequisites\&utm_content=sign-up)
> 2. Fill in your details to create an account, complete steps to verify your account.
> 3. Log in to your account and open [Get Started](https://fish.audio/app/developers/get-started/?utm_source=docs\&utm_medium=prerequisites\&utm_content=developer-dashboard)

> [accordion] Get your API key
>
> Once you have an account, you'll need an API key to authenticate your requests.
>
> 1. Log in and open [Get Started](https://fish.audio/app/developers/get-started/?utm_source=docs\&utm_medium=prerequisites\&utm_content=get-api-key)
>
> 2. Click "Get your API key": the key is created in one click and shown only once
>
> 3. Copy your key and store it securely
>
> > [!WARNING]
> >
> > Keep your API key secret! Never commit it to version control or share it publicly.

## Recipe

[`stream_websocket()`](https://docs.fish.audio/api-reference/sdk/python/resources#stream_websocket) takes an iterable of text chunks and yields audio chunks in real time. Feed it your LLM's token stream and play or forward the audio as it's produced.

Install the Python SDK first: `pip install fish-audio-sdk`.

```python Synchronous theme={null}
from fishaudio import FishAudio
from fishaudio.utils import play

client = FishAudio()

def llm_tokens():
    # Replace with your real streaming LLM call
    for token in ["The ", "first ", "move ", "sets ", "everything ", "in ", "motion."]:
        yield token

audio_stream = client.tts.stream_websocket(llm_tokens(), reference_id="<voice-id>", model="s2.1-pro-free")
play(audio_stream)  # or: for chunk in audio_stream: send_to_client(chunk)
```

```python Asynchronous theme={null}
import asyncio
from fishaudio import AsyncFishAudio

async def llm_tokens():
    for token in ["The ", "first ", "move ", "sets ", "everything ", "in ", "motion."]:
        yield token

async def main():
    async with AsyncFishAudio() as client:
        audio_stream = client.tts.stream_websocket(llm_tokens(), model="s2.1-pro-free")
        with open("out.mp3", "wb") as f:
            async for chunk in audio_stream:
                f.write(chunk)

asyncio.run(main())
```

## Force generation at a boundary

By default the engine buffers text until it has enough for natural prosody. Yield a [`FlushEvent`](https://docs.fish.audio/api-reference/sdk/python/types#flushevent-objects) to force synthesis of what's buffered, useful for turn-taking in a conversation:

```python theme={null}
from fishaudio.types import TextEvent, FlushEvent

def turns():
    yield TextEvent(text="Are you ready?")
    yield FlushEvent()              # speak the question now
    yield TextEvent(text="Let's begin.")
```

The SDK sends the start/stop frames for you.

> [!TIP]
>
> Errors mid-stream surface as `WebSocketError`. Reconnect with a fresh call
> rather than retrying on the same socket.

## Related

* [Realtime WebSocket guide](https://docs.fish.audio/features/realtime-streaming.md)
* [Errors & Retries](https://docs.fish.audio/developer-guide/sdk-guide/python/errors.md)


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.