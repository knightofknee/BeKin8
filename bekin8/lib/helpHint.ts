// lib/helpHint.ts
// "Find the tutorial here": the FIRST time someone leaves the tour early they are taken Home and
// the "?" help button is ringed for a few seconds (app/home.tsx draws it). This is only the
// signal between the tour (components/tutorial/setupTour.tsx) and Home. A request made while Home
// is not mounted waits here and is picked up when it mounts.
type Listener = () => void;

const listeners = new Set<Listener>();
let pending = false;

/** Ask Home to point at its help button now (or as soon as it is on screen). */
export function requestHelpHint(): void {
  if (listeners.size === 0) {
    pending = true;
    return;
  }
  listeners.forEach((l) => l());
}

/** Home subscribes; a request that was waiting fires right away. Returns the unsubscribe. */
export function onHelpHint(l: Listener): () => void {
  listeners.add(l);
  if (pending) {
    pending = false;
    l();
  }
  return () => {
    listeners.delete(l);
  };
}
