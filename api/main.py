"""FastAPI application for BriefReady."""

import ipaddress
import logging
import os
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Callable

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from api.llm import (
    LLMBadOutputError,
    LLMConfigError,
    LLMQuotaError,
    LLMTimeoutError,
    LLMUpstreamError,
    call_gemini_for_brief,
)
from api.models import AnalyseRequest, AnalyseResponse, Item, LlmDraft
from api.questions import build_questions
from api.rules import verify_exclusions, verify_items

load_dotenv(dotenv_path=Path(__file__).resolve().parent.parent / ".env")

logger = logging.getLogger("briefready.api")

RATE_LIMIT_REQUESTS = 10
RATE_LIMIT_WINDOW_SECONDS = 60.0

LlmCallable = Callable[[str], LlmDraft]


def _default_trusted_proxy_hops() -> int:
    raw = os.getenv("TRUSTED_PROXY_HOPS", "").strip()
    if raw:
        try:
            return max(0, int(raw))
        except ValueError:
            return 0
    # Render automatically sets RENDER=true behind its edge proxy.
    return 1 if os.getenv("RENDER", "").strip().lower() in ("true", "1", "yes") else 0


def get_client_ip(request: Request, trusted_proxy_hops: int = 0) -> str:
    """Return a spoof-resistant client IP for rate limiting.

    When behind Render's proxy (trusted_proxy_hops >= 1), selects the IP appended
    by the outermost trusted proxy from the RIGHT side of X-Forwarded-For, so
    client-prepended spoofed entries on the left are ignored.
    """
    direct_ip = request.client.host if request.client else "unknown"
    if trusted_proxy_hops <= 0:
        return direct_ip

    forwarded = request.headers.get("x-forwarded-for", "")
    if not forwarded:
        return direct_ip

    parts = [part.strip() for part in forwarded.split(",") if part.strip()]
    if len(parts) < trusted_proxy_hops:
        return direct_ip

    candidate = parts[-trusted_proxy_hops]
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return direct_ip


class SlidingWindowRateLimiter:
    """Minimal in-memory per-client-IP sliding-window rate limiter."""

    def __init__(
        self,
        max_requests: int = RATE_LIMIT_REQUESTS,
        window_seconds: float = RATE_LIMIT_WINDOW_SECONDS,
    ) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, client_key: str) -> float | None:
        """Record a hit or return seconds until retry when over the limit."""
        now = time.monotonic()
        cutoff = now - self.window_seconds
        bucket = self._hits[client_key]
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= self.max_requests:
            return max(1.0, self.window_seconds - (now - bucket[0]))
        bucket.append(now)
        return None


def _to_verified_items(
    draft: LlmDraft, source_text: str
) -> tuple[list[Item], dict[str, str]]:
    """Map model draft items to Item objects and pass every one through verify_items."""
    id_map: dict[str, str] = {}
    used_ids: set[str] = set()
    raw_items: list[Item] = []

    for index, draft_item in enumerate(draft.items, start=1):
        candidate_id = draft_item.id.strip()
        if not candidate_id or candidate_id in used_ids:
            final_id = f"item-{index}"
            while final_id in used_ids:
                final_id = f"{final_id}-dup"
        else:
            final_id = candidate_id
        used_ids.add(final_id)
        if candidate_id and candidate_id not in id_map:
            id_map[candidate_id] = final_id

        raw_items.append(
            Item(
                id=final_id,
                slot=draft_item.slot,
                text=draft_item.text,
                label=draft_item.label,
                quote=draft_item.quote,
                source="request",
            )
        )

    return verify_items(raw_items, source_text), id_map


def _resolve_static_file(dist_dir: Path, full_path: str) -> Path | None:
    """Resolve a path inside dist_dir safely, preventing directory traversal."""
    if not full_path:
        return None
    root = dist_dir.resolve()
    candidate = (root / full_path).resolve()
    if not candidate.is_relative_to(root) or not candidate.is_file():
        return None
    return candidate


def _register_frontend_routes(app: FastAPI, dist_dir: Path) -> None:
    """Mount built Vite assets and SPA fallback when web/dist is present."""
    index_file = dist_dir / "index.html"
    if not index_file.is_file():
        return

    assets_dir = dist_dir / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_frontend(full_path: str) -> FileResponse:
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = _resolve_static_file(dist_dir, full_path)
        if candidate is not None:
            return FileResponse(candidate)
        return FileResponse(index_file)


def create_app(static_dir: Path | None = None) -> FastAPI:
    app = FastAPI(title="BriefReady API")
    app.state.rate_limiter = SlidingWindowRateLimiter()
    app.state.trusted_proxy_hops = _default_trusted_proxy_hops()
    app.state.llm_callable: LlmCallable = call_gemini_for_brief

    @app.post("/api/analyse", response_model=AnalyseResponse)
    def analyse(payload: AnalyseRequest, request: Request) -> AnalyseResponse:
        client_ip = get_client_ip(request, app.state.trusted_proxy_hops)
        retry_after = app.state.rate_limiter.check(client_ip)
        if retry_after is not None:
            raise HTTPException(
                status_code=429,
                detail="Too many requests. Please wait a moment and try again.",
                headers={"Retry-After": str(int(retry_after))},
            )

        if not payload.text.strip():
            raise HTTPException(
                status_code=400,
                detail="Please paste a project request before analysing.",
            )

        llm_fn: LlmCallable = app.state.llm_callable
        try:
            draft = llm_fn(payload.text)
        except LLMConfigError as exc:
            logger.error("Brief analysis failed: missing server configuration")
            raise HTTPException(status_code=503, detail=exc.message) from exc
        except LLMTimeoutError as exc:
            logger.warning("Brief analysis failed: upstream timeout")
            raise HTTPException(status_code=504, detail=exc.message) from exc
        except LLMQuotaError as exc:
            logger.warning("Brief analysis failed: upstream quota or rate limit")
            raise HTTPException(status_code=429, detail=exc.message) from exc
        except LLMBadOutputError as exc:
            logger.warning("Brief analysis failed: invalid model output")
            raise HTTPException(status_code=502, detail=exc.message) from exc
        except LLMUpstreamError as exc:
            logger.warning("Brief analysis failed: upstream service error")
            raise HTTPException(status_code=502, detail=exc.message) from exc

        verified_items, id_map = _to_verified_items(draft, payload.text)
        exclusions = verify_exclusions(
            [e.quote for e in draft.exclusions], payload.text
        )
        remapped_questions = [
            q.model_copy(update={"item_id": id_map.get(q.item_id, q.item_id)})
            for q in draft.questions
        ]
        questions = build_questions(verified_items, remapped_questions)
        return AnalyseResponse(
            items=verified_items,
            exclusions=exclusions,
            questions=questions,
        )

    dist_dir = (
        static_dir
        if static_dir is not None
        else Path(__file__).resolve().parent.parent / "web" / "dist"
    )
    _register_frontend_routes(app, dist_dir)

    return app


app = create_app()
