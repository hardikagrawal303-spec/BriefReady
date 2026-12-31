import { useEffect, useRef } from "react";
import { findQuoteSpan } from "../quoteMatch";

interface HighlightedTextProps {
  text: string;
  activeQuote: string | null;
  highlightTone: "confirmed" | "unclear" | "excluded" | null;
  highlightVersion: number;
}

export function HighlightedText({
  text,
  activeQuote,
  highlightTone,
  highlightVersion,
}: HighlightedTextProps) {
  const markRef = useRef<HTMLElement | null>(null);
  const span = findQuoteSpan(activeQuote, text);

  useEffect(() => {
    if (span && markRef.current) {
      markRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeQuote, highlightVersion, span?.start, span?.end]);

  if (!span) {
    return <p className="request-document">{text}</p>;
  }

  const before = text.slice(0, span.start);
  const matched = text.slice(span.start, span.end);
  const after = text.slice(span.end);
  const toneClass = highlightTone ? `quote-mark quote-mark--${highlightTone}` : "quote-mark";

  return (
    <p className="request-document">
      {before}
      <mark ref={markRef} className={toneClass}>
        {matched}
      </mark>
      {after}
    </p>
  );
}
