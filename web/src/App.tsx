import { useEffect, useRef, useState } from "react";
import { analyseRequest } from "./api";
import { HighlightedText } from "./components/HighlightedText";
import { ItemRow } from "./components/ItemRow";
import { formatBriefText, formatQuestionsText } from "./format";
import { formatMaskSummary, maskSensitiveText } from "./masking";
import { findQuoteSpan } from "./quoteMatch";
import { SAMPLE_REQUEST } from "./sample";
import {
  CHECKLIST_SLOTS,
  MAX_REQUEST_CHARS,
  PRIORITY_HEADINGS,
  SLOT_LABELS,
  STATUS_LABELS,
  type AnalyseResponse,
  type Exclusion,
  type Item,
  type Priority,
} from "./types";

type Phase = "idle" | "loading" | "error" | "ready";
type CopyState = "idle" | "copied" | "failed";

interface ActiveHighlight {
  key: string;
  quote: string;
  tone: "confirmed" | "unclear" | "excluded";
  version: number;
}

const ITEM_ORDER: Record<Item["label"], number> = {
  confirmed: 0,
  unclear: 1,
  missing: 2,
};

function slotSummary(items: Item[], slot: (typeof CHECKLIST_SLOTS)[number]): {
  label: Item["label"];
  text: string;
  hasUserEdit: boolean;
} {
  const matching = items.filter((item) => item.slot === slot);
  if (matching.length === 0) {
    return { label: "missing", text: "Missing", hasUserEdit: false };
  }
  const hasUserEdit = matching.some((item) => item.source === "user");
  const hasConfirmed = matching.some((item) => item.label === "confirmed");
  const hasUnclear = matching.some((item) => item.label === "unclear");

  if (hasConfirmed && hasUnclear) {
    return { label: "unclear", text: "Confirmed and unclear", hasUserEdit };
  }
  if (hasConfirmed) {
    return { label: "confirmed", text: STATUS_LABELS.confirmed, hasUserEdit };
  }
  if (hasUnclear) {
    return { label: "unclear", text: STATUS_LABELS.unclear, hasUserEdit };
  }
  return { label: "missing", text: STATUS_LABELS.missing, hasUserEdit };
}

