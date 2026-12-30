"""Data models for BriefReady."""

from typing import Literal

from pydantic import BaseModel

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
