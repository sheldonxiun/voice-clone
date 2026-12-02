from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator

KNOWN_STATES = {"created", "training", "trained", "failed"}

VoiceState = str


class Voice(BaseModel):
    id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    state: str

    @field_validator("state")
    @classmethod
    def normalize_state(cls, v: str) -> str:
        return v if v in KNOWN_STATES else "created"


class VoicesResponse(BaseModel):
    voices: list[Voice]
    warning: str | None = None


class TTSRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    voice_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]
