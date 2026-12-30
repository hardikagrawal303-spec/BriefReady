"""Unit tests for BriefReady Phase 1 models and trust-rule pure functions."""

import pytest
from pydantic import ValidationError

from api.models import CHECKLIST_SLOTS, TO_BE_CONFIRMED, Conflict, Item, Question
from api.rules import (
    ensure_slot_coverage,
    find_quote_match,
    is_negated_in_source,
    is_vague_only,
    missing_slots,
    normalize_text,
    verify_conflicts,
    verify_exclusions,
    verify_item,
    verify_items,
    verify_quote,
)


class TestNormalizeAndQuoteMatching:
    def test_normalize_text_collapses_whitespace_and_lowercases(self) -> None:
        assert normalize_text("  Hello\n\t  WORLD  ") == "hello world"

    def test_verify_quote_exact_case_and_whitespace(self) -> None:
        source = "We need a HOME\n   page and Contact   form."
        assert verify_quote("home page", source) is True
        assert verify_quote("Home\tpage", source) is True
        assert verify_quote("contact form", source) is True

    def test_whole_word_match_rejects_partial_word(self) -> None:
        assert verify_quote("app", "I am so happy with our site.") is False
        assert verify_quote("app", "We want an apple theme.") is False
        assert verify_quote("app", "Build a webapp.") is False
        assert verify_quote("app", "Build a web app.") is True
        assert verify_quote("app", "(app) launch") is True

    def test_quote_minimum_length_two_characters(self) -> None:
        source = "A 5-page AI website with a blog."
        assert find_quote_match("a", source) is None
        assert find_quote_match("  a  ", source) is None
        assert find_quote_match("5", source) is None
        assert find_quote_match("", source) is None
        assert find_quote_match("   ", source) is None
        assert find_quote_match(None, source) is None
        assert verify_quote("5-", source) is False
        assert verify_quote("AI", source) is True

    def test_find_quote_match_returns_original_source_span(self) -> None:
        source = "Budget is   $5,000   total."
        span = find_quote_match("$5,000 total", source)
        assert span is not None
        start, end = span
        assert source[start:end] == "$5,000   total"


class TestConfirmedTextAndMissingQuotes:
    def test_confirmed_item_text_replaced_with_matched_words(self) -> None:
        source = "Need a 5-page website with Home, About, and Contact."
        item = Item(
            id="i1",
            slot="pages",
            text="5-page website plus blog and checkout",
            label="confirmed",
            quote="5-page website",
            source="request",
        )
        result = verify_item(item, source)
        assert result.label == "confirmed"
        assert result.quote == "5-page website"
        assert result.text == "5-page website"

    def test_confirmed_preserves_source_casing_in_text_and_quote(self) -> None:
        source = "Launch date: 15 March 2027."
        item = Item(
            id="i2",
            slot="deadline",
            text="Hard deadline of 15 March 2027 guaranteed",
            label="confirmed",
            quote="15 march 2027",
            source="request",
        )
        result = verify_item(item, source)
        assert result.label == "confirmed"
        assert result.text == "15 March 2027"
        assert result.quote == "15 March 2027"

    @pytest.mark.parametrize("bad_quote", [None, "", "a", "app", "nonexistent phrase"])
    def test_confirmed_with_missing_or_failed_quote_becomes_to_be_confirmed(
        self, bad_quote: str | None
    ) -> None:
        source = "We are happy to discuss later."
        item = Item(
            id="i3",
            slot="features",
            text="Model invented feature claim",
            label="confirmed",
            quote=bad_quote,
            source="request",
        )
        result = verify_item(item, source)
        assert result.label == "unclear"
        assert result.quote is None
        assert result.text == TO_BE_CONFIRMED

    @pytest.mark.parametrize("bad_quote", [None, "", "a", "app", "not in text"])
    def test_unclear_with_missing_or_failed_quote_becomes_to_be_confirmed(
        self, bad_quote: str | None
    ) -> None:
        source = "We are happy to discuss later."
        item = Item(
            id="i4",
            slot="budget",
            text="Probably around $10k",
            label="unclear",
            quote=bad_quote,
            source="request",
        )
        result = verify_item(item, source)
        assert result.label == "unclear"
        assert result.quote is None
        assert result.text == TO_BE_CONFIRMED

    def test_unclear_with_verified_quote_keeps_quote(self) -> None:
        source = "Budget might be flexible around spring."
        item = Item(
            id="i5",
            slot="budget",
            text="Budget is flexible and unconfirmed",
            label="unclear",
            quote="flexible around spring",
            source="request",
        )
        result = verify_item(item, source)
        assert result.label == "unclear"
        assert result.quote == "flexible around spring"
        assert result.text == "Budget is flexible and unconfirmed"

    def test_missing_item_clears_quote_and_sets_to_be_confirmed(self) -> None:
        item = Item(
            id="i6",
            slot="content",
            text="Something invented",
            label="missing",
            quote="should be removed",
            source="request",
        )
        result = verify_item(item, "No content mentioned.")
        assert result.label == "missing"
        assert result.quote is None
        assert result.text == TO_BE_CONFIRMED

    def test_user_source_never_has_client_quote_or_confirmed_label(self) -> None:
        source = "5-page marketing website."
        item = Item(
            id="u1",
            slot="pages",
            text="Added 6th FAQ page",
            label="confirmed",
            quote="5-page marketing website",
            source="user",
        )
        result = verify_item(item, source)
        assert result.label == "unclear"
        assert result.quote is None
        assert result.text == "Added 6th FAQ page"


