// lib/pendingUndo.ts
// Undo for removals (Brian, 2026-12-06): a removed thing turns into an Undo row in its own place
// (components/UndoRow) instead of asking first. Deleting something I wrote (a post, comment, chat
// message, list, complaint, friend group) still asks first AND then leaves the Undo row.
//
// The removal is held here and only really happens when its Undo row goes away: when I leave the
// screen that made it, the app goes to the background, or that screen unmounts. Until then the
// thing is untouched on the server and Undo just drops it from here. One key per thing
// ("post:<id>", "comment:<id>", ...), so every screen that draws the same thing shows the same row.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Alert, AppState } from "react-native";
import { useFocusEffect } from "expo-router";

export type Pending = {
  /** What the Undo row says, e.g. Deleted "Pizza night". */
  label: string;
  /** The real removal. Runs once, when the row goes away. */
  commit: () => unknown;
  /** The screen that made it (useUndoOwner); leaving that screen commits it. */
  owner: string;
  /** Title of the alert if the commit fails. */
  failTitle?: string;
  /** For a removal that already happened (unblock): Undo runs this to put it back. */
  onUndo?: () => unknown;
};

let entries: ReadonlyMap<string, Pending> = new Map();
const listeners = new Set<() => void>();
const publish = (next: ReadonlyMap<string, Pending>) => {
  entries = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

export function schedulePending(key: string, p: Pending): void {
  const m = new Map(entries);
  m.set(key, p);
  publish(m);
}

/** Undo: the removal never happens. */
export function undoPending(key: string): void {
  const p = entries.get(key);
  if (!p) return;
  const m = new Map(entries);
  m.delete(key);
  publish(m);
  if (p.onUndo) {
    Promise.resolve()
      .then(() => p.onUndo!())
      .catch((e: any) => Alert.alert("Couldn't undo that", e?.message ?? "Check your connection and try again."));
  }
}

/** Do the held removals now: one screen's, or all of them. */
export function flushPending(owner?: string): void {
  const due = [...entries].filter(([, p]) => !owner || p.owner === owner);
  if (!due.length) return;
  const m = new Map(entries);
  due.forEach(([k]) => m.delete(k));
  publish(m);
  due.forEach(([, p]) => {
    Promise.resolve()
      .then(() => p.commit())
      .catch((e: any) => Alert.alert(p.failTitle ?? "That didn't save", e?.message ?? "Check your connection and try again."));
  });
}

// Leaving the app does them all: it may never come back to the foreground.
AppState.addEventListener("change", (s) => { if (s === "background") flushPending(); });

/** Every held removal, live. Look up a thing's key to draw its Undo row. */
export function usePendingUndo(): ReadonlyMap<string, Pending> {
  return useSyncExternalStore(subscribe, () => entries, () => entries);
}

let seq = 0;
/** This screen's owner id. Its held removals happen when it loses focus or unmounts. */
export function useUndoOwner(): string {
  const [id] = useState(() => `undo-owner-${++seq}`);
  useFocusEffect(useCallback(() => () => flushPending(id), [id]));
  useEffect(() => () => flushPending(id), [id]);
  return id;
}

/** A short quote of what was removed, for the row's label. */
export function quoteOf(text: string | null | undefined, fallback = ""): string {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return fallback;
  return `“${t.length > 40 ? `${t.slice(0, 40).trimEnd()}…` : t}”`;
}
