const BENGALI_TO_ASCII_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function normalizeSearchDigits(value: string): string {
  return value.replace(/[০-৯]/g, (ch) => BENGALI_TO_ASCII_DIGITS[ch] ?? ch);
}

/**
 * Matches a text/ID field against a search query, supporting both English and
 * Bengali digits as well as optional spaces/hyphens inside ID or phone numbers.
 */
export function matchesSearchField(
  value: string | undefined,
  rawQuery: string
): boolean {
  if (!value) return false;
  const qLower = rawQuery.trim().toLowerCase();
  if (!qLower) return true;

  const valLower = value.toLowerCase();
  if (valLower.includes(qLower)) return true;

  const valNorm = normalizeSearchDigits(valLower);
  const qNorm = normalizeSearchDigits(qLower);
  if (valNorm.includes(qNorm)) return true;

  const qCompact = qNorm.replace(/[\s-]+/g, '');
  if (qCompact.length >= 3) {
    const valCompact = valNorm.replace(/[\s-]+/g, '');
    if (valCompact.includes(qCompact)) return true;
  }

  return false;
}

/**
 * Parses a search query to check whether the user is querying 1-based serial numbers
 * (e.g., "১,৪,৫,৭", "1, 4, 5, 7", "১,৪,", "৪", "4").
 * Returns a Set of requested 1-based serial numbers, or null to fall back to normal text search.
 */
export function parseSerialNumberQuery(
  rawQuery: string,
  listLength: number,
  hasExactIdMatch = false
): Set<number> | null {
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  const normalized = normalizeSearchDigits(trimmed).replace(/[،、，]+/g, ',');

  const hasSeparator = normalized.includes(',') || /\s+/.test(normalized);
  const tokens = normalized
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) return null;

  // Comma or space-separated list of serial numbers (e.g., "১,৪,৫,৭" or "1, 4,")
  if (hasSeparator) {
    if (!tokens.every((t) => /^[1-9]\d*$/.test(t))) {
      return null;
    }
    const serials = new Set<number>();
    tokens.forEach((t) => {
      const n = Number.parseInt(t, 10);
      if (n >= 1) serials.add(n);
    });
    return serials.size > 0 ? serials : null;
  }

  // Single token: ignore leading zeros (e.g., "001" card no. or "017..." phone/NID)
  const single = tokens[0];
  if (!/^[1-9]\d*$/.test(single)) {
    return null;
  }

  const num = Number.parseInt(single, 10);

  // Preserve exact card/NID matches and fall back to text search when the number
  // exceeds the list length (e.g., Card "201", partial/full NID, or phone number)
  if (hasExactIdMatch || num > listLength) {
    return null;
  }

  return new Set([num]);
}

export function filterListWithSerialSearch<T>(
  items: T[],
  rawQuery: string,
  textMatcher: (item: T, normalizedLowerQuery: string) => boolean,
  getExactIds?: (item: T) => string | Array<string | undefined>
): T[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return items;

  const trimmedNorm = normalizeSearchDigits(trimmed.toLowerCase()).replace(
    /[\s-]+/g,
    ''
  );

  const hasExactIdMatch =
    Boolean(getExactIds) &&
    items.some((item) => {
      const raw = getExactIds?.(item);
      const candidates = Array.isArray(raw) ? raw : [raw];
      return candidates.some((id) => {
        if (!id) return false;
        const idNorm = normalizeSearchDigits(id.trim().toLowerCase()).replace(
          /[\s-]+/g,
          ''
        );
        return idNorm.length > 0 && idNorm === trimmedNorm;
      });
    });

  const serialSet = parseSerialNumberQuery(
    trimmed,
    items.length,
    hasExactIdMatch
  );
  if (serialSet) {
    return items.filter((_, idx) => serialSet.has(idx + 1));
  }

  const trimmedLower = trimmed.toLowerCase();
  return items.filter((item) => textMatcher(item, trimmedLower));
}

export function normalizeIdentifier(value: string | undefined): string {
  if (!value) return '';
  return normalizeSearchDigits(value.trim().toLowerCase()).replace(/[\s-]+/g, '');
}

export function findMemberByNidOrPhone<
  T extends { nidNumber?: string; phone?: string }
>(members: T[], phoneInput: string, nidInput: string): T | null {
  const normPhone = normalizeIdentifier(phoneInput);
  const normNid = normalizeIdentifier(nidInput);
  if (!normPhone && !normNid) return null;

  return (
    members.find((m) => {
      const mPhone = normalizeIdentifier(m.phone);
      const mNid = normalizeIdentifier(m.nidNumber);
      const phoneMatch =
        normPhone.length > 0 && mPhone.length > 0 && mPhone === normPhone;
      const nidMatch =
        normNid.length > 0 && mNid.length > 0 && mNid === normNid;
      return phoneMatch || nidMatch;
    }) ?? null
  );
}