class TestVagueTermRule:
    @pytest.mark.parametrize(
        "text",
        [
            "modern",
            "simple website",
            "a modern design",
            "ASAP",
            "as soon as possible",
            "soon",
            "nice and clean",
            "user friendly",
            "user-friendly app",
            "quick turnaround",
        ],
    )
    def test_is_vague_only_true_when_vague_term_only(self, text: str) -> None:
        assert is_vague_only(text) is True

    @pytest.mark.parametrize(
        "text",
        [
            "website",
            "app",
            "a website",
            "page",
            "",
            "   ",
            "modern 5-page marketing site with Home, About, Services, Blog, Contact",
            "Launch by 15 March",
            "Budget is $5,000",
        ],
    )
    def test_is_vague_only_false_without_vague_term_or_with_concrete_details(
        self, text: str
    ) -> None:
        assert is_vague_only(text) is False

    def test_confirmed_vague_item_downgraded_with_verified_quote(self) -> None:
        source = "We need a simple website ASAP."
        item = Item(
            id="v1",
            slot="deadline",
            text="Urgent launch this week",
            label="confirmed",
            quote="ASAP",
            source="request",
        )
        result = verify_item(item, source)
        assert result.label == "unclear"
        assert result.quote == "ASAP"
        assert result.text == "ASAP"

    def test_non_vague_noun_alone_not_downgraded_as_vague(self) -> None:
        source = "Build a website for our bakery."
        item = Item(
            id="v2",
            slot="platform",
            text="website",
            label="confirmed",
            quote="website",
            source="request",
        )
        result = verify_item(item, source)
        assert result.label == "confirmed"
        assert result.quote == "website"
        assert result.text == "website"


class TestNegationRule:
    @pytest.mark.parametrize(
        "source,quote",
        [
            ("No login needed.", "login"),
            ("No login needed.", "No login needed"),
            ("Build a site without login.", "login"),
            ("We do not need payments.", "payments"),
            ("We don't need a blog.", "blog"),
            ("We don’t need a blog.", "blog"),
            ("Add a gallery, not a dashboard.", "dashboard"),
            ("Login is not required.", "Login"),
            ("No login or signup.", "signup"),
            ("We don't want a blog.", "blog"),
            ("We never need payments.", "payments"),
            ("The site doesn't need login.", "login"),
            ("No login, payments or chat.", "payments"),
            ("No login, payments or chat.", "chat"),
        ],
    )
    def test_negated_quote_cannot_be_confirmed(self, source: str, quote: str) -> None:
        span = find_quote_match(quote, source)
        assert span is not None
        assert is_negated_in_source(source, span[0], span[1]) is True

        item = Item(
            id="n1",
            slot="features",
            text=f"Add {quote}",
            label="confirmed",
            quote=quote,
            source="request",
        )
        result = verify_item(item, source)
        assert result.label == "unclear"
        assert result.quote == source[span[0] : span[1]]
        assert result.text == source[span[0] : span[1]]

    @pytest.mark.parametrize(
        "source,quote",
        [
            ("No more than 5 pages.", "5 pages"),
            ("Not only a gallery but also a blog.", "gallery"),
            ("Not only a gallery but also a blog.", "blog"),
            ("No login, add a gallery.", "gallery"),
        ],
    )
    def test_non_negating_phrases_allow_confirmed(
        self, source: str, quote: str
    ) -> None:
        span = find_quote_match(quote, source)
        assert span is not None
        assert is_negated_in_source(source, span[0], span[1]) is False

        item = Item(
            id="n-pos",
            slot="features",
            text=f"Include {quote}",
            label="confirmed",
            quote=quote,
            source="request",
        )
        result = verify_item(item, source)
        assert result.label == "confirmed"
        assert result.quote == source[span[0] : span[1]]
        assert result.text == source[span[0] : span[1]]

    def test_no_login_but_add_a_gallery_allows_gallery(self) -> None:
        source = "No login, but add a gallery"
        login_item = Item(
            id="n2",
            slot="features",
            text="User login",
            label="confirmed",
            quote="login",
            source="request",
        )
        gallery_item = Item(
            id="n3",
            slot="features",
            text="Photo gallery with lightbox",
            label="confirmed",
            quote="gallery",
            source="request",
        )

        verified_login = verify_item(login_item, source)
        verified_gallery = verify_item(gallery_item, source)

        assert verified_login.label == "unclear"
        assert verified_login.quote == "login"
        assert verified_login.text == "login"

        assert verified_gallery.label == "confirmed"
        assert verified_gallery.quote == "gallery"
        assert verified_gallery.text == "gallery"

    @pytest.mark.parametrize(
        "source,quote",
        [
            ("No login but add a gallery", "gallery"),
            ("No login, add a gallery", "gallery"),
            ("Build a 5-page site without login", "5-page site"),
            ("We want a gallery with no login", "gallery"),
            ("Add a gallery not a blog", "gallery"),
            ("Clients know more about the menu", "know more"),
        ],
    )
    def test_unrelated_negation_does_not_block_positive_quote(
        self, source: str, quote: str
    ) -> None:
        span = find_quote_match(quote, source)
        assert span is not None
        assert is_negated_in_source(source, span[0], span[1]) is False


