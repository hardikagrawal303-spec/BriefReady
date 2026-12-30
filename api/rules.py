"""Pure trust-rule functions: quote verification, negation, vague terms, and slot coverage."""

import re

from api.models import CHECKLIST_SLOTS, TO_BE_CONFIRMED, Conflict, Exclusion, Item, Slot

MIN_QUOTE_LENGTH = 2

VAGUE_PHRASES: tuple[str, ...] = (
    "as soon as possible",
    "user friendly",
    "user-friendly",
    "mobile friendly",
    "mobile-friendly",
    "easy to use",
    "quick turnaround",
)

VAGUE_TERMS: frozenset[str] = frozenset(
    {
        "modern",
        "simple",
        "clean",
        "sleek",
        "minimal",
        "minimalist",
        "nice",
        "good",
        "great",
        "best",
        "professional",
        "polished",
        "intuitive",
        "easy",
        "fast",
        "quick",
        "quickly",
        "asap",
        "soon",
        "urgent",
        "urgently",
        "flexible",
        "eventually",
        "later",
        "tbd",
        "fresh",
        "attractive",
        "cool",
        "awesome",
        "smooth",
        "trendy",
        "contemporary",
        "stylish",
    }
)

FILLER_WORDS: frozenset[str] = frozenset(
    {
        "a",
        "an",
        "the",
        "very",
        "really",
        "super",
        "quite",
        "fairly",
        "just",
        "should",
        "be",
        "is",
        "are",
        "was",
        "were",
        "will",
        "would",
        "can",
        "could",
        "must",
        "need",
        "needs",
        "needed",
        "want",
        "wants",
        "wanted",
        "we",
        "i",
        "it",
        "this",
        "that",
        "they",
        "you",
        "to",
        "for",
        "of",
        "in",
        "on",
        "with",
        "and",
        "or",
        "but",
        "as",
        "make",
        "build",
        "create",
        "have",
        "get",
        "keep",
        "look",
        "looks",
        "feel",
        "feels",
        "site",
        "website",
        "web",
        "app",
        "application",
        "page",
        "pages",
        "design",
        "style",
        "ui",
        "ux",
        "layout",
        "thing",
        "something",
        "stuff",
        "overall",
        "please",
        "like",
        "more",
        "less",
        "bit",
        "little",
        "possible",
        "so",
        "too",
        "also",
        "all",
    }
)

_WHITESPACE_RE = re.compile(r"\s+")
_TOKEN_RE = re.compile(r"[a-z0-9]+(?:'[a-z0-9]+)?")
_HARD_BOUNDARY_RE = re.compile(
    r"[.!?;:\n\r()\[\]—–]|\b(?:but|however|although|though|yet|except|instead|rather|whereas)\b",
    re.IGNORECASE,
)
_CLAUSE_END_RE = re.compile(
    r"[.!?;:\n\r()\[\]—–,]|\b(?:but|however|although|though|yet|except|instead|rather|whereas)\b",
    re.IGNORECASE,
)
_POSITIVE_CLAUSE_START_RE = re.compile(
    r"^\s*(?:please|just|only|actually|add|include|build|create|make|keep|show|have|support|allow|focus|we|i|you|they|it|there|let['’]?s|lets)\b",
    re.IGNORECASE,
)
_NON_NEGATING_PREFIX_RE = re.compile(
    r"\b(?:no\s+more\s+than|not\s+only)\b",
    re.IGNORECASE,
)
_NEGATION_RE = re.compile(
    r"\b(?:no|not|without|never|neither|nor|cannot|don['’]?t|doesn['’]?t|didn['’]?t|won['’]?t|can['’]?t|shouldn['’]?t|wouldn['’]?t)\b",
    re.IGNORECASE,
)
_LEADING_NEGATION_RE = re.compile(
    r"^\s*(?:no|not|without|never|neither|nor|cannot|don['’]?t|doesn['’]?t|didn['’]?t|won['’]?t|can['’]?t|shouldn['’]?t|wouldn['’]?t)\b",
    re.IGNORECASE,
)
_POST_NEGATION_RE = re.compile(
    r"^\s+(?:(?:is|are|was|were|will\s+be|be)\s+)?not\s+(?:needed|required|necessary|wanted|included)\b",
    re.IGNORECASE,
)


def normalize_text(text: str) -> str:
    """Trim, collapse whitespace to single spaces, and lowercase."""
    return _WHITESPACE_RE.sub(" ", text.strip()).lower()


def find_quote_match(quote: str | None, source_text: str) -> tuple[int, int] | None:
    """Return (start, end) offsets of a whole-word quote match in source_text.

    Only case and whitespace may differ. Quotes shorter than 2 characters
    (after collapsing whitespace) never match.
    """
    if not quote or not source_text:
        return None

    collapsed = _WHITESPACE_RE.sub(" ", quote.strip())
    if len(collapsed) < MIN_QUOTE_LENGTH:
        return None

    tokens = collapsed.split(" ")
    core_pattern = r"\s+".join(re.escape(token) for token in tokens)
    pattern = re.compile(rf"(?<!\w){core_pattern}(?!\w)", re.IGNORECASE)
    match = pattern.search(source_text)
    if match is None:
        return None
    return (match.start(), match.end())


def verify_quote(quote: str | None, source_text: str) -> bool:
    """Return True if quote matches whole words (>= 2 chars) in source_text."""
    return find_quote_match(quote, source_text) is not None


