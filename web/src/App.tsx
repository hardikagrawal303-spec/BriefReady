import gsap from "gsap";
import { useEffect, useMemo, useRef, useState } from "react";
import { analyseRequest } from "./api";
import { HighlightedText } from "./components/HighlightedText";
import { ItemRow } from "./components/ItemRow";
import { formatBriefText, formatQuestionsText } from "./format";
import { formatMaskSummary, maskSensitiveText } from "./masking";
import { findQuoteSpan, resolveQuoteAnnotations } from "./quoteMatch";
import { SAMPLE_REQUEST } from "./sample";
import {
  BRIEF_GROUPS,
  MAX_REQUEST_CHARS,
  PRIORITY_HEADINGS,
  type AnalyseResponse,
  type Exclusion,
  type Item,
  type StatusFilter,
} from "./types";

type Phase = "idle" | "loading" | "error" | "ready";
type CopyState = "idle" | "copied" | "failed";
type MobileTab = "request" | "brief" | "questions";

interface ActiveHighlight {
  key: string;
  version: number;
}

const LOADING_MESSAGES = [
  "Reading the request",
  "Matching statements to the client's words",
  "Looking for missing details",
] as const;

const SKELETON_GROUPS: Array<{ title: string; rows: number }> = [
  { title: "Scope", rows: 3 },
  { title: "Delivery", rows: 5 },
  { title: "Commercial", rows: 1 },
];

