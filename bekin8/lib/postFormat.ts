// lib/postFormat.ts
// How a post reads in a LIST (Feed and Search share these so the two never drift apart).

/** A post is "long" for a list past this much text: it shows CLAMP_LINES lines and a Read more. */
export const CLAMP_LINES = 9;
export const isLong = (text: string) => text.length > 520 || text.split("\n").length > CLAMP_LINES;

/** "now", "12m", "3h", "Tue", "Oct 9", "Oct 9, 2025": how long ago, at a glance. */
export function shortWhen(d: Date, now: Date = new Date()): string {
  const mins = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)}h`;
  if (mins < 6 * 24 * 60) return d.toLocaleDateString(undefined, { weekday: "short" });
  return d.toLocaleDateString(
    undefined,
    d.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }
  );
}

/** "Comment", "1 comment", "7 comments". */
export const commentLabel = (n?: number) => (n ? `${n} ${n === 1 ? "comment" : "comments"}` : "Comment");
