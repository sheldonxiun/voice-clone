from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints

VoiceState = Literal["created", "training", "trained", "failed"]


class Voice(BaseModel):
    id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    state: VoiceState


class VoicesResponse(BaseModel):
    voices: list[Voice]
    warning: str | None = None


class TTSRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    voice_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]
