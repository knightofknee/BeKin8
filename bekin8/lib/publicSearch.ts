// lib/publicSearch.ts
// Small helpers shared by the Search tab and the profile screen.

/**
 * Splits text into lowercase words EXACTLY as the server does when it stamps a post's
 * `searchTokens` (functions/src/searchText.ts, tokenize). Keep the two in step: a typed word only
 * matches a stored word when both were cut the same way.
 */
export function tokenize(text: string): string[] {
  let s = String(text || '').toLowerCase();
  try { s = s.normalize('NFKD').replace(/[̀-ͯ]/g, ''); } catch { /* keep as is */ }
  s = s.replace(/['‘’]/g, '');
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of s.split(/[^a-z0-9À-῿぀-퟿]+/)) {
    if (w.length < 2 || w.length > 32 || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  return out;
}

/**
 * Firestore can match ONE whole word per query (array-contains). The longest typed word is the
 * one sent to the server, since it is usually the rarest; the others are checked on the phone.
 */
export function splitQueryWords(text: string): { key: string | null; rest: string[] } {
  const words = tokenize(text);
  if (words.length === 0) return { key: null, rest: [] };
  let key = words[0];
  for (const w of words) if (w.length > key.length) key = w;
  return { key, rest: words.filter((w) => w !== key) };
}

/** Do the remaining typed words all appear in this post? (Whole word, or the start of one.) */
export function matchesRest(rest: string[], tokens: unknown, title: string, content: string): boolean {
  if (rest.length === 0) return true;
  const stored: string[] = Array.isArray(tokens) ? (tokens as string[]) : [];
  // The stored list is capped, so a long post is also checked against its own text.
  const full = stored.length >= 300 ? tokenize(`${title} ${content}`) : stored;
  return rest.every((w) => full.some((t) => typeof t === 'string' && t.startsWith(w)));
}

/** "1 follower", "12 followers", "1.2k followers". Null when the count is not known yet. */
export function followerLabel(count: unknown): string | null {
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return null;
  const n = Math.floor(count);
  if (n === 1) return '1 follower';
  if (n < 1000) return `${n} followers`;
  const k = n / 1000;
  return `${k >= 100 ? Math.round(k) : Math.round(k * 10) / 10}k followers`;
}
