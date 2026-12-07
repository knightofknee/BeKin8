// lib/beaconTz.ts
// A beacon's day and time are its OWNER's (Brian, 2026-12-06). Someone in the same time zone sees
// nothing extra. Someone in another one sees the owner's day, and the owner's zone after the time
// ("7:00 PM CST"), instead of the day silently sliding to the one before.
//
// startAt is always written as the owner's local midnight, so its UTC clock time IS the owner's
// offset (the same reading as functions/src/beaconWhen.ts ownerOffsetMin). That also holds across
// a daylight-saving change, which the tzOffsetMin written at light time does not.

/** The viewer is in the owner's zone when the beacon's midnight is a midnight here too. */
export function inOwnerZone(startMs: number): boolean {
  if (!startMs) return true;
  const d = new Date(startMs);
  return d.getHours() === 0 && d.getMinutes() === 0;
}

/** Minutes EAST of UTC for the owner (UTC-6 = -360), read off startAt. */
function ownerOffsetMin(startMs: number): number {
  const d = new Date(startMs);
  let off = -(d.getUTCHours() * 60 + d.getUTCMinutes());
  if (off <= -11 * 60) off += 24 * 60;
  return off;
}

/** The owner's calendar day as a date HERE (this device's midnight of that day), for day labels. */
export function ownerDay(startMs: number): Date {
  if (inOwnerZone(startMs)) return new Date(startMs);
  const o = new Date(startMs + ownerOffsetMin(startMs) * 60_000);
  return new Date(o.getUTCFullYear(), o.getUTCMonth(), o.getUTCDate());
}

/** "CST" (or "UTC-6" when the beacon carries no zone name); '' for a viewer in the owner's zone. */
export function ownerZoneLabel(startMs: number, tz?: unknown): string {
  if (!startMs || inOwnerZone(startMs)) return "";
  if (typeof tz === "string" && tz) {
    try {
      const part = new Intl.DateTimeFormat(undefined, { timeZone: tz, timeZoneName: "short" })
        .formatToParts(new Date(startMs))
        .find((p) => p.type === "timeZoneName")?.value;
      if (part) return part;
    } catch {
      // unknown zone name on this device: the offset below
    }
  }
  const off = ownerOffsetMin(startMs);
  const h = Math.floor(Math.abs(off) / 60);
  const m = Math.abs(off) % 60;
  return `UTC${off < 0 ? "-" : "+"}${h}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
}

/** This device's zone name ("America/Chicago") to store on a beacon, or null. */
export function localZoneName(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}
