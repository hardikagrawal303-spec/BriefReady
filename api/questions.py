"""Pure question-building logic with fixed fallback questions."""

import re

from api.models import DraftQuestion, Item, Priority, Question, Slot

_INTERNAL_ID_RE = re.compile(r"\b(?:item-\d+|missing-[a-z_]+)\b", re.IGNORECASE)

# Priority 1 = changes scope, cost, or date; 2 = shapes design/delivery; 3 = minor clarification.
FALLBACK_QUESTIONS: dict[Slot, tuple[str, Priority]] = {
    "goal": ("What is the main outcome you want this project to achieve?", 1),
    "pages": ("Which specific pages or screens should be included?", 1),
    "features": ("Which specific features or user actions are required?", 1),
    "content": (
        "Will you provide the text, images, and branding assets, or should we create them?",
        2,
    ),
    "design": (
        "Do you have brand guidelines, reference sites, or specific visual requirements?",
        2,
    ),
    "platform": (
        "Which platform or tech stack should this be built and hosted on?",
        1,
    ),
    "deadline": ("What is your target launch date or hard deadline?", 1),
    "budget": ("What is your budget or budget range for this project?", 1),
    "responsibilities": (
        "Who will handle approvals, hosting, domain setup, and ongoing maintenance?",
        2,
    ),
    "definition_of_done": (
        "How will we both confirm the project is complete and ready to launch?",
        2,
    ),
}


def _mentions_item_id(text: str, item_ids: set[str]) -> bool:
    if _INTERNAL_ID_RE.search(text):
        return True
    for item_id in item_ids:
        if not item_id:
            continue
        if re.search(rf"(?<!\w){re.escape(item_id)}(?!\w)", text, re.IGNORECASE):
            return True
    return False


def build_questions(
    items: list[Item], draft_questions: list[DraftQuestion]
) -> list[Question]:
    """Return one prioritised question for every unclear or missing item.

    Uses a model question only when it references an unclear/missing item with
    non-blank text, a valid priority (1, 2, or 3), and no internal item IDs in
    the question text. Otherwise falls back to a fixed slot-specific question.
    """
    all_item_ids = {item.id for item in items}
    needs_question = {
        item.id: item for item in items if item.label in ("unclear", "missing")
    }

    chosen: dict[str, Question] = {}
    for draft in draft_questions:
        if draft.item_id not in needs_question or draft.item_id in chosen:
            continue
        cleaned_text = draft.text.strip()
        if (
            not cleaned_text
            or draft.priority not in (1, 2, 3)
            or _mentions_item_id(cleaned_text, all_item_ids)
        ):
            continue
        chosen[draft.item_id] = Question(
            item_id=draft.item_id,
            text=cleaned_text,
            priority=draft.priority,
        )

    for item_id, item in needs_question.items():
        if item_id not in chosen:
            fallback_text, fallback_priority = FALLBACK_QUESTIONS[item.slot]
            chosen[item_id] = Question(
                item_id=item_id,
                text=fallback_text,
                priority=fallback_priority,
            )

    return sorted(chosen.values(), key=lambda q: q.priority)
