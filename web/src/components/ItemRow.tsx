import { useState, type FormEvent } from "react";
import { SLOT_LABELS, STATUS_LABELS, type Item } from "../types";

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

  const canHighlight =
    item.source !== "user" && hasVerifiedQuote && item.quote !== null;

  function startEditing() {
    setDraftText(
      item.label === "missing" && item.source !== "user" ? "" : item.text
    );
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

  const rowClasses = [
    "brief-row",
    item.label === "missing" ? "brief-row--missing" : "",
    isActive ? "brief-row--active" : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (isEditing) {
    return (
      <div
        id={`brief-item-${item.id}`}
        className="brief-row brief-row--editing"
        data-brief-row=""
      >
        <form className="inline-edit" onSubmit={handleSubmit}>
          <span className="brief-row__slot">{SLOT_LABELS[item.slot]}</span>
          <div className="inline-edit__field">
            <label className="sr-only" htmlFor={`edit-${item.id}`}>
              Edit {SLOT_LABELS[item.slot]}
            </label>
            <input
              id={`edit-${item.id}`}
              type="text"
              className="inline-edit__input"
              value={draftText}
              onChange={(event) => setDraftText(event.target.value)}
              autoFocus
              placeholder={`Enter ${SLOT_LABELS[item.slot].toLowerCase()} details`}
            />
            {item.label === "confirmed" && (
              <span className="inline-edit__note">
                Saving removes the client quote and sets status to Unclear.
              </span>
            )}
          </div>
          <div className="inline-edit__actions">
            <button
              type="submit"
              className="btn btn--primary btn--compact"
              disabled={!draftText.trim()}
            >
              Save
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--compact"
              onClick={cancelEditing}
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div id={`brief-item-${item.id}`} className={rowClasses} data-brief-row="">
      <span className="brief-row__slot">{SLOT_LABELS[item.slot]}</span>

      <div className="brief-row__value">
        {canHighlight ? (
          <button
            type="button"
            className="brief-row__quote-btn"
            aria-pressed={isActive}
            onClick={() => onSelectQuote(item)}
            title={item.text}
          >
            <span className="brief-row__text brief-row__text--serif">
              {item.text}
            </span>
          </button>
        ) : (
          <span
            className={
              item.label === "missing"
                ? "brief-row__text brief-row__text--missing"
                : "brief-row__text"
            }
            title={item.text}
          >
            {item.text}
          </span>
        )}
        {item.source === "user" && (
          <span className="user-tag">Added by you</span>
        )}
      </div>

      <span className={`status-pill status-pill--${item.label}`}>
        <span className={`status-dot status-dot--${item.label}`} aria-hidden="true" />
        <span>{STATUS_LABELS[item.label]}</span>
      </span>

      <button
        type="button"
        className="icon-btn edit-trigger"
        onClick={startEditing}
        aria-label={`Edit ${SLOT_LABELS[item.slot]}`}
        title={`Edit ${SLOT_LABELS[item.slot]}`}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M11.6 2.4a1.4 1.4 0 0 1 2 2L5.3 12.7 2 13.6l.9-3.3 8.7-7.9Z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  );
}
