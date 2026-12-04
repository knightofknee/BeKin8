// lib/tourShare.ts
// The welcome tour's Share step (components/tutorial/TourDemos ShareDemo) shows the Share button
// that sits under a lit beacon. Tapping it there does the real thing when there is a real thing to
// do: with the user's beacon lit, Home opens the real share sheet; with nothing lit, the step
// opens the same sheet as an example that sends nothing. Home keeps `lit` current and listens.
let lit = false;
const subs = new Set<() => void>();

export const setTourBeaconLit = (v: boolean) => { lit = v; };
export const isTourBeaconLit = () => lit;
/** Home: open the real share sheet when the tour's Share button is tapped with a beacon lit. */
export function onTourShare(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}
export const requestTourShare = () => subs.forEach((cb) => cb());
