"""Tests for FastAPI POST /api/analyse, question fallbacks, and Gemini error handling."""

from pathlib import Path
import logging
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from api.llm import (
    LLMBadOutputError,
    LLMConfigError,
    LLMQuotaError,
    LLMTimeoutError,
    LLMUpstreamError,
    call_gemini_for_brief,
)
from api.main import SlidingWindowRateLimiter, create_app
from api.models import (
    CHECKLIST_SLOTS,
    MAX_REQUEST_CHARS,
    TO_BE_CONFIRMED,
    DraftExclusion,
    DraftItem,
    DraftQuestion,
    Item,
    LlmDraft,
)
from api.questions import FALLBACK_QUESTIONS, build_questions


def _make_client(llm_fn) -> TestClient:
    app = create_app()
    app.state.llm_callable = llm_fn
    return TestClient(app)


class TestBuildQuestions:
    def test_uses_valid_model_question_and_fallbacks_for_rest(self) -> None:
        items = [
            Item(
                id="i1",
                slot="pages",
                text="menu page",
                label="confirmed",
                quote="menu page",
                source="request",
            ),
            Item(
                id="i2",
                slot="deadline",
                text="ASAP",
                label="unclear",
                quote="ASAP",
                source="request",
            ),
            Item(
                id="missing-budget",
                slot="budget",
                text=TO_BE_CONFIRMED,
                label="missing",
                quote=None,
                source="request",
            ),
        ]
        draft_questions = [
            DraftQuestion(
                item_id="i1",
                text="Should not ask about confirmed item",
                priority=1,
            ),
            DraftQuestion(
                item_id="i2",
                text="Which exact date do you need to launch?",
                priority=1,
            ),
            DraftQuestion(
                item_id="unknown-id",
                text="Orphan question",
                priority=3,
            ),
        ]
        questions = build_questions(items, draft_questions)
        by_id = {q.item_id: q for q in questions}
        assert set(by_id.keys()) == {"i2", "missing-budget"}
        assert by_id["i2"].text == "Which exact date do you need to launch?"
        assert by_id["i2"].priority == 1
        assert by_id["missing-budget"].text == FALLBACK_QUESTIONS["budget"][0]
        assert by_id["missing-budget"].priority == FALLBACK_QUESTIONS["budget"][1]

    def test_blank_model_question_uses_fallback(self) -> None:
        items = [
            Item(
                id="u1",
                slot="design",
                text="modern",
                label="unclear",
                quote="modern",
                source="request",
            )
        ]
        draft_questions = [
            DraftQuestion(item_id="u1", text="   ", priority=2),
        ]
        questions = build_questions(items, draft_questions)
        assert len(questions) == 1
        assert questions[0].text == FALLBACK_QUESTIONS["design"][0]
        assert questions[0].priority == FALLBACK_QUESTIONS["design"][1]

    def test_questions_mentioning_item_ids_use_fallback(self) -> None:
        items = [
            Item(
                id="item-5",
                slot="deadline",
                text="ASAP",
                label="unclear",
                quote="ASAP",
                source="request",
            ),
            Item(
                id="missing-budget",
                slot="budget",
                text=TO_BE_CONFIRMED,
                label="missing",
            ),
            Item(
                id="feat_custom",
                slot="design",
                text="modern",
                label="unclear",
                quote="modern",
                source="request",
            ),
        ]
        draft_questions = [
            DraftQuestion(
                item_id="item-5",
                text="What date does 'ASAP' mean for item-5?",
                priority=1,
            ),
            DraftQuestion(
                item_id="missing-budget",
                text="Can you clarify missing-budget?",
                priority=1,
            ),
            DraftQuestion(
                item_id="feat_custom",
                text="What style do you want for feat_custom?",
                priority=2,
            ),
        ]
        questions = build_questions(items, draft_questions)
        by_id = {q.item_id: q for q in questions}
        assert by_id["item-5"].text == FALLBACK_QUESTIONS["deadline"][0]
        assert by_id["missing-budget"].text == FALLBACK_QUESTIONS["budget"][0]
        assert by_id["feat_custom"].text == FALLBACK_QUESTIONS["design"][0]

    def test_questions_sorted_by_priority_ascending(self) -> None:
        items = [
            Item(
                id="m-content",
                slot="content",
                text=TO_BE_CONFIRMED,
                label="missing",
            ),
            Item(
                id="m-budget",
                slot="budget",
                text=TO_BE_CONFIRMED,
                label="missing",
            ),
        ]
        questions = build_questions(
            items,
            [
                DraftQuestion(item_id="m-content", text="Who writes copy?", priority=3),
                DraftQuestion(item_id="m-budget", text="What is budget?", priority=1),
            ],
        )
        assert [q.priority for q in questions] == [1, 3]


