> ## Documentation Index
> Fetch the complete documentation index at: https://docs.fish.audio/llms.txt
> Use this file to discover all available pages before exploring further.

# Stream TTS to a file

> Generate long audio and write it to disk chunk-by-chunk, without buffering it all in memory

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

For long text, use [`stream()`](https://docs.fish.audio/api-reference/sdk/python/resources#stream) and write each chunk as it arrives instead of holding the whole file in memory.

Install the Python SDK first: `pip install fish-audio-sdk`.

```python Synchronous theme={null}
from fishaudio import FishAudio

client = FishAudio()

with open("output.mp3", "wb") as f:
    for chunk in client.tts.stream(text="A very long passage of text...", model="s2.1-pro-free"):
        f.write(chunk)
```

```python Asynchronous theme={null}
import asyncio
from fishaudio import AsyncFishAudio

async def main():
    async with AsyncFishAudio() as client:
        audio_stream = await client.tts.stream(text="A very long passage of text...", model="s2.1-pro-free")
        with open("output.mp3", "wb") as f:
            async for chunk in audio_stream:
                f.write(chunk)

asyncio.run(main())
```

```javascript JavaScript theme={null}
import { FishAudioClient } from "fish-audio";
import { createWriteStream } from "fs";

const client = new FishAudioClient({ apiKey: process.env.FISH_API_KEY });

// convert() returns a ReadableStream<Uint8Array>. Iterate it and write each
// chunk as it arrives, so you never hold the whole file in memory.
const stream = await client.textToSpeech.convert(
  { text: "A very long passage of text...", format: "mp3" },
  "s2.1-pro-free"
);

const file = createWriteStream("output.mp3");
for await (const chunk of stream) {
  file.write(Buffer.from(chunk));
}
file.end();
```

## Collect instead of iterate

If you just want the full bytes, call `.collect()`:

```python theme={null}
audio = client.tts.stream(text="Hello!", model="s2.1-pro-free").collect()  # -> bytes
```

> [!TIP]
>
> `convert()` already returns the complete audio as `bytes`. Reach for
> `stream()` when you want to start writing/forwarding bytes before generation
> finishes, or to avoid buffering large files.

## Related

* [Text-to-Speech guide](https://docs.fish.audio/features/text-to-speech.md)
* [Realtime: LLM tokens → speech](https://docs.fish.audio/developer-guide/sdk-guide/cookbook/realtime-llm-to-speech.md)


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.