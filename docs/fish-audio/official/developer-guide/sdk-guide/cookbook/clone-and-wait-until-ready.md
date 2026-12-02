> ## Documentation Index
> Fetch the complete documentation index at: https://docs.fish.audio/llms.txt
> Use this file to discover all available pages before exploring further.

# Clone a voice and wait until it is ready

> Create a persistent voice from a reference clip, poll until training finishes, then synthesize with it

A persistent voice is trained asynchronously: `voices.create()` returns immediately with a voice whose `state` is `created` or `training`. Before you can synthesize with it, you need to wait until its `state` becomes `trained`.

This recipe creates a voice from `reference.wav`, polls [`voices.get()`](https://docs.fish.audio/api-reference/sdk/python/resources#get) until training finishes (with a timeout), then synthesizes with `reference_id`.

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

Poll `voices.get(voice.id).state` on an interval, stopping when it reaches `trained` (or raising if it `failed` or the timeout elapses). Then pass the voice id as `reference_id` on `convert()`.

Install the Python SDK first: `pip install fish-audio-sdk`.

```python Synchronous theme={null}
import time

from fishaudio import FishAudio
from fishaudio.utils import save

client = FishAudio()

# 1. Create a persistent voice from a reference clip.
with open("reference.wav", "rb") as f:
    voice = client.voices.create(title="My Voice", voices=[f.read()])

# 2. Poll until the voice finishes training.
deadline = time.time() + 300  # 5-minute timeout
while voice.state != "trained":
    if voice.state == "failed":
        raise RuntimeError(f"Voice {voice.id} failed to train")
    if time.time() > deadline:
        raise TimeoutError(f"Voice {voice.id} not ready (state={voice.state})")
    time.sleep(5)
    voice = client.voices.get(voice.id)

# 3. Synthesize with the trained voice.
audio = client.tts.convert(
    text="My voice is ready to use.",
    reference_id=voice.id,
)
save(audio, "out.mp3")
```

```python Asynchronous theme={null}
import asyncio

from fishaudio import AsyncFishAudio
from fishaudio.utils import save


async def main():
    async with AsyncFishAudio() as client:
        # 1. Create a persistent voice from a reference clip.
        with open("reference.wav", "rb") as f:
            voice = await client.voices.create(title="My Voice", voices=[f.read()])

        # 2. Poll until the voice finishes training.
        deadline = asyncio.get_event_loop().time() + 300  # 5-minute timeout
        while voice.state != "trained":
            if voice.state == "failed":
                raise RuntimeError(f"Voice {voice.id} failed to train")
            if asyncio.get_event_loop().time() > deadline:
                raise TimeoutError(f"Voice {voice.id} not ready (state={voice.state})")
            await asyncio.sleep(5)
            voice = await client.voices.get(voice.id)

        # 3. Synthesize with the trained voice.
        audio = await client.tts.convert(
            text="My voice is ready to use.",
            reference_id=voice.id,
        )
    save(audio, "out.mp3")


asyncio.run(main())
```

```javascript JavaScript theme={null}
import { readFile, writeFile } from "fs/promises";

import { FishAudioClient } from "fish-audio";

const client = new FishAudioClient({ apiKey: process.env.FISH_API_KEY });

// 1. Create a persistent voice from a reference clip.
const sample = new File([await readFile("reference.wav")], "reference.wav");
let voice = await client.voices.ivc.create({
  title: "My Voice",
  visibility: "private",
  voices: [sample],
});

// 2. Poll until the voice finishes training.
const deadline = Date.now() + 300_000; // 5-minute timeout
while (voice.state !== "trained") {
  if (voice.state === "failed") {
    throw new Error(`Voice ${voice._id} failed to train`);
  }
  if (Date.now() > deadline) {
    throw new Error(`Voice ${voice._id} not ready (state=${voice.state})`);
  }
  await new Promise((resolve) => setTimeout(resolve, 5000));
  voice = await client.voices.get(voice._id);
}

// 3. Synthesize with the trained voice.
const stream = await client.textToSpeech.convert(
  { text: "My voice is ready to use.", reference_id: voice._id },
  "s2-pro",
);
const chunks = [];
for await (const chunk of stream) chunks.push(Buffer.from(chunk));
await writeFile("out.mp3", Buffer.concat(chunks));
```

A voice moves through `created` → `training` → `trained`, or ends in `failed`. Always handle `failed` and the timeout so a stuck voice cannot loop forever.

> [!TIP]
>
> Training a persistent voice takes time, so only create one when you will reuse the voice across many requests. For one-off synthesis, skip the wait entirely and pass a `ReferenceAudio` inline. See [Instant voice cloning](https://docs.fish.audio/developer-guide/sdk-guide/cookbook/instant-voice-cloning.md).

## Related

* [Instant voice cloning](https://docs.fish.audio/developer-guide/sdk-guide/cookbook/instant-voice-cloning.md)
* [Voice Cloning guide](https://docs.fish.audio/features/voice-cloning.md)
* [Voices API reference](https://docs.fish.audio/api-reference/sdk/python/resources.md#voices)


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.