def is_negated_in_source(source_text: str, start: int, end: int) -> bool:
    """Return True if a negation word governs the quoted span in the same clause.

    Hard punctuation and contrast words ('but', 'however', etc.) always start a
    new clause. Commas keep negation active for noun lists ('No login, payments
    or chat') unless the text right after the comma clearly starts a new clause
    ('No login, add a gallery'). Non-negating phrases ('no more than', 'not
    only') are ignored.
    """
    clause_start = 0
    for boundary in _HARD_BOUNDARY_RE.finditer(source_text, 0, start):
        clause_start = boundary.end()

    # Walk commas right-to-left: reset clause_start only on a clear new clause.
    comma_positions = [
        idx for idx in range(clause_start, start) if source_text[idx] == ","
    ]
    for comma_idx in reversed(comma_positions):
        if _POSITIVE_CLAUSE_START_RE.match(source_text[comma_idx + 1 :]):
            clause_start = comma_idx + 1
            break

    clause_end = len(source_text)
    next_boundary = _CLAUSE_END_RE.search(source_text, end)
    if next_boundary is not None:
        clause_end = next_boundary.start()

    prefix = _NON_NEGATING_PREFIX_RE.sub(" ", source_text[clause_start:start])
    matched = _NON_NEGATING_PREFIX_RE.sub(" ", source_text[start:end])
    suffix = source_text[end:clause_end]

    if _NEGATION_RE.search(prefix):
        return True
    if _LEADING_NEGATION_RE.search(matched):
        return True
    if _POST_NEGATION_RE.search(suffix):
        return True
    return False


def is_vague_only(text: str) -> bool:
    """Return True only when text has at least one vague term and no concrete terms."""
    normalized = normalize_text(text)
    if not normalized:
        return False

    found_vague = False
    remaining = normalized

    for phrase in VAGUE_PHRASES:
        pattern = re.compile(rf"(?<!\w){re.escape(phrase)}(?!\w)")
        if pattern.search(remaining):
            found_vague = True
            remaining = pattern.sub(" ", remaining)

    tokens = _TOKEN_RE.findall(remaining)
    for token in tokens:
        if token in VAGUE_TERMS:
            found_vague = True
        elif token not in FILLER_WORDS:
            return False

    return found_vague


def verify_item(item: Item, source_text: str) -> Item:
    """Apply quote, vague-term, negation, and user-edit trust rules to one item."""
    if item.source == "user":
        new_label = "unclear" if item.label == "confirmed" else item.label
        return item.model_copy(update={"label": new_label, "quote": None})

    if item.label == "missing":
        return item.model_copy(update={"quote": None, "text": TO_BE_CONFIRMED})

    match = find_quote_match(item.quote, source_text)
    if match is None:
        return item.model_copy(
            update={"label": "unclear", "quote": None, "text": TO_BE_CONFIRMED}
        )

    start, end = match
    matched_text = source_text[start:end]

    if item.label == "confirmed":
        if is_vague_only(matched_text) or is_negated_in_source(source_text, start, end):
            return item.model_copy(
                update={"label": "unclear", "quote": matched_text, "text": matched_text}
            )
        return item.model_copy(
            update={"label": "confirmed", "quote": matched_text, "text": matched_text}
        )

    # item.label == "unclear" with a verified quote
    return item.model_copy(update={"label": "unclear", "quote": matched_text})


def verify_conflicts(conflicts: list[Conflict], source_text: str) -> list[Conflict]:
    """Keep only conflicts where both quotes verify in source_text."""
    return [
        conflict
        for conflict in conflicts
        if verify_quote(conflict.quote_a, source_text)
        and verify_quote(conflict.quote_b, source_text)
    ]


def verify_exclusions(quotes: list[str], source_text: str) -> list[Exclusion]:
    """Keep only exclusions with a verified quote that includes a negation word.

    Both text and quote are set to the client's exact matched words from
    source_text. Duplicates (ignoring case and whitespace) are removed.
    """
    result: list[Exclusion] = []
    seen: set[str] = set()

    for candidate in quotes:
        match = find_quote_match(candidate, source_text)
        if match is None:
            continue
        start, end = match
        matched_text = source_text[start:end]
        cleaned = _NON_NEGATING_PREFIX_RE.sub(" ", matched_text)
        if not _NEGATION_RE.search(cleaned):
            continue
        key = normalize_text(matched_text)
        if key in seen:
            continue
        seen.add(key)
        result.append(Exclusion(text=matched_text, quote=matched_text))

    return result


def missing_slots(items: list[Item]) -> list[Slot]:
    """Return checklist slots that have no non-missing item mapped."""
    covered = {item.slot for item in items if item.label != "missing"}
    return [slot for slot in CHECKLIST_SLOTS if slot not in covered]


def ensure_slot_coverage(items: list[Item]) -> list[Item]:
    """Return items with a 'missing' placeholder added for each uncovered slot."""
    result = list(items)
    present_slots = {item.slot for item in result}
    for slot in missing_slots(result):
        if slot not in present_slots:
            result.append(
                Item(
                    id=f"missing-{slot}",
                    slot=slot,
                    text=TO_BE_CONFIRMED,
                    label="missing",
                    quote=None,
                    source="request",
                )
            )
    return result


def verify_items(items: list[Item], source_text: str) -> list[Item]:
    """Verify all items against source_text and ensure every checklist slot is covered."""
    verified = [verify_item(item, source_text) for item in items]
    return ensure_slot_coverage(verified)
