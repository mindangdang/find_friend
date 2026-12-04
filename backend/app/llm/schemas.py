from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MAX_BODY_BYTES = 128 * 1024
MAX_MESSAGES = 63
MAX_MESSAGE_CHARS = 8192


class ChatMessage(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=MAX_MESSAGE_CHARS)

    @field_validator("content")
    @classmethod
    def require_text(cls, content: str) -> str:
        if not content.strip():
            raise ValueError("A message must contain text.")
        return content


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    messages: list[ChatMessage] = Field(min_length=1, max_length=MAX_MESSAGES)

    @model_validator(mode="after")
    def validate_turns(self) -> "ChatRequest":
        if len(self.messages) % 2 == 0 or any(
            message.role != ("assistant" if index % 2 else "user")
            for index, message in enumerate(self.messages)
        ):
            raise ValueError("User and assistant turns must alternate and end with a user turn.")
        return self