class TestAnalyseEndpoint:
    def test_verifies_model_output_and_covers_all_slots(self) -> None:
        request_text = (
            "Build a modern website for my bakery with a menu page and contact form. "
            "No login. Need it ASAP."
        )

        def fake_llm(_: str) -> LlmDraft:
            return LlmDraft(
                items=[
                    DraftItem(
                        id="i1",
                        slot="pages",
                        text="menu page plus extra blog invented by model",
                        label="confirmed",
                        quote="menu page",
                    ),
                    DraftItem(
                        id="i2",
                        slot="features",
                        text="contact form",
                        label="confirmed",
                        quote="contact form",
                    ),
                    DraftItem(
                        id="i3",
                        slot="design",
                        text="modern",
                        label="confirmed",
                        quote="modern",
                    ),
                    DraftItem(
                        id="i4",
                        slot="features",
                        text="User login",
                        label="confirmed",
                        quote="login",
                    ),
                    DraftItem(
                        id="i5",
                        slot="deadline",
                        text="ASAP",
                        label="confirmed",
                        quote="ASAP",
                    ),
                    DraftItem(
                        id="i6",
                        slot="budget",
                        text="$50,000 fabricated",
                        label="confirmed",
                        quote="$50,000",
                    ),
                ],
                exclusions=[
                    DraftExclusion(quote="no login"),
                    DraftExclusion(quote="contact form"),  # no negation -> dropped
                    DraftExclusion(quote="no chatbot"),  # not in text -> dropped
                ],
                questions=[],
            )

        client = _make_client(fake_llm)
        response = client.post("/api/analyse", json={"text": request_text})
        assert response.status_code == 200
        data = response.json()

        # Exclusions contain only verified quotes that include negation
        assert data["exclusions"] == [{"text": "No login", "quote": "No login"}]

        items_by_id = {item["id"]: item for item in data["items"]}
        # Confirmed real quote has model's extra claim stripped
        assert items_by_id["i1"]["label"] == "confirmed"
        assert items_by_id["i1"]["text"] == "menu page"
        assert items_by_id["i1"]["quote"] == "menu page"
        assert items_by_id["i2"]["label"] == "confirmed"
        # Vague terms downgraded to unclear
        assert items_by_id["i3"]["label"] == "unclear"
        assert items_by_id["i3"]["quote"] == "modern"
        assert items_by_id["i5"]["label"] == "unclear"
        assert items_by_id["i5"]["quote"] == "ASAP"
        # Negated login downgraded to unclear
        assert items_by_id["i4"]["label"] == "unclear"
        assert items_by_id["i4"]["quote"] == "login"
        # Fabricated quote dropped and text set to To be confirmed
        assert items_by_id["i6"]["label"] == "unclear"
        assert items_by_id["i6"]["quote"] is None
        assert items_by_id["i6"]["text"] == TO_BE_CONFIRMED

        # Every checklist slot represented
        slots = {item["slot"] for item in data["items"]}
        assert slots == set(CHECKLIST_SLOTS)

        # Every unclear or missing item has a question with fallback text
        needs_q = {
            item["id"]
            for item in data["items"]
            if item["label"] in ("unclear", "missing")
        }
        q_ids = {q["item_id"] for q in data["questions"]}
        assert q_ids == needs_q
        assert all(q["priority"] in (1, 2, 3) and q["text"] for q in data["questions"])

    def test_rejects_blank_text_and_overlong_text(self) -> None:
        client = _make_client(lambda _: LlmDraft())
        assert client.post("/api/analyse", json={"text": "   \n  "}).status_code == 400
        too_long = "a" * (MAX_REQUEST_CHARS + 1)
        assert client.post("/api/analyse", json={"text": too_long}).status_code == 422

    def test_rate_limiting_returns_429(self) -> None:
        app = create_app()
        app.state.rate_limiter = SlidingWindowRateLimiter(
            max_requests=2, window_seconds=60.0
        )
        app.state.llm_callable = lambda _: LlmDraft()
        client = TestClient(app)

        assert client.post("/api/analyse", json={"text": "Need a site."}).status_code == 200
        assert client.post("/api/analyse", json={"text": "Need a site."}).status_code == 200
        limited = client.post("/api/analyse", json={"text": "Need a site."})
        assert limited.status_code == 429
        assert "Retry-After" in limited.headers

    def test_rate_limit_uses_rightmost_forwarded_ip_behind_proxy(self) -> None:
        app = create_app()
        app.state.trusted_proxy_hops = 1
        app.state.rate_limiter = SlidingWindowRateLimiter(
            max_requests=2, window_seconds=60.0
        )
        app.state.llm_callable = lambda _: LlmDraft()
        client = TestClient(app)

        # Rotating spoofed leftmost IPs must not bypass the real client IP (203.0.113.5).
        r1 = client.post(
            "/api/analyse",
            json={"text": "Need a site."},
            headers={"X-Forwarded-For": "1.1.1.1, 203.0.113.5"},
        )
        r2 = client.post(
            "/api/analyse",
            json={"text": "Need a site."},
            headers={"X-Forwarded-For": "2.2.2.2, 203.0.113.5"},
        )
        r3 = client.post(
            "/api/analyse",
            json={"text": "Need a site."},
            headers={"X-Forwarded-For": "3.3.3.3, 203.0.113.5"},
        )
        # A different real client IP gets its own bucket.
        r4 = client.post(
            "/api/analyse",
            json={"text": "Need a site."},
            headers={"X-Forwarded-For": "1.1.1.1, 198.51.100.9"},
        )
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r3.status_code == 429
        assert r4.status_code == 200

    def test_rate_limit_ignores_forwarded_header_when_not_behind_proxy(self) -> None:
        app = create_app()
        app.state.trusted_proxy_hops = 0
        app.state.rate_limiter = SlidingWindowRateLimiter(
            max_requests=1, window_seconds=60.0
        )
        app.state.llm_callable = lambda _: LlmDraft()
        client = TestClient(app)

        r1 = client.post(
            "/api/analyse",
            json={"text": "Need a site."},
            headers={"X-Forwarded-For": "1.1.1.1"},
        )
        r2 = client.post(
            "/api/analyse",
            json={"text": "Need a site."},
            headers={"X-Forwarded-For": "2.2.2.2"},
        )
        assert r1.status_code == 200
        assert r2.status_code == 429

    def test_rate_limit_falls_back_on_malformed_forwarded_ip(self) -> None:
        app = create_app()
        app.state.trusted_proxy_hops = 1
        app.state.rate_limiter = SlidingWindowRateLimiter(
            max_requests=1, window_seconds=60.0
        )
        app.state.llm_callable = lambda _: LlmDraft()
        client = TestClient(app)

        r1 = client.post(
            "/api/analyse",
            json={"text": "Need a site."},
            headers={"X-Forwarded-For": "not-an-ip"},
        )
        r2 = client.post(
            "/api/analyse",
            json={"text": "Need a site."},
            headers={"X-Forwarded-For": "also-bad"},
        )
        assert r1.status_code == 200
        assert r2.status_code == 429

    def test_render_env_enables_trusted_proxy_hops(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("RENDER", "true")
        monkeypatch.delenv("TRUSTED_PROXY_HOPS", raising=False)
        app = create_app()
        assert app.state.trusted_proxy_hops == 1

    @pytest.mark.parametrize(
        "exc,expected_status",
        [
            (LLMConfigError("Server is missing GEMINI_API_KEY configuration."), 503),
            (LLMTimeoutError("Timed out."), 504),
            (LLMQuotaError("Quota exceeded."), 429),
            (LLMBadOutputError("Invalid output."), 502),
            (LLMUpstreamError("Upstream failure."), 502),
        ],
    )
    def test_error_mapping_and_no_request_text_logged(
        self, exc: Exception, expected_status: int, caplog: pytest.LogCaptureFixture
    ) -> None:
        secret_phrase = "SUPER_SECRET_CLIENT_BRIEF_12345"

        def failing_llm(_: str) -> LlmDraft:
            raise exc

        client = _make_client(failing_llm)
        with caplog.at_level(logging.INFO):
            response = client.post("/api/analyse", json={"text": secret_phrase})

        assert response.status_code == expected_status
        assert "detail" in response.json()
        assert secret_phrase not in response.text
        assert secret_phrase not in caplog.text


class TestGeminiWrapper:
    def test_missing_env_raises_config_error(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.delenv("GEMINI_API_KEY", raising=False)
        monkeypatch.delenv("GEMINI_MODEL", raising=False)
        with pytest.raises(LLMConfigError):
            call_gemini_for_brief("Build a site.")

    def test_parses_structured_output_with_store_false(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("GEMINI_API_KEY", "test-key")
        monkeypatch.setenv("GEMINI_MODEL", "gemini-3.8-flash")

        fake_interaction = SimpleNamespace(
            output_text=(
                '{"items":[{"id":"item-1","slot":"pages","text":"menu page",'
                '"label":"confirmed","quote":"menu page"}],"questions":[]}'
            )
        )
        fake_client = MagicMock()
        fake_client.interactions.create.return_value = fake_interaction

        with patch("api.llm.genai.Client", return_value=fake_client):
            draft = call_gemini_for_brief("Need a menu page.")

        assert len(draft.items) == 1
        assert draft.items[0].quote == "menu page"
        kwargs = fake_client.interactions.create.call_args.kwargs
        assert kwargs["store"] is False
        assert kwargs["model"] == "gemini-3.8-flash"
        assert kwargs["response_format"]["mime_type"] == "application/json"

    def test_maps_timeout_quota_and_bad_json(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("GEMINI_API_KEY", "test-key")
        monkeypatch.setenv("GEMINI_MODEL", "gemini-3.8-flash")

        timeout_client = MagicMock()
        timeout_client.interactions.create.side_effect = TimeoutError("boom")
        with patch("api.llm.genai.Client", return_value=timeout_client):
            with pytest.raises(LLMTimeoutError):
                call_gemini_for_brief("Need a site.")

        quota_client = MagicMock()
        quota_client.interactions.create.side_effect = RuntimeError(
            "429 RESOURCE_EXHAUSTED quota exceeded"
        )
        with patch("api.llm.genai.Client", return_value=quota_client):
            with pytest.raises(LLMQuotaError):
                call_gemini_for_brief("Need a site.")

        bad_json_client = MagicMock()
        bad_json_client.interactions.create.return_value = SimpleNamespace(
            output_text="{not valid json"
        )
        with patch("api.llm.genai.Client", return_value=bad_json_client):
            with pytest.raises(LLMBadOutputError):
                call_gemini_for_brief("Need a site.")

    def test_falls_back_once_on_503_to_fallback_model(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("GEMINI_API_KEY", "test-key")
        monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
        monkeypatch.setenv("GEMINI_FALLBACK_MODEL", "gemini-3.1-flash-lite")

        err_503 = RuntimeError("Error code: 503 - service_unavailable")
        ok_interaction = SimpleNamespace(
            output_text=(
                '{"items":[],"exclusions":[{"quote":"No login"}],"questions":[]}'
            )
        )
        fake_client = MagicMock()
        fake_client.interactions.create.side_effect = [err_503, ok_interaction]

        with patch("api.llm.genai.Client", return_value=fake_client):
            draft = call_gemini_for_brief("No login.")

        assert [c.kwargs["model"] for c in fake_client.interactions.create.call_args_list] == [
            "gemini-3.5-flash-lite",
            "gemini-3.1-flash-lite",
        ]
        assert draft.exclusions == [DraftExclusion(quote="No login")]

    def test_does_not_retry_beyond_one_fallback_or_on_429(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("GEMINI_API_KEY", "test-key")
        monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
        monkeypatch.setenv("GEMINI_FALLBACK_MODEL", "gemini-3.1-flash-lite")

        both_503 = MagicMock()
        both_503.interactions.create.side_effect = [
            RuntimeError("503 service_unavailable"),
            RuntimeError("503 service_unavailable"),
        ]
        with patch("api.llm.genai.Client", return_value=both_503):
            with pytest.raises(LLMUpstreamError):
                call_gemini_for_brief("Need a site.")
        assert both_503.interactions.create.call_count == 2

        quota_client = MagicMock()
        quota_client.interactions.create.side_effect = RuntimeError(
            "429 RESOURCE_EXHAUSTED"
        )
        with patch("api.llm.genai.Client", return_value=quota_client):
            with pytest.raises(LLMQuotaError):
                call_gemini_for_brief("Need a site.")
        assert quota_client.interactions.create.call_count == 1


class TestFrontendStaticServing:
    def test_serves_index_assets_and_protects_api_404_and_traversal(
        self, tmp_path: Path
    ) -> None:
        dist_dir = tmp_path / "dist"
        assets_dir = dist_dir / "assets"
        assets_dir.mkdir(parents=True)
        (dist_dir / "index.html").write_text("<html><body>BriefReady</body></html>")
        (assets_dir / "app.js").write_text("console.log('ok');")
        (tmp_path / ".env").write_text("GEMINI_API_KEY=secret-value")

        app = create_app(static_dir=dist_dir)
        app.state.llm_callable = lambda _: LlmDraft()
        client = TestClient(app)

        root_res = client.get("/")
        assert root_res.status_code == 200
        assert "BriefReady" in root_res.text

        asset_res = client.get("/assets/app.js")
        assert asset_res.status_code == 200
        assert "console.log('ok');" in asset_res.text

        spa_res = client.get("/some/client/route")
        assert spa_res.status_code == 200
        assert "BriefReady" in spa_res.text

        api_404 = client.get("/api/does-not-exist")
        assert api_404.status_code == 404
        assert api_404.json() == {"detail": "Not found"}

        traversal_res = client.get("/%2e%2e/.env")
        assert "secret-value" not in traversal_res.text

        api_res = client.post("/api/analyse", json={"text": "Need a portfolio site."})
        assert api_res.status_code == 200
