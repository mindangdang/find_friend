from datetime import datetime
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MAX_INTENT_BODY_BYTES = 4096
MAX_INTENT_TEXT_CHARS = 500
MAX_LABEL_CHARS = 60

Purpose = Literal["friend", "hobby", "companion", "conversation", "study", "regular"]
Method = Literal["offline"]
Frequency = Literal["once", "occasionally", "weekly", "several_weekly", "undecided"]
Combination = Literal["all", "any"]
Clarification = Literal["activities", "schedule", "details", "unsupported_method"]
Label = Annotated[str, Field(min_length=1, max_length=MAX_LABEL_CHARS)]
Identifier = Annotated[str, Field(min_length=1, max_length=120)]
LocalTime = Annotated[str, Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")]
Timestamp = Annotated[
    str,
    Field(pattern=r"^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$"),
]
Region = Annotated[str, Field(min_length=1, max_length=30, pattern=r"^[^\d@/\x00-\x1f]+$")]
DurationMinutes = Annotated[int, Field(ge=15, le=480)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class InterpretRequest(StrictModel):
    text: str = Field(min_length=1, max_length=MAX_INTENT_TEXT_CHARS)
    timezone: str = Field(default="Asia/Seoul", min_length=1, max_length=64)

    @field_validator("text")
    @classmethod
    def require_text(cls, text: str) -> str:
        if not text.strip():
            raise ValueError("An intent must contain text.")
        return text.strip()

    @field_validator("timezone")
    @classmethod
    def require_time_zone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError) as exc:
            raise ValueError("Use an IANA timezone name.") from exc
        return value


class CatalogActivity(BaseModel):
    model_config = ConfigDict(strict=True)

    id: Identifier
    label: Label
    aliases: list[Label] = Field(max_length=150)
    active: bool = True


class Catalog(BaseModel):
    model_config = ConfigDict(strict=True)

    activities: list[CatalogActivity] = Field(max_length=2000)


class ModelActivity(StrictModel):
    id: Identifier | None
    label: Label


class DateWindow(StrictModel):
    start: Timestamp
    end: Timestamp

    @model_validator(mode="after")
    def require_order(self) -> "DateWindow":
        if datetime.fromisoformat(self.start) >= datetime.fromisoformat(self.end):
            raise ValueError("The window must end after it starts.")
        return self


class WeeklyWindow(StrictModel):
    weekday: int = Field(ge=1, le=7)
    startTime: LocalTime
    endTime: LocalTime

    @model_validator(mode="after")
    def require_order(self) -> "WeeklyWindow":
        if self.startTime >= self.endTime:
            raise ValueError("The window must end after it starts.")
        return self


Window = DateWindow | WeeklyWindow


class ModelDraft(StrictModel):
    activities: list[ModelActivity] = Field(max_length=5)
    combination: Combination
    purpose: Purpose | None
    method: Method | None
    frequency: Frequency | None
    scheduleText: Annotated[str, Field(max_length=120)] | None
    availability: list[Window] = Field(max_length=6)
    region: Region | None
    durationMinutes: DurationMinutes | None
    clarification: Clarification | None


class KnownActivity(StrictModel):
    id: Identifier


class CustomActivity(StrictModel):
    label: str = Field(min_length=2, max_length=45)


class IntentDraft(StrictModel):
    activities: list[KnownActivity | CustomActivity] = Field(default_factory=list, max_length=5)
    combination: Combination = "all"
    purpose: Purpose | None = None
    method: Method | None = None
    frequency: Frequency | None = None
    timezone: str
    availability: list[Window] = Field(default_factory=list, max_length=6)
    region: Region | None = None
    durationMinutes: DurationMinutes | None = None
    clarification: str | None = None


class InterpretResponse(StrictModel):
    draft: IntentDraft
    source: Literal["model", "manual"]
