// functions/src/searchText.ts
//
// Pure helpers for the Search tab (no Firebase imports on purpose): the word tokenizer behind text
// search and the "top posts" score. The triggers in search.ts use them, and tools/backfillSearch.js
// loads the compiled copy (functions/lib/searchText.js) so the backfill can never drift from what
// the triggers stamp. The client has its own copy of tokenize() in lib/publicSearch.ts; the two
// MUST split text the same way or a typed word will not match the stored one.

/** Most distinct words kept per post. Each one is an index entry, and the array rides along on
 *  every read of the post, so it is capped. Words past the cap are simply not searchable. */
export const MAX_TOKENS = 300;
const MIN_LEN = 2;
const MAX_LEN = 32;

/**
 * Lowercased distinct words of a text, in first-seen order. Accents are folded (cafe matches
 * café), apostrophes are dropped (dont matches don't), everything that is not a letter or digit
 * splits words. Words shorter than 2 or longer than 32 characters are ignored.
 */
export function tokenize(text: string): string[] {
  let s = String(text || '').toLowerCase();
  try { s = s.normalize('NFKD').replace(/[̀-ͯ]/g, ''); } catch { /* keep as is */ }
  s = s.replace(/['‘’]/g, '');
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of s.split(/[^a-z0-9À-῿぀-퟿]+/)) {
    if (w.length < MIN_LEN || w.length > MAX_LEN || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  return out;
}

/** The searchable words of a post: title first (so it survives the cap), then the body. */
export function postSearchTokens(title: unknown, content: unknown): string[] {
  return tokenize(`${typeof title === 'string' ? title : ''} ${typeof content === 'string' ? content : ''}`).slice(0, MAX_TOKENS);
}

const DAY_MS = 86_400_000;

/**
 * Engagement points from a post's comments. Only OTHER people count (the author commenting on
 * their own post earns nothing), and one person's comments stop adding after the fourth, so a
 * single chatty friend cannot carry a post: each commenter is worth 3 points for their first
 * comment and 1 more for each of the next three (6 at most).
 */
export function engagementPoints(commentsPerCommenter: Iterable<number>): number {
  let points = 0;
  for (const n of commentsPerCommenter) if (n > 0) points += 2 + Math.min(n, 4);
  return points;
}

/** Engagement points from likes (Search's swipe): 2 each, a little under a first comment's 3. */
export function likePoints(likeCount: unknown): number {
  return typeof likeCount === 'number' && likeCount > 0 ? 2 * Math.floor(likeCount) : 0;
}

/**
 * The "top posts" score. Higher is better, and it is a plain number the Search tab orders on.
 *
 *   topScore = createdAt in days + log2(1 + points)
 *
 * Recency decay without ever rewriting old posts: a newer post starts with a higher number, and
 * engagement is worth a head start measured in days. Every doubling of (1 + points) equals one day
 * of freshness: one commenter is worth 2 days, five commenters 4 days, twenty about 6. So a post
 * people talked about stays above quiet new ones for a few days and then sinks on its own.
 */
export function topScore(createdMs: number, points: number): number {
  const days = createdMs / DAY_MS;
  return Math.round((days + Math.log2(1 + Math.max(0, points))) * 1000) / 1000;
}
