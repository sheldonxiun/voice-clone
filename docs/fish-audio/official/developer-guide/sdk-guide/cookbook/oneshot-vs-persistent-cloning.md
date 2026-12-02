> ## Documentation Index
> Fetch the complete documentation index at: https://docs.fish.audio/llms.txt
> Use this file to discover all available pages before exploring further.

# One-shot vs persistent cloning: pick the right approach

> Choose between instant per-request cloning and a saved, reusable voice model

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

There are two ways to clone a voice. Pick by how often you'll reuse it:

* **One-shot (instant)**: pass a [`ReferenceAudio`](https://docs.fish.audio/api-reference/sdk/python/types#referenceaudio-objects) (raw bytes + exact transcript) on each `convert` call. Nothing is stored server-side; the clone lives only for that request.
* **Persistent**: call `voices.create` once to train a model, then reuse its id as `reference_id` on every request. No reference upload per call, and the same voice is shared across processes.

Start with one-shot. Below, a single reference clip is cloned inline:

Install the Python SDK first: `pip install fish-audio-sdk`.

```python Synchronous theme={null}
from fishaudio import FishAudio
from fishaudio.types import ReferenceAudio
from fishaudio.utils import save

client = FishAudio()

with open("reference.wav", "rb") as f:
    audio = client.tts.convert(
        text="This line is spoken in the cloned voice, no model required.",
        references=[ReferenceAudio(
            audio=f.read(),
            text="Exact transcript of what is said in reference.wav.",
        )],
        model="s2.1-pro-free",
    )

save(audio, "oneshot.mp3")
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
                text="This line is spoken in the cloned voice, no model required.",
                references=[ReferenceAudio(
                    audio=f.read(),
                    text="Exact transcript of what is said in reference.wav.",
                )],
                model="s2.1-pro-free",
            )
    save(audio, "oneshot.mp3")

asyncio.run(main())
```

```javascript JavaScript theme={null}
import { FishAudioClient } from "fish-audio";
import { readFile, writeFile } from "fs/promises";

const client = new FishAudioClient({ apiKey: process.env.FISH_API_KEY });

// One-shot: clone inline by sending the reference bytes + exact transcript.
// Nothing is stored server-side; the clone lives only for this request.
const reference = await readFile("reference.wav");

const stream = await client.textToSpeech.convert(
  {
    text: "This line is spoken in the cloned voice, no model required.",
    references: [
      {
        audio: new File([reference], "reference.wav"),
        text: "Exact transcript of what is said in reference.wav.",
      },
    ],
    format: "mp3",
  },
  "s2.1-pro-free"
);

const chunks = [];
for await (const chunk of stream) chunks.push(Buffer.from(chunk));
await writeFile("oneshot.mp3", Buffer.concat(chunks));
```

> [!TIP]
>
> One-shot re-sends the reference bytes on every request, so it's ideal for
> one-off or rarely-repeated voices. Once a voice is used more than a handful of
> times, switch to a persistent model to skip the per-call upload.

## Train a persistent voice once, reuse forever

Call [`voices.create`](https://docs.fish.audio/api-reference/sdk/python/resources#create) to train a model, then pass `voice.id` as `reference_id`. The same id works from any process and across SDK and REST.

```python theme={null}
with open("reference.wav", "rb") as f:
    voice = client.voices.create(title="My Narrator", voices=[f.read()])

# reuse the same id on every later request; no reference upload
audio = client.tts.convert(
    text="Reusing my saved voice across many requests.",
    reference_id=voice.id,
)
save(audio, "persistent.mp3")
```

Already have a trained voice id? Skip training and pass it directly:

```python theme={null}
audio = client.tts.convert(text="Hello again.", reference_id="<voice-id>", model="s2.1-pro-free")
```

## Which to choose

| | One-shot | Persistent |
| - | - | - |
| Setup | None | One `voices.create` call |
| Per request | Re-uploads reference bytes | Sends only `reference_id` |
| Stored server-side | No | Yes (manage with `voices.update` / `voices.delete`) |
| Best for | One-off or experimental clones | Voices reused many times or across services |

> [!TIP]
>
> For either path, give the reference 10–30 s of clean speech and make the
> transcript match the audio exactly (including punctuation) for the best prosody.

## Related

* [Instant voice cloning](https://docs.fish.audio/developer-guide/sdk-guide/cookbook/instant-voice-cloning.md)
* [Voice Cloning guide](https://docs.fish.audio/features/voice-cloning.md)
* [Manage voices](https://docs.fish.audio/features/manage-voices.md)


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.