"""Data models for BriefReady."""

from typing import Literal

from pydantic import BaseModel, Field

MAX_REQUEST_CHARS = 5000

Slot = Literal[
    "goal",
    "pages",
    "features",
    "content",
    "design",
    "platform",
    "deadline",
    "budget",
    "responsibilities",
    "definition_of_done",
]

CHECKLIST_SLOTS: tuple[Slot, ...] = (
    "goal",
    "pages",
    "features",
    "content",
    "design",
    "platform",
    "deadline",
    "budget",
    "responsibilities",
    "definition_of_done",
)

Label = Literal["confirmed", "unclear", "missing"]
Source = Literal["request", "reply", "user"]
Priority = Literal[1, 2, 3]

TO_BE_CONFIRMED = "To be confirmed"


class Item(BaseModel):
    id: str
    slot: Slot
    text: str
    label: Label
    quote: str | None = None
    source: Source = "request"


class Question(BaseModel):
    item_id: str
    text: str
    priority: Priority


class Conflict(BaseModel):
    quote_a: str
    quote_b: str
    explanation: str


class Exclusion(BaseModel):
    text: str
    quote: str


class AnalyseRequest(BaseModel):
    text: str = Field(max_length=MAX_REQUEST_CHARS)


class DraftItem(BaseModel):
    id: str
    slot: Slot
    text: str
    label: Label
    quote: str | None = None


class DraftExclusion(BaseModel):
    quote: str


class DraftQuestion(BaseModel):
    item_id: str
    text: str
    priority: Priority


class LlmDraft(BaseModel):
    items: list[DraftItem] = Field(default_factory=list)
    exclusions: list[DraftExclusion] = Field(default_factory=list)
    questions: list[DraftQuestion] = Field(default_factory=list)


class AnalyseResponse(BaseModel):
    items: list[Item]
    exclusions: list[Exclusion] = Field(default_factory=list)
    questions: list[Question]
