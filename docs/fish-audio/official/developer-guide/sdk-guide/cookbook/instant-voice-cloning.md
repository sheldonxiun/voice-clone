> ## Documentation Index
> Fetch the complete documentation index at: https://docs.fish.audio/llms.txt
> Use this file to discover all available pages before exploring further.

# Instant voice cloning

> Clone a voice on the fly from a short reference clip, with no model to manage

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

Pass a [`ReferenceAudio`](https://docs.fish.audio/api-reference/sdk/python/types#referenceaudio-objects) (raw audio bytes + an exact transcript) on the `convert` call. Nothing is saved server-side; the clone applies to that request only.

Install the Python SDK first: `pip install fish-audio-sdk`.

```python Synchronous theme={null}
from fishaudio import FishAudio
from fishaudio.types import ReferenceAudio
from fishaudio.utils import save

client = FishAudio()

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

```python Asynchronous theme={null}
import asyncio
from fishaudio import AsyncFishAudio
from fishaudio.types import ReferenceAudio
from fishaudio.utils import save

async def main():
    async with AsyncFishAudio() as client:
        with open("reference.wav", "rb") as f:
            audio = await client.tts.convert(
                text="This sentence is spoken in the cloned voice.",
                references=[ReferenceAudio(
                    audio=f.read(),
                    text="Exact transcript of what is said in reference.wav.",
                )],
                model="s2.1-pro-free",
            )
    save(audio, "cloned.mp3")

asyncio.run(main())
```

```javascript JavaScript theme={null}
import { FishAudioClient } from "fish-audio";
import { readFile, writeFile } from "fs/promises";

const client = new FishAudioClient({ apiKey: process.env.FISH_API_KEY });

const reference = new File(
  [await readFile("reference.wav")],
  "reference.wav",
);

const stream = await client.textToSpeech.convert(
  {
    text: "This sentence is spoken in the cloned voice.",
    references: [
      {
        audio: reference,
        text: "Exact transcript of what is said in reference.wav.",
      },
    ],
    format: "mp3",
  },
  "s2.1-pro-free",
);

const chunks = [];
for await (const chunk of stream) chunks.push(Buffer.from(chunk));

await writeFile("cloned.mp3", Buffer.concat(chunks));
```

> [!TIP]
>
> Use 10–30 s of clean speech, and make `text` match the audio exactly
> (including punctuation) for the best prosody.

## Reuse a voice across many requests

If you'll use the voice repeatedly, create a persistent model once and pass its id as `reference_id`. See the [Voice Cloning guide](https://docs.fish.audio/features/voice-cloning.md).

```python theme={null}
with open("sample.wav", "rb") as f:
    voice = client.voices.create(title="My Voice", voices=[f.read()])

audio = client.tts.convert(text="Reusing my saved voice.", reference_id=voice.id)
```

## Related

* [Voice Cloning guide](https://docs.fish.audio/features/voice-cloning.md)
* [Stream TTS to a file](https://docs.fish.audio/developer-guide/sdk-guide/cookbook/streaming-to-file.md)


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.