export function App() {
  const [rawInput, setRawInput] = useState("");
  const [isSample, setIsSample] = useState(false);
  const [isEditingRequest, setIsEditingRequest] = useState(true);
  const [maskedText, setMaskedText] = useState("");
  const [maskSummary, setMaskSummary] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<AnalyseResponse | null>(null);
  const [activeHighlight, setActiveHighlight] = useState<ActiveHighlight | null>(null);
  const [briefCopy, setBriefCopy] = useState<CopyState>("idle");
  const [questionsCopy, setQuestionsCopy] = useState<CopyState>("idle");
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (briefCopy === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setBriefCopy("idle"), 2400);
    return () => window.clearTimeout(timer);
  }, [briefCopy]);

  useEffect(() => {
    if (questionsCopy === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setQuestionsCopy("idle"), 2400);
    return () => window.clearTimeout(timer);
  }, [questionsCopy]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const inputTrimmedLength = rawInput.trim().length;
  const isOverLimit = rawInput.length > MAX_REQUEST_CHARS;
  const canSubmit = inputTrimmedLength > 0 && !isOverLimit && phase !== "loading";

  async function runAnalysis(sourceText: string) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const { maskedText: nextMasked, emailCount, phoneCount } =
      maskSensitiveText(sourceText);
    setMaskedText(nextMasked);
    setMaskSummary(formatMaskSummary(emailCount, phoneCount));
    setIsEditingRequest(false);
    setActiveHighlight(null);
    setErrorMessage(null);
    setPhase("loading");

    try {
      const data = await analyseRequest(nextMasked, controller.signal);
      setResult(data);
      setPhase("ready");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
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

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    void runAnalysis(rawInput);
  }

  function handleUseSample() {
    setRawInput(SAMPLE_REQUEST);
    setIsSample(true);
    setErrorMessage(null);
    setIsEditingRequest(true);
    textareaRef.current?.focus();
  }

  function handleClear() {
    abortRef.current?.abort();
    setRawInput("");
    setIsSample(false);
    setMaskedText("");
    setMaskSummary(null);
    setResult(null);
    setActiveHighlight(null);
    setErrorMessage(null);
    setPhase("idle");
    setIsEditingRequest(true);
    textareaRef.current?.focus();
  }

  function handleEditRequest() {
    setIsEditingRequest(true);
    setActiveHighlight(null);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function handleSelectItemQuote(item: Item) {
    if (!item.quote || item.source === "user") {
      return;
    }
    setActiveHighlight((prev) => {
      const key = `item:${item.id}`;
      if (prev && prev.key === key) {
        return null;
      }
      return {
        key,
        quote: item.quote ?? "",
        tone: item.label === "confirmed" ? "confirmed" : "unclear",
        version: (prev?.version ?? 0) + 1,
      };
    });
  }

  function handleSelectExclusionQuote(exclusion: Exclusion, index: number) {
    setActiveHighlight((prev) => {
      const key = `exclusion:${index}`;
      if (prev && prev.key === key) {
        return null;
      }
      return {
        key,
        quote: exclusion.quote,
        tone: "excluded",
        version: (prev?.version ?? 0) + 1,
      };
    });
  }

  function handleSaveEdit(itemId: string, newText: string) {
    setResult((prev) => {
      if (!prev) {
        return prev;
      }
      const nextItems = prev.items.map((item) => {
        if (item.id !== itemId) {
          return item;
        }
        return {
          ...item,
          text: newText,
          label: "unclear" as const,
          quote: null,
          source: "user" as const,
        };
      });
      return { ...prev, items: nextItems };
    });
    setActiveHighlight((prev) =>
      prev?.key === `item:${itemId}` ? null : prev
    );
  }

  function handleJumpToSlot(slot: (typeof CHECKLIST_SLOTS)[number]) {
    if (!result) {
      return;
    }
    const target = result.items.find((item) => item.slot === slot);
    if (!target) {
      return;
    }
    const element = document.getElementById(`brief-item-${target.id}`);
    element?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function copyText(
    text: string,
    setStatus: (status: CopyState) => void
  ) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  const orderedItems = result
    ? [...result.items].sort((a, b) => ITEM_ORDER[a.label] - ITEM_ORDER[b.label])
    : [];

  const confirmedCount = orderedItems.filter((i) => i.label === "confirmed").length;
  const unclearCount = orderedItems.filter((i) => i.label === "unclear").length;
  const missingCount = orderedItems.filter((i) => i.label === "missing").length;
  const excludedCount = result?.exclusions.length ?? 0;

  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar__inner">
          <div className="brand">
            <h1 className="brand__name">BriefReady</h1>
            <p className="brand__tagline">
              Turn one client request into a reviewable brief.
            </p>
          </div>

          {phase === "ready" && result && (
            <div className="topbar__actions">
              {isSample && <span className="sample-tag">Sample</span>}
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() =>
                  void copyText(
                    formatBriefText(result.items, result.exclusions, isSample),
                    setBriefCopy
                  )
                }
              >
                {briefCopy === "copied"
                  ? "Brief copied"
                  : briefCopy === "failed"
                    ? "Could not copy"
                    : "Copy brief"}
              </button>
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() =>
                  void copyText(
                    formatQuestionsText(result.questions, isSample),
                    setQuestionsCopy
                  )
                }
              >
                {questionsCopy === "copied"
                  ? "Questions copied"
                  : questionsCopy === "failed"
                    ? "Could not copy"
                    : "Copy questions"}
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="workspace">
        <section className="pane-request" aria-label="Client request">
          <div className="surface">
            <div className="pane-header">
              <div className="pane-header__title-group">
                <h2 className="section-title">Client request</h2>
                {isSample && <span className="sample-tag">Sample</span>}
              </div>
              {!isEditingRequest && phase !== "loading" && (
                <button
                  type="button"
                  className="text-btn"
                  onClick={handleEditRequest}
                >
                  Edit request
                </button>
              )}
            </div>

            {isEditingRequest ? (
              <form className="request-form" onSubmit={handleSubmit}>
                <label className="sr-only" htmlFor="client-request-input">
                  Paste client project request
                </label>
                <textarea
                  ref={textareaRef}
                  id="client-request-input"
                  className="request-textarea"
                  value={rawInput}
                  onChange={(event) => {
                    setRawInput(event.target.value);
                    if (isSample && event.target.value !== SAMPLE_REQUEST) {
                      setIsSample(false);
                    }
                  }}
                  placeholder="Paste the client's email, message, or project request here."
                  maxLength={MAX_REQUEST_CHARS}
                  rows={11}
                />

                <div className="request-meta">
                  <p className="privacy-note">
                    Emails and phone numbers are masked in your browser before sending.
                  </p>
                  <span
                    className={
                      rawInput.length >= MAX_REQUEST_CHARS
                        ? "char-count char-count--limit"
                        : "char-count"
                    }
                  >
                    {rawInput.length.toLocaleString()} / {MAX_REQUEST_CHARS.toLocaleString()}
                  </span>
                </div>

                <div className="form-actions">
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
            ) : (
              <div className="request-preview">
                <HighlightedText
                  text={maskedText}
                  activeQuote={activeHighlight?.quote ?? null}
                  highlightTone={activeHighlight?.tone ?? null}
                  highlightVersion={activeHighlight?.version ?? 0}
                />
                {maskSummary && (
                  <p className="mask-note" role="status">
                    {maskSummary}
                  </p>
                )}
                {activeHighlight && (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => setActiveHighlight(null)}
                  >
                    Clear highlight
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        <section className="pane-review" aria-label="Brief review">
          <div className="surface surface--sheet">
            {phase === "idle" && (
              <div className="empty-state">
                <h2 className="section-title">Brief review</h2>
                <p className="empty-state__lead">
                  Paste a client request on the left and select{" "}
                  <strong>Review request</strong> to separate confirmed quotes from
                  unclear wording, missing details, and exclusions.
                </p>

                <div className="empty-statuses">
                  <div className="empty-statuses__row">
                    <span className="status-label status-label--confirmed">
                      Confirmed
                    </span>
                    <span className="empty-statuses__desc">
                      Exact client wording verified against the request.
                    </span>
                  </div>
                  <div className="empty-statuses__row">
                    <span className="status-label status-label--unclear">
                      Unclear
                    </span>
                    <span className="empty-statuses__desc">
                      Vague terms, negated wording, unverified quotes, or edits you add.
                    </span>
                  </div>
                  <div className="empty-statuses__row">
                    <span className="status-label status-label--missing">
                      Missing
                    </span>
                    <span className="empty-statuses__desc">
                      Checklist details not mentioned in the request.
                    </span>
                  </div>
                  <div className="empty-statuses__row">
                    <span className="status-label status-label--excluded">
                      Excluded
                    </span>
                    <span className="empty-statuses__desc">
                      Things the client explicitly says they do not want.
                    </span>
                  </div>
                </div>

                <div className="sheet-divider" />

                <h3 className="subsection-title">Checklist covered</h3>
                <ul className="checklist-preview">
                  {CHECKLIST_SLOTS.map((slot) => (
                    <li key={slot} className="checklist-preview__item">
                      {SLOT_LABELS[slot]}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {phase === "loading" && (
              <div className="state-block" role="status" aria-live="polite">
                <h2 className="section-title">Reviewing request</h2>
                <p className="state-block__body">
                  Checking your masked request against the ten checklist slots, verifying
                  every quote, and preparing questions for anything unclear or missing.
                </p>
              </div>
            )}

            {phase === "error" && (
              <div className="state-block state-block--error" role="alert">
                <h2 className="section-title">Could not complete review</h2>
                <p className="state-block__body">{errorMessage}</p>
                <p className="state-block__hint">
                  Your request text has been kept. You can retry now or edit it first.
                </p>
                <div className="form-actions">
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => void runAnalysis(rawInput)}
                  >
                    Retry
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
              <>
                <div className="sheet-section">
                  <div className="pane-header">
                    <div className="pane-header__title-group">
                      <h2 className="section-title">Brief</h2>
                      {isSample && <span className="sample-tag">Sample</span>}
                    </div>
                    <p className="summary-line">
                      {confirmedCount} confirmed · {unclearCount} unclear ·{" "}
                      {missingCount} missing · {excludedCount} excluded
                    </p>
                  </div>

                  <div className="rows">
                    {orderedItems.map((item) => {
                      const hasVerifiedQuote =
                        item.quote !== null &&
                        findQuoteSpan(item.quote, maskedText) !== null;
                      return (
                        <ItemRow
                          key={item.id}
                          item={item}
                          isActive={activeHighlight?.key === `item:${item.id}`}
                          hasVerifiedQuote={hasVerifiedQuote}
                          onSelectQuote={handleSelectItemQuote}
                          onSaveEdit={handleSaveEdit}
                        />
                      );
                    })}
                  </div>
                </div>

                {result.exclusions.length > 0 && (
                  <div className="sheet-section">
                    <div className="pane-header">
                      <h2 className="section-title">Excluded</h2>
                      <p className="summary-line">
                        Explicitly ruled out in the request
                      </p>
                    </div>
                    <div className="rows">
                      {result.exclusions.map((exclusion, index) => {
                        const key = `exclusion:${index}`;
                        const isActive = activeHighlight?.key === key;
                        const canHighlight =
                          findQuoteSpan(exclusion.quote, maskedText) !== null;

                        return (
                          <div
                            key={`${exclusion.quote}-${index}`}
                            className={
                              isActive ? "review-row review-row--active" : "review-row"
                            }
                          >
                            <div className="review-row__main">
                              <div className="review-row__meta">
                                <span className="status-label status-label--excluded">
                                  Excluded
                                </span>
                              </div>
                              {canHighlight ? (
                                <button
                                  type="button"
                                  className="quote-trigger"
                                  aria-pressed={isActive}
                                  onClick={() =>
                                    handleSelectExclusionQuote(exclusion, index)
                                  }
                                >
                                  <span className="review-row__text review-row__text--serif">
                                    {exclusion.text}
                                  </span>
                                  <span className="quote-trigger__hint">
                                    {isActive
                                      ? "Highlighted in request"
                                      : "Highlight quote in request"}
                                  </span>
                                </button>
                              ) : (
                                <p className="review-row__text review-row__text--serif">
                                  {exclusion.text}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="sheet-section">
                  <div className="pane-header">
                    <h2 className="section-title">Deliverables checklist</h2>
                    <p className="summary-line">10 core brief slots</p>
                  </div>
                  <ul className="checklist">
                    {CHECKLIST_SLOTS.map((slot) => {
                      const summary = slotSummary(result.items, slot);
                      return (
                        <li key={slot} className="checklist__row">
                          <button
                            type="button"
                            className="checklist__button"
                            onClick={() => handleJumpToSlot(slot)}
                          >
                            <span className="checklist__slot">
                              {SLOT_LABELS[slot]}
                            </span>
                            <span className="checklist__status-group">
                              {summary.hasUserEdit && (
                                <span className="user-tag">Added by you</span>
                              )}
                              <span
                                className={`status-label status-label--${summary.label}`}
                              >
                                {summary.text}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div className="sheet-section sheet-section--last">
                  <div className="pane-header">
                    <h2 className="section-title">Client questions</h2>
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() =>
                        void copyText(
                          formatQuestionsText(result.questions, isSample),
                          setQuestionsCopy
                        )
                      }
                    >
                      {questionsCopy === "copied"
                        ? "Questions copied"
                        : questionsCopy === "failed"
                          ? "Could not copy"
                          : "Copy questions"}
                    </button>
                  </div>

                  {result.questions.length === 0 ? (
                    <p className="empty-state__lead">
                      No open questions remain for this request.
                    </p>
                  ) : (
                    ([1, 2, 3] as Priority[]).map((priority) => {
                      const group = result.questions.filter(
                        (question) => question.priority === priority
                      );
                      if (group.length === 0) {
                        return null;
                      }
                      return (
                        <div key={priority} className="question-group">
                          <h3 className="question-group__title">
                            {PRIORITY_HEADINGS[priority]}
                          </h3>
                          <ol className="question-list">
                            {group.map((question) => (
                              <li
                                key={question.item_id}
                                className="question-list__item"
                              >
                                {question.text}
                              </li>
                            ))}
                          </ol>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
