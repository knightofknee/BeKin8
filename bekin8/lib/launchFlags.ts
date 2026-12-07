// lib/launchFlags.ts
// A notification tap goes first (Brian, 2026-12-06: "if there's a notification with shit to do, WE
// DO THE SHIT"). When one opened or reached the app this launch, the auto-shown tour waits for the
// next launch, and a tour that was running is closed without counting as seen, so it comes back
// next time too. In memory only: a new launch starts clean.
let fromNotification = false;
let tourInterrupted = false;

export function markOpenedByNotification(): void { fromNotification = true; }
export function openedByNotification(): boolean { return fromNotification; }

/** Call right before ending a tour for a notification; the tour's close then marks nothing seen. */
export function markTourInterrupted(): void { tourInterrupted = true; }
export function takeTourInterrupted(): boolean {
  const v = tourInterrupted;
  tourInterrupted = false;
  return v;
}