export function App() {
  const [rawInput, setRawInput] = useState("");
  const [isSample, setIsSample] = useState(false);
  const [showStartScreen, setShowStartScreen] = useState(true);
  const [maskedText, setMaskedText] = useState("");
  const [maskSummary, setMaskSummary] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [loadingMessageIndex, setLoadingMessageIndex] = useState(0);
  const [isTakingLong, setIsTakingLong] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<AnalyseResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [activeHighlight, setActiveHighlight] = useState<ActiveHighlight | null>(
    null
  );
  const [mobileTab, setMobileTab] = useState<MobileTab>("brief");
  const [briefCopy, setBriefCopy] = useState<CopyState>("idle");
  const [questionsCopy, setQuestionsCopy] = useState<CopyState>("idle");
  const [copiedQuestionId, setCopiedQuestionId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const briefListRef = useRef<HTMLDivElement | null>(null);
  const hasAnimatedResultsRef = useRef(false);

  useEffect(() => {
    if (briefCopy === "idle") return;
    const t = window.setTimeout(() => setBriefCopy("idle"), 2200);
    return () => window.clearTimeout(t);
  }, [briefCopy]);

  useEffect(() => {
    if (questionsCopy === "idle") return;
    const t = window.setTimeout(() => setQuestionsCopy("idle"), 2200);
    return () => window.clearTimeout(t);
  }, [questionsCopy]);

  useEffect(() => {
    if (!copiedQuestionId) return;
    const t = window.setTimeout(() => setCopiedQuestionId(null), 1800);
    return () => window.clearTimeout(t);
  }, [copiedQuestionId]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  // Rotate loading status every 3s and show slow-request notice after 10s.
  useEffect(() => {
    if (phase !== "loading") {
      setLoadingMessageIndex(0);
      setIsTakingLong(false);
      return;
    }

    const rotateTimer = window.setInterval(() => {
      setLoadingMessageIndex((prev) => (prev + 1) % LOADING_MESSAGES.length);
    }, 3000);

    const slowTimer = window.setTimeout(() => {
      setIsTakingLong(true);
    }, 10000);

    return () => {
      window.clearInterval(rotateTimer);
      window.clearTimeout(slowTimer);
    };
  }, [phase]);

  // GSAP stagger on brief rows when results arrive (< 0.4s total, respects reduced motion).
  useEffect(() => {
    if (phase !== "ready" || showStartScreen || !result || !briefListRef.current) {
      return;
    }
    if (hasAnimatedResultsRef.current) {
      return;
    }
    hasAnimatedResultsRef.current = true;

    const prefersReduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    if (prefersReduced) {
      return;
    }

    const container = briefListRef.current;
    const ctx = gsap.context(() => {
      gsap.from("[data-brief-row]", {
        opacity: 0,
        y: 8,
        duration: 0.22,
        stagger: { each: 0.016, amount: 0.16 },
        ease: "power2.out",
        clearProps: "opacity,transform",
      });
    }, container);

    return () => ctx.revert();
  }, [phase, showStartScreen, result]);

  const isOverLimit = rawInput.length > MAX_REQUEST_CHARS;
  const canSubmit = rawInput.trim().length > 0 && !isOverLimit && phase !== "loading";

  async function runAnalysis(sourceText: string) {
    if (phase === "loading") {
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const { maskedText: nextMasked, emailCount, phoneCount } =
      maskSensitiveText(sourceText);
    setMaskedText(nextMasked);
    setMaskSummary(formatMaskSummary(emailCount, phoneCount));
    setShowStartScreen(false);
    setStatusFilter("all");
    setActiveHighlight(null);
    setErrorMessage(null);
    setLoadingMessageIndex(0);
    setIsTakingLong(false);
    setPhase("loading");
    setMobileTab("brief");
    hasAnimatedResultsRef.current = false;

    try {
      const data = await analyseRequest(nextMasked, controller.signal);
      if (abortRef.current !== controller) {
        return;
      }
      setResult(data);
      setPhase("ready");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      if (abortRef.current !== controller) {
        return;
      }
      const message =
        error instanceof Error
          ? error.message
          : "Could not review this request. Please try again.";
      setErrorMessage(message);
      setPhase("error");
    }
  }

  function handleCancelAnalysis() {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase("idle");
    setLoadingMessageIndex(0);
    setIsTakingLong(false);
    setErrorMessage(null);
    setActiveHighlight(null);
    setShowStartScreen(true);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    void runAnalysis(rawInput);
  }

  function handleUseSample() {
    setRawInput(SAMPLE_REQUEST);
    setIsSample(true);
    setErrorMessage(null);
    textareaRef.current?.focus();
  }

  function handleClear() {
    abortRef.current?.abort();
    setRawInput("");
    setIsSample(false);
    setMaskedText("");
    setMaskSummary(null);
    setResult(null);
    setStatusFilter("all");
    setActiveHighlight(null);
    setErrorMessage(null);
    setPhase("idle");
    setShowStartScreen(true);
    hasAnimatedResultsRef.current = false;
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function handleEditRequest() {
    setShowStartScreen(true);
    setActiveHighlight(null);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function toggleHighlight(key: string) {
    setActiveHighlight((prev) => {
      if (prev && prev.key === key) {
        return null;
      }
      return { key, version: (prev?.version ?? 0) + 1 };
    });
    if (window.innerWidth < 1000) {
      setMobileTab("request");
    }
  }

  function handleSelectItemQuote(item: Item) {
    if (!item.quote || item.source === "user") return;
    toggleHighlight(`item:${item.id}`);
  }

  function handleSelectExclusionQuote(_exclusion: Exclusion, index: number) {
    toggleHighlight(`exclusion:${index}`);
  }

  function handleSelectAnnotation(key: string) {
    setActiveHighlight((prev) => {
      if (prev && prev.key === key) {
        return null;
      }
      return { key, version: (prev?.version ?? 0) + 1 };
    });
    if (key.startsWith("item:")) {
      const id = key.slice("item:".length);
      document
        .getElementById(`brief-item-${id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (key.startsWith("exclusion:")) {
      const idx = key.slice("exclusion:".length);
      document
        .getElementById(`brief-exclusion-${idx}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function handleSaveEdit(itemId: string, newText: string) {
    setResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((item) =>
          item.id === itemId
            ? {
                ...item,
                text: newText,
                label: "unclear" as const,
                quote: null,
                source: "user" as const,
              }
            : item
        ),
      };
    });
    setActiveHighlight((prev) =>
      prev?.key === `item:${itemId}` ? null : prev
    );
  }

  function handleToggleFilter(next: Exclude<StatusFilter, "all">) {
    setStatusFilter((prev) => (prev === next ? "all" : next));
  }

  async function copyText(
    text: string,
    onDone: (state: CopyState) => void
  ) {
    try {
      await navigator.clipboard.writeText(text);
      onDone("copied");
    } catch {
      onDone("failed");
    }
  }

  async function copySingleQuestion(questionId: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedQuestionId(questionId);
    } catch {
      setCopiedQuestionId(null);
    }
  }

  const annotations = useMemo(() => {
    if (!result || !maskedText) return [];
    const candidates: Array<{
      key: string;
      quote: string | null;
      tone: "confirmed" | "unclear" | "excluded";
    }> = [];

    for (const item of result.items) {
      if (item.source === "user" || !item.quote || item.label === "missing") {
        continue;
      }
      candidates.push({
        key: `item:${item.id}`,
        quote: item.quote,
        tone: item.label === "confirmed" ? "confirmed" : "unclear",
      });
    }

    result.exclusions.forEach((exclusion, index) => {
      candidates.push({
        key: `exclusion:${index}`,
        quote: exclusion.quote,
        tone: "excluded",
      });
    });

    return resolveQuoteAnnotations(
      candidates,
      maskedText,
      activeHighlight?.key ?? null
    );
  }, [result, maskedText, activeHighlight?.key]);

  const counts = useMemo(() => {
    const items = result?.items ?? [];
    return {
      confirmed: items.filter((i) => i.label === "confirmed").length,
      unclear: items.filter((i) => i.label === "unclear").length,
      missing: items.filter((i) => i.label === "missing").length,
      excluded: result?.exclusions.length ?? 0,
    };
  }, [result]);

  const totalCount =
    counts.confirmed + counts.unclear + counts.missing + counts.excluded;

  const hasResult = phase === "ready" && result !== null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar__left">
          <span className="logo-mark" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <rect
                x="2.5"
                y="2.5"
                width="19"
                height="19"
                rx="4.5"
                fill="#2457E6"
              />
              <path
                d="M7.5 9h9M7.5 13h5.5M14.5 14.5l1.6 1.6 3-3.2"
                stroke="#FFFFFF"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span className="brand-name">BriefReady</span>
          {isSample && !showStartScreen && (
            <span className="sample-badge sample-badge--dark">Sample</span>
          )}
        </div>

        <div className="topbar__right">
          <button
            type="button"
            className="btn btn--topbar-secondary"
            disabled={!hasResult}
            onClick={() =>
              result &&
              void copyText(
                formatQuestionsText(result.questions, isSample),
                setQuestionsCopy
              )
            }
          >
            {questionsCopy === "copied"
              ? "Questions copied"
              : questionsCopy === "failed"
                ? "Copy failed"
                : "Copy questions"}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!hasResult}
            onClick={() =>
              result &&
              void copyText(
                formatBriefText(result.items, result.exclusions, isSample),
                setBriefCopy
              )
            }
          >
            {briefCopy === "copied"
              ? "Brief copied"
              : briefCopy === "failed"
                ? "Copy failed"
                : "Copy brief"}
          </button>
        </div>
      </header>

      {showStartScreen ? (
        <main className="start-screen">
          <div className="start-wrap">
            <div className="sheet-glow" aria-hidden="true" />
            <div className="start-sheet">
              <div className="start-sheet__head">
                <h1 className="start-heading">What did the client ask for?</h1>
                {isSample && <span className="sample-badge">Sample</span>}
              </div>

              <form className="start-form" onSubmit={handleSubmit}>
                <label className="sr-only" htmlFor="client-request-input">
                  Paste client project request
                </label>
                <textarea
                  ref={textareaRef}
                  id="client-request-input"
                  className="start-textarea"
                  value={rawInput}
                  onChange={(event) => {
                    setRawInput(event.target.value);
                    if (isSample && event.target.value !== SAMPLE_REQUEST) {
                      setIsSample(false);
                    }
                  }}
                  placeholder="Paste the client's email, message, or brief notes here."
                  maxLength={MAX_REQUEST_CHARS}
                  rows={10}
                />

                <div className="start-meta">
                  <span className="privacy-note">
                    Emails and phone numbers are masked in your browser before sending.
                  </span>
                  <span
                    className={
                      rawInput.length >= MAX_REQUEST_CHARS
                        ? "char-count char-count--limit"
                        : "char-count"
                    }
                  >
                    {rawInput.length.toLocaleString()} /{" "}
                    {MAX_REQUEST_CHARS.toLocaleString()}
                  </span>
                </div>

                <div className="start-actions">
                  <button
                    type="submit"
                    className="btn btn--primary"
                    disabled={!canSubmit}
                  >
                    Review request
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={handleUseSample}
                  >
                    Try a sample request
                  </button>
                  {rawInput.length > 0 && (
                    <button
                      type="button"
                      className="text-btn"
                      onClick={handleClear}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </form>
            </div>
          </div>
        </main>
      ) : (
        <div className="workspace-wrap">
          <div className="mobile-tabs" role="tablist" aria-label="Review views">
            {(
              [
                { id: "request", label: "Request" },
                { id: "brief", label: "Brief" },
                { id: "questions", label: "Questions" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={mobileTab === tab.id}
                className={
                  mobileTab === tab.id
                    ? "mobile-tab mobile-tab--active"
                    : "mobile-tab"
                }
                onClick={() => setMobileTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <main className="columns">
            {/* Left 34%: Document sheet */}
            <section
              className={`col-wrap col-wrap--request ${
                mobileTab === "request" ? "is-mobile-visible" : ""
              }`}
              aria-label="Client request"
            >
              <div className="sheet-glow sheet-glow--col" aria-hidden="true" />
              <div className="col-card col-card--scroll">
                <div className="col-header">
                  <div className="col-header__title-group">
                    <h2 className="col-title">Client request</h2>
                    {isSample && <span className="sample-badge">Sample</span>}
                  </div>
                  <div className="col-header__actions">
                    {activeHighlight && (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => setActiveHighlight(null)}
                      >
                        Clear highlight
                      </button>
                    )}
                    <button
                      type="button"
                      className="text-btn"
                      disabled={phase === "loading"}
                      onClick={handleEditRequest}
                    >
                      Edit request
                    </button>
                  </div>
                </div>

                <div
                  className={
                    phase === "loading"
                      ? "col-body col-body--sheet col-body--scanning"
                      : "col-body col-body--sheet"
                  }
                >
                  <HighlightedText
                    text={maskedText}
                    annotations={phase === "loading" ? [] : annotations}
                    activeKey={phase === "loading" ? null : (activeHighlight?.key ?? null)}
                    highlightVersion={activeHighlight?.version ?? 0}
                    onSelectAnnotation={handleSelectAnnotation}
                  />
                  {maskSummary && (
                    <p className="mask-note" role="status">
                      {maskSummary}
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* Middle 44%: Segmented filter bar + Grouped brief */}
            <section
              className={`col-wrap col-wrap--brief ${
                mobileTab === "brief" ? "is-mobile-visible" : ""
              }`}
              aria-label="Brief"
            >
              <div className="col-card col-card--flex">
                {phase === "ready" && result && (
                  <div className="filter-bar-wrap">
                    <div
                      className="segmented-bar"
                      role="group"
                      aria-label="Filter brief by status"
                    >
                      {(
                        [
                          { key: "confirmed", label: "Confirmed", count: counts.confirmed },
                          { key: "unclear", label: "Unclear", count: counts.unclear },
                          { key: "missing", label: "Missing", count: counts.missing },
                          { key: "excluded", label: "Excluded", count: counts.excluded },
                        ] as const
                      ).map((seg) => {
                        const isPressed = statusFilter === seg.key;
                        return (
                          <button
                            key={seg.key}
                            type="button"
                            className={`segment segment--${seg.key} ${
                              isPressed ? "segment--active" : ""
                            }`}
                            style={{
                              flexGrow: Math.max(seg.count, totalCount > 0 ? 1 : 1),
                            }}
                            aria-pressed={isPressed}
                            onClick={() => handleToggleFilter(seg.key)}
                          >
                            <span
                              className={`status-dot status-dot--${seg.key}`}
                              aria-hidden="true"
                            />
                            <span className="segment__count">{seg.count}</span>
                            <span className="segment__label">{seg.label}</span>
                          </button>
                        );
                      })}
                    </div>
                    {statusFilter !== "all" && (
                      <button
                        type="button"
                        className="text-btn filter-clear"
                        onClick={() => setStatusFilter("all")}
                      >
                        Show all
                      </button>
                    )}
                  </div>
                )}

                <div ref={briefListRef} className="col-scroll-inner">
                  {phase === "loading" && (
                    <div className="loading-panel">
                      <div className="loading-banner">
                        <div className="loading-banner__main">
                          <span className="spinner" aria-hidden="true" />
                          <div
                            className="loading-banner__copy"
                            role="status"
                            aria-live="polite"
                            aria-atomic="true"
                          >
                            <p className="loading-banner__title">
                              Reviewing your request
                            </p>
                            <p className="loading-banner__step">
                              {LOADING_MESSAGES[loadingMessageIndex]}
                            </p>
                            {isTakingLong && (
                              <p className="loading-banner__slow">
                                This is taking longer than usual. Please keep this
                                tab open.
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn--secondary btn--compact"
                          onClick={handleCancelAnalysis}
                        >
                          Cancel
                        </button>
                      </div>

                      <div className="skeleton-groups" aria-hidden="true">
                        {SKELETON_GROUPS.map((group) => (
                          <div key={group.title} className="brief-group">
                            <div className="brief-group__title">{group.title}</div>
                            <div className="brief-group__rows">
                              {Array.from({ length: group.rows }).map((_, idx) => (
                                <div key={idx} className="skeleton-row">
                                  <span className="skeleton-bar skeleton-bar--slot" />
                                  <span
                                    className="skeleton-bar skeleton-bar--value"
                                    style={{
                                      width: `${68 - ((idx * 13) % 28)}%`,
                                    }}
                                  />
                                  <span className="skeleton-bar skeleton-bar--status" />
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {phase === "error" && (
                    <div className="state-view state-view--error" role="alert">
                      <h2 className="col-title">Could not complete review</h2>
                      <p className="state-view__text">{errorMessage}</p>
                      <p className="state-view__hint">
                        Your pasted text is still saved on the left.
                      </p>
                      <div className="state-actions">
                        <button
                          type="button"
                          className="btn btn--primary"
                          onClick={() => void runAnalysis(rawInput)}
                        >
                          Try again
                        </button>
                        <button
                          type="button"
                          className="btn btn--secondary"
                          onClick={handleEditRequest}
                        >
                          Edit request
                        </button>
                      </div>
                    </div>
                  )}

                  {phase === "ready" && result && (
                    <div className="brief-groups">
                      {BRIEF_GROUPS.map((group) => {
                        if (statusFilter === "excluded") return null;
                        const groupItems = result.items.filter(
                          (item) =>
                            group.slots.includes(item.slot) &&
                            (statusFilter === "all" || item.label === statusFilter)
                        );
                        if (groupItems.length === 0) return null;

                        return (
                          <div key={group.id} className="brief-group">
                            <h3 className="brief-group__title">{group.title}</h3>
                            <div className="brief-group__rows">
                              {groupItems.map((item) => {
                                const hasVerifiedQuote =
                                  item.quote !== null &&
                                  findQuoteSpan(item.quote, maskedText) !== null;
                                return (
                                  <ItemRow
                                    key={item.id}
                                    item={item}
                                    isActive={
                                      activeHighlight?.key === `item:${item.id}`
                                    }
                                    hasVerifiedQuote={hasVerifiedQuote}
                                    onSelectQuote={handleSelectItemQuote}
                                    onSaveEdit={handleSaveEdit}
                                  />
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}

                      {(statusFilter === "all" || statusFilter === "excluded") &&
                        result.exclusions.length > 0 && (
                          <div className="brief-group">
                            <h3 className="brief-group__title">Exclusions</h3>
                            <div className="brief-group__rows">
                              {result.exclusions.map((exclusion, index) => {
                                const key = `exclusion:${index}`;
                                const isActive = activeHighlight?.key === key;
                                const canHighlight =
                                  findQuoteSpan(exclusion.quote, maskedText) !==
                                  null;
                                return (
                                  <div
                                    key={`${exclusion.quote}-${index}`}
                                    id={`brief-exclusion-${index}`}
                                    className={
                                      isActive
                                        ? "brief-row brief-row--active"
                                        : "brief-row"
                                    }
                                    data-brief-row=""
                                  >
                                    <span className="brief-row__slot">Excluded</span>
                                    <div className="brief-row__value">
                                      {canHighlight ? (
                                        <button
                                          type="button"
                                          className="brief-row__quote-btn"
                                          aria-pressed={isActive}
                                          onClick={() =>
                                            handleSelectExclusionQuote(
                                              exclusion,
                                              index
                                            )
                                          }
                                        >
                                          <span className="brief-row__text brief-row__text--serif">
                                            {exclusion.text}
                                          </span>
                                        </button>
                                      ) : (
                                        <span className="brief-row__text brief-row__text--serif">
                                          {exclusion.text}
                                        </span>
                                      )}
                                    </div>
                                    <span className="status-pill status-pill--excluded">
                                      <span
                                        className="status-dot status-dot--excluded"
                                        aria-hidden="true"
                                      />
                                      <span>Excluded</span>
                                    </span>
                                    <span className="edit-spacer" aria-hidden="true" />
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                      {statusFilter === "excluded" &&
                        result.exclusions.length === 0 && (
                          <div className="state-view">
                            <p className="state-view__text">
                              No exclusions were found in this request.
                            </p>
                          </div>
                        )}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Right 22%: Ask the client */}
            <section
              className={`col-wrap col-wrap--questions ${
                mobileTab === "questions" ? "is-mobile-visible" : ""
              }`}
              aria-label="Ask the client"
            >
              <div className="col-card col-card--scroll">
                <div className="col-header">
                  <h2 className="col-title">Ask the client</h2>
                  {hasResult && result.questions.length > 0 && (
                    <span className="col-count">{result.questions.length}</span>
                  )}
                </div>

                <div className="col-body">
                  {phase === "loading" && (
                    <div className="skeleton-questions" aria-hidden="true">
                      {Array.from({ length: 5 }).map((_, idx) => (
                        <div key={idx} className="skeleton-ask">
                          <span className="skeleton-bar skeleton-bar--num" />
                          <div className="skeleton-ask__body">
                            <span className="skeleton-bar skeleton-bar--prio" />
                            <span className="skeleton-bar skeleton-bar--line" />
                            <span
                              className="skeleton-bar skeleton-bar--line"
                              style={{ width: `${72 - ((idx * 9) % 24)}%` }}
                            />
                          </div>
                          <span className="skeleton-bar skeleton-bar--copy" />
                        </div>
                      ))}
                    </div>
                  )}

                  {phase === "error" && (
                    <p className="state-view__text">
                      Questions appear once the request review succeeds.
                    </p>
                  )}

                  {phase === "ready" && result && (
                    result.questions.length === 0 ? (
                      <p className="state-view__text">
                        No open questions remain for this request.
                      </p>
                    ) : (
                      <ol className="ask-list">
                        {result.questions.map((question, index) => {
                          const isCopied = copiedQuestionId === question.item_id;
                          return (
                            <li key={question.item_id} className="ask-item">
                              <span className="ask-item__num">{index + 1}</span>
                              <div className="ask-item__body">
                                <span
                                  className={`prio-label prio-label--${question.priority}`}
                                >
                                  Priority {question.priority} ·{" "}
                                  {PRIORITY_HEADINGS[question.priority]}
                                </span>
                                <p className="ask-item__text">{question.text}</p>
                              </div>
                              <button
                                type="button"
                                className={
                                  isCopied
                                    ? "copy-mini copy-mini--done"
                                    : "copy-mini"
                                }
                                onClick={() =>
                                  void copySingleQuestion(
                                    question.item_id,
                                    question.text
                                  )
                                }
                                aria-label={`Copy question ${index + 1}`}
                                title={isCopied ? "Copied" : "Copy question"}
                              >
                                {isCopied ? "Copied" : "Copy"}
                              </button>
                            </li>
                          );
                        })}
                      </ol>
                    )
                  )}
                </div>
              </div>
            </section>
          </main>
        </div>
      )}
    </div>
  );
}
