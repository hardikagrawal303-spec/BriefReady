export interface QuoteSpan {
  start: number;
  end: number;
}

const MIN_QUOTE_LENGTH = 2;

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