class TestConflicts:
    def test_keeps_only_conflicts_where_both_quotes_verify(self) -> None:
        source = "Launch in May. We need it by June 15."
        conflicts = [
            Conflict(
                quote_a="Launch in May",
                quote_b="by June 15",
                explanation="Two different launch dates.",
            ),
            Conflict(
                quote_a="Launch in May",
                quote_b="by July 1",
                explanation="One fabricated quote.",
            ),
            Conflict(
                quote_a="a",
                quote_b="by June 15",
                explanation="One quote too short.",
            ),
        ]
        kept = verify_conflicts(conflicts, source)
        assert len(kept) == 1
        assert kept[0].quote_a == "Launch in May"
        assert kept[0].quote_b == "by June 15"


class TestExclusions:
    def test_keeps_only_verified_negated_exclusions_with_exact_source_words(self) -> None:
        source = (
            "No more than 5 pages. We need a gallery. "
            "No login, no payments. We don't want a blog."
        )
        exclusions = verify_exclusions(
            [
                "no login",  # different case — exact source casing preserved
                "NO LOGIN",  # duplicate after normalization
                "no payments",
                "don't want a blog",
                "login",  # missing negation word -> rejected
                "No more than 5 pages",  # non-negating idiom -> rejected
                "no chat",  # not in source -> rejected
                "a",  # too short -> rejected
            ],
            source,
        )
        assert [(e.text, e.quote) for e in exclusions] == [
            ("No login", "No login"),
            ("no payments", "no payments"),
            ("don't want a blog", "don't want a blog"),
        ]


class TestSlotCoverageAndModels:
    def test_empty_items_returns_all_ten_missing_slots(self) -> None:
        assert missing_slots([]) == list(CHECKLIST_SLOTS)
        covered = ensure_slot_coverage([])
        assert len(covered) == 10
        assert [item.slot for item in covered] == list(CHECKLIST_SLOTS)
        assert all(
            item.label == "missing"
            and item.quote is None
            and item.text == TO_BE_CONFIRMED
            for item in covered
        )

    def test_partial_coverage_does_not_duplicate_missing_slots(self) -> None:
        items = [
            Item(
                id="p1",
                slot="goal",
                text="Increase bookings",
                label="confirmed",
                quote="Increase bookings",
                source="request",
            ),
            Item(
                id="m1",
                slot="budget",
                text=TO_BE_CONFIRMED,
                label="missing",
                quote=None,
                source="request",
            ),
        ]
        assert "goal" not in missing_slots(items)
        assert "budget" in missing_slots(items)

        covered = ensure_slot_coverage(items)
        budget_items = [item for item in covered if item.slot == "budget"]
        assert len(budget_items) == 1
        assert len(covered) == 10

    def test_verify_items_does_not_mutate_input(self) -> None:
        source = "Increase bookings by 20%."
        original = Item(
            id="p1",
            slot="goal",
            text="Extra model claim",
            label="confirmed",
            quote="Increase bookings",
            source="request",
        )
        items = [original]
        result = verify_items(items, source)
        assert len(items) == 1
        assert original.text == "Extra model claim"
        assert result[0].text == "Increase bookings"
        assert len(result) == 10

    def test_model_validation_rejects_invalid_literals(self) -> None:
        with pytest.raises(ValidationError):
            Item(
                id="bad1",
                slot="invalid_slot",  # type: ignore[arg-type]
                text="x",
                label="confirmed",
            )
        with pytest.raises(ValidationError):
            Item(
                id="bad2",
                slot="goal",
                text="x",
                label="maybe",  # type: ignore[arg-type]
            )
        with pytest.raises(ValidationError):
            Item(
                id="bad3",
                slot="goal",
                text="x",
                label="confirmed",
                source="email",  # type: ignore[arg-type]
            )
        with pytest.raises(ValidationError):
            Question(item_id="i1", text="When?", priority=4)  # type: ignore[arg-type]
