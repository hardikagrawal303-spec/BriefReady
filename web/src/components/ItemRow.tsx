import { useState, type FormEvent } from "react";
import {
  SLOT_LABELS,
  STATUS_LABELS,
  type Item,
} from "../types";

interface ItemRowProps {
  item: Item;
  isActive: boolean;
  hasVerifiedQuote: boolean;
  onSelectQuote: (item: Item) => void;
  onSaveEdit: (itemId: string, newText: string) => void;
}

export function ItemRow({
  item,
  isActive,
  hasVerifiedQuote,
  onSelectQuote,
  onSaveEdit,
}: ItemRowProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftText, setDraftText] = useState(item.text);

  const canHighlight = item.source !== "user" && hasVerifiedQuote && item.quote !== null;

  function startEditing() {
    setDraftText(item.label === "missing" && item.source !== "user" ? "" : item.text);
    setIsEditing(true);
  }

  function cancelEditing() {
    setDraftText(item.text);
    setIsEditing(false);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = draftText.trim();
    if (!trimmed) {
      return;
    }
    onSaveEdit(item.id, trimmed);
    setIsEditing(false);
  }

  const rowClass = isActive ? "review-row review-row--active" : "review-row";

  return (
    <div id={`brief-item-${item.id}`} className={rowClass} data-slot={item.slot}>
      <div className="review-row__main">
        <div className="review-row__meta">
          <span className={`status-label status-label--${item.label}`}>
            {STATUS_LABELS[item.label]}
          </span>
          <span className="review-row__slot">{SLOT_LABELS[item.slot]}</span>
          {item.source === "user" && (
            <span className="user-tag">Added by you</span>
          )}
        </div>

        {isEditing ? (
          <form className="inline-editor" onSubmit={handleSubmit}>
            <label className="sr-only" htmlFor={`edit-${item.id}`}>
              Edit {SLOT_LABELS[item.slot]}
            </label>
            <textarea
              id={`edit-${item.id}`}
              className="inline-editor__input"
              value={draftText}
              onChange={(event) => setDraftText(event.target.value)}
              rows={2}
              autoFocus
              placeholder={`Enter ${SLOT_LABELS[item.slot].toLowerCase()} details`}
            />
            <div className="inline-editor__actions">
              <button
                type="submit"
                className="btn btn--primary btn--small"
                disabled={!draftText.trim()}
              >
                Save
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--small"
                onClick={cancelEditing}
              >
                Cancel
              </button>
            </div>
            {item.label === "confirmed" && (
              <p className="inline-editor__note">
                Saving an edit removes the client quote and changes the label to Unclear.
              </p>
            )}
          </form>
        ) : (
          <>
            {canHighlight ? (
              <button
                type="button"
                className="quote-trigger"
                aria-pressed={isActive}
                onClick={() => onSelectQuote(item)}
              >
                <span className="review-row__text review-row__text--serif">
                  {item.text}
                </span>
                <span className="quote-trigger__hint">
                  {isActive ? "Highlighted in request" : "Highlight quote in request"}
                </span>
              </button>
            ) : (
              <p
                className={
                  item.label === "missing"
                    ? "review-row__text review-row__text--muted"
                    : "review-row__text"
                }
              >
                {item.text}
              </p>
            )}
          </>
        )}
      </div>

      {!isEditing && (
        <div className="review-row__actions">
          <button
            type="button"
            className="text-btn"
            onClick={startEditing}
          >
            Edit
          </button>
        </div>
      )}
    </div>
  );
}
