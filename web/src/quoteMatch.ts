export interface QuoteSpan {
  start: number;
  end: number;
}

export interface QuoteAnnotation {
  key: string;
  quote: string;
  tone: "confirmed" | "unclear" | "excluded";
  start: number;
  end: number;
}

const MIN_QUOTE_LENGTH = 2;

const TONE_PRIORITY: Record<QuoteAnnotation["tone"], number> = {
  excluded: 3,
  confirmed: 2,
  unclear: 1,
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Mirrors backend whole-word quote matching: case- and whitespace-insensitive,
 * minimum 2 characters after collapsing whitespace.
 */
export function findQuoteSpan(
  quote: string | null | undefined,
  sourceText: string
): QuoteSpan | null {
  if (!quote || !sourceText) {
    return null;
  }

  const collapsed = quote.trim().replace(/\s+/g, " ");
  if (collapsed.length < MIN_QUOTE_LENGTH) {
    return null;
  }

  const tokens = collapsed.split(" ").map(escapeRegex);
  const core = tokens.join("\\s+");

  let pattern: RegExp;
  try {
    pattern = new RegExp(`(?<!\\w)${core}(?!\\w)`, "i");
  } catch {
    return null;
  }

  const match = pattern.exec(sourceText);
  if (!match || match.index === undefined) {
    return null;
  }

  return {
    start: match.index,
    end: match.index + match[0].length,
  };
}

/**
 * Resolves verified quote annotations into a non-overlapping sorted list.
 * The currently selected quote always wins any overlap so its full highlight renders.
 */
export function resolveQuoteAnnotations(
  candidates: Array<{
    key: string;
    quote: string | null | undefined;
    tone: "confirmed" | "unclear" | "excluded";
  }>,
  sourceText: string,
  activeKey: string | null
): QuoteAnnotation[] {
  const matched: QuoteAnnotation[] = [];

  for (const candidate of candidates) {
    const span = findQuoteSpan(candidate.quote, sourceText);
    if (!span || !candidate.quote) {
      continue;
    }
    matched.push({
      key: candidate.key,
      quote: candidate.quote,
      tone: candidate.tone,
      start: span.start,
      end: span.end,
    });
  }

  matched.sort((a, b) => {
    const aActive = a.key === activeKey ? 1 : 0;
    const bActive = b.key === activeKey ? 1 : 0;
    if (aActive !== bActive) {
      return bActive - aActive;
    }
    const prioDiff = TONE_PRIORITY[b.tone] - TONE_PRIORITY[a.tone];
    if (prioDiff !== 0) {
      return prioDiff;
    }
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) {
      return lenDiff;
    }
    return a.start - b.start;
  });

  const accepted: QuoteAnnotation[] = [];
  for (const item of matched) {
    const overlaps = accepted.some(
      (existing) => item.start < existing.end && item.end > existing.start
    );
    if (!overlaps) {
      accepted.push(item);
    }
  }

  return accepted.sort((a, b) => a.start - b.start);
}
