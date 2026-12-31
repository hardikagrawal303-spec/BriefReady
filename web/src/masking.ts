export interface MaskResult {
  maskedText: string;
  emailCount: number;
  phoneCount: number;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

// Matches common international and local phone formats (at least 7 digits),
// while avoiding short numbers like prices ("15,000") or dates ("2026-12-31").
const PHONE_RE =
  /(?<![\w@])(?:\(?\+?\d[\d\s().-]{5,}\d)(?![\w@])/g;

function maskEmailValue(value: string): string {
  return value.replace(/[^@.]/g, "*");
}

function maskPhoneValue(value: string): string {
  return value.replace(/\d/g, "*");
}

function isLikelyPhone(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) {
    return false;
  }
  // Avoid masking ISO dates like 2026-12-31 or 31/12/2026 (only 8 digits with date pattern).
  if (/^\d{4}-\d{2}-\d{2}$/.test(candidate.trim())) {
    return false;
  }
  return true;
}

/**
 * Masks emails and phone numbers with exact same-length characters so
 * character offsets stay aligned with the original text.
 */
export function maskSensitiveText(text: string): MaskResult {
  let emailCount = 0;
  let phoneCount = 0;

  const afterEmails = text.replace(EMAIL_RE, (match) => {
    emailCount += 1;
    return maskEmailValue(match);
  });

  const maskedText = afterEmails.replace(PHONE_RE, (match) => {
    if (!isLikelyPhone(match)) {
      return match;
    }
    phoneCount += 1;
    return maskPhoneValue(match);
  });

  return { maskedText, emailCount, phoneCount };
}

export function formatMaskSummary(
  emailCount: number,
  phoneCount: number
): string | null {
  const parts: string[] = [];
  if (emailCount > 0) {
    parts.push(emailCount === 1 ? "1 email address" : `${emailCount} email addresses`);
  }
  if (phoneCount > 0) {
    parts.push(phoneCount === 1 ? "1 phone number" : `${phoneCount} phone numbers`);
  }
  if (parts.length === 0) {
    return null;
  }
  return `Masked ${parts.join(" and ")} in your browser before sending.`;
}
