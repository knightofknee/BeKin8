// lib/postFormat.ts
// How a post reads in a LIST (Feed and Search share these so the two never drift apart).

/** A post is "long" for a list past this much text: it shows CLAMP_LINES lines and a Read more. */
export const CLAMP_LINES = 9;
export const isLong = (text: string) => text.length > 520 || text.split("\n").length > CLAMP_LINES;

const DAY = 24 * 60;
const oldDate = (d: Date, now: Date, month: "short" | "long") =>
  d.toLocaleDateString(
    undefined,
    d.getFullYear() === now.getFullYear() ? { month, day: "numeric" } : { month, day: "numeric", year: "numeric" }
  );

/** "now", "12m", "3h", "4d", then "Oct 9" / "Oct 9, 2025" past six days: for a list, at a glance. */
export function shortWhen(d: Date, now: Date = new Date()): string {
  const mins = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  if (mins < DAY) return `${Math.floor(mins / 60)}h`;
  if (mins < 7 * DAY) return `${Math.floor(mins / DAY)}d`;
  return oldDate(d, now, "short");
}

/** The same, spelled out, for the opened post where there is room: "3 hours ago", "October 9". */
export function longWhen(d: Date, now: Date = new Date()): string {
  const mins = Math.floor((now.getTime() - d.getTime()) / 60_000);
  const ago = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (mins < 1) return "Just now";
  if (mins < 60) return ago(mins, "minute");
  if (mins < DAY) return ago(Math.floor(mins / 60), "hour");
  if (mins < 7 * DAY) return ago(Math.floor(mins / DAY), "day");
  return oldDate(d, now, "long");
}

/** "Comment", "1 comment", "7 comments". */
export const commentLabel = (n?: number) => (n ? `${n} ${n === 1 ? "comment" : "comments"}` : "Comment");
