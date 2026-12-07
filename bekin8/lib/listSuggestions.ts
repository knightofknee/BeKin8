// lib/listSuggestions.ts
// Suggestions for someone's list (Brian, 2026-12-06).
//
// One inbox per list: Profiles/{owner}/lists/{listId}/suggestions/{suggesterUid}. The doc id is the
// suggester, so each person has ONE suggestion per list; suggesting again replaces it (and starts
// its votes over). Two ways in:
//   - a post that shares the list with "Take suggestions" on (Posts.takeSuggestions): the suggestion
//     is public (everyone who can see the post sees it and can +1 it) and carries the postId;
//   - the list on the owner's profile: private, only the owner and the suggester see it.
// The owner sees every open one on their own list and can Add it (appended to the list) or Dismiss
// it (gone, no notice). Adding tells the suggester in their bell; a new suggestion tells the owner
// (functions/src/listSuggestions.ts). Rules: firestore.rules, Profiles/lists/suggestions.
import { useEffect, useState } from "react";
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { auth, db } from "../firebase.config";

export const SUGGESTION_MAX = 120;

export type Suggestion = {
  id: string; // = the suggester's uid
  uid: string;
  name: string;
  text: string;
  link?: string;
  status: "open" | "added" | "dismissed";
  votes: string[];
  public: boolean;
  postId?: string;
  createdAt: number;
};

const col = (ownerUid: string, listId: string) => collection(db, "Profiles", ownerUid, "lists", listId, "suggestions");

function fromDoc(id: string, v: any): Suggestion {
  return {
    id,
    uid: String(v?.uid || id),
    name: String(v?.name || ""),
    text: String(v?.text || ""),
    link: typeof v?.link === "string" && v.link ? v.link : undefined,
    status: v?.status === "added" || v?.status === "dismissed" ? v.status : "open",
    votes: Array.isArray(v?.votes) ? v.votes.filter((x: unknown) => typeof x === "string") : [],
    public: v?.public === true,
    postId: typeof v?.postId === "string" ? v.postId : undefined,
    createdAt: v?.createdAt?.toMillis?.() ?? Date.now(),
  };
}

/** Most votes first, then oldest first (first to suggest it wins a tie). */
export function sortSuggestions(list: Suggestion[]): Suggestion[] {
  return [...list].sort((a, b) => b.votes.length - a.votes.length || a.createdAt - b.createdAt);
}

/**
 * The suggestions to show. On a post: the public ones made on that post, plus my own (even if it
 * came from the profile). For the owner on their profile: every one on the list.
 */
export function useSuggestions(
  ownerUid: string | null | undefined,
  listId: string | null | undefined,
  opts: { postId?: string | null; owner?: boolean }
): { items: Suggestion[]; loaded: boolean } {
  const me = auth.currentUser?.uid ?? null;
  const [pub, setPub] = useState<Suggestion[]>([]);
  const [mine, setMine] = useState<Suggestion | null>(null);
  const [loaded, setLoaded] = useState(false);
  const postId = opts.postId ?? null;
  const owner = !!opts.owner;

  useEffect(() => {
    setPub([]);
    setLoaded(false);
    if (!ownerUid || !listId || !me) return;
    const q = owner
      ? query(col(ownerUid, listId))
      : postId
        ? query(col(ownerUid, listId), where("postId", "==", postId), where("public", "==", true))
        : null;
    if (!q) { setLoaded(true); return; }
    return onSnapshot(
      q,
      (snap) => { setPub(snap.docs.map((d) => fromDoc(d.id, d.data()))); setLoaded(true); },
      () => { setPub([]); setLoaded(true); }
    );
  }, [ownerUid, listId, me, owner, postId]);

  useEffect(() => {
    setMine(null);
    if (!ownerUid || !listId || !me || owner) return;
    return onSnapshot(
      doc(col(ownerUid, listId), me),
      (snap) => setMine(snap.exists() ? fromDoc(snap.id, snap.data()) : null),
      () => setMine(null)
    );
  }, [ownerUid, listId, me, owner]);

  const all = new Map<string, Suggestion>();
  pub.forEach((s) => all.set(s.id, s));
  if (mine) all.set(mine.id, mine);
  return { items: sortSuggestions(Array.from(all.values()).filter((s) => s.status !== "dismissed")), loaded };
}

/** Make (or replace) my suggestion for a list. */
export async function suggest(
  ownerUid: string,
  listId: string,
  input: { text: string; link?: string; name: string },
  where_: { postId?: string | null }
): Promise<void> {
  const me = auth.currentUser?.uid;
  if (!me) throw new Error("Sign in first.");
  const text = input.text.trim().slice(0, SUGGESTION_MAX);
  if (!text) throw new Error("Write a suggestion first.");
  const link = (input.link || "").trim().slice(0, 300);
  await setDoc(doc(col(ownerUid, listId), me), {
    uid: me,
    name: input.name.slice(0, 60),
    text,
    link,
    status: "open",
    votes: [],
    public: !!where_.postId,
    postId: where_.postId || "",
    createdAt: serverTimestamp(),
  });
}

/** +1 someone's suggestion, or take my +1 back. */
export function vote(ownerUid: string, listId: string, suggestionId: string, on: boolean): Promise<void> {
  const me = auth.currentUser?.uid;
  if (!me) return Promise.resolve();
  return updateDoc(doc(col(ownerUid, listId), suggestionId), { votes: on ? arrayUnion(me) : arrayRemove(me) });
}

/** The owner adds it to the end of the list (link and all) and marks it added, in one go. */
export async function addToList(listId: string, s: Suggestion): Promise<void> {
  const me = auth.currentUser?.uid;
  if (!me) return;
  const listRef = doc(db, "Profiles", me, "lists", listId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(listRef);
    if (!snap.exists()) throw new Error("This list was deleted.");
    const items = Array.isArray((snap.data() as any)?.items) ? (snap.data() as any).items : [];
    tx.update(listRef, { items: [...items, { text: s.text, link: s.link || "" }], updatedAt: serverTimestamp() });
    tx.update(doc(col(me, listId), s.id), { status: "added", decidedAt: serverTimestamp() });
  });
}

export function dismiss(listId: string, s: Suggestion): Promise<void> {
  const me = auth.currentUser?.uid;
  if (!me) return Promise.resolve();
  return updateDoc(doc(col(me, listId), s.id), { status: "dismissed", decidedAt: serverTimestamp() });
}

/** Undo a dismiss: back to open, exactly as it was (votes, date, place in the list). */
export function undismiss(listId: string, s: Suggestion): Promise<void> {
  const me = auth.currentUser?.uid;
  if (!me) return Promise.resolve();
  return updateDoc(doc(col(me, listId), s.id), { status: "open", decidedAt: deleteField() });
}
