// lib/activity.ts
// The in-app notifications list (the bell on Home). Entries are written by the server
// (functions/src/activity.ts) under users/{uid}/activity; this is the reading side.
import { useEffect, useState } from "react";
import { collection, doc, limit, onSnapshot, orderBy, query, where, writeBatch } from "firebase/firestore";
import { auth, db } from "../firebase.config";

export type ActivityItem = {
  id: string;
  type: "post_comment" | "follow" | "friend" | string;
  title: string;
  body: string;
  data: Record<string, string>;
  /** The other person (the follower, the commenter), when the server recorded one. */
  actorUid: string;
  read: boolean;
  at: number;
};

/** How many entries I have not seen (capped: the bell only needs "some" and a small number). */
export function useUnreadActivity(uid: string | null | undefined): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    if (!uid) return;
    return onSnapshot(
      query(collection(db, "users", uid, "activity"), where("read", "==", false), limit(10)),
      (snap) => setN(snap.size),
      () => setN(0)
    );
  }, [uid]);
  return n;
}

export function useActivity(uid: string | null | undefined): { items: ActivityItem[]; loaded: boolean } {
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setItems([]);
    setLoaded(false);
    if (!uid) return;
    return onSnapshot(
      query(collection(db, "users", uid, "activity"), orderBy("createdAt", "desc"), limit(60)),
      (snap) => {
        setItems(
          snap.docs.map((d) => {
            const v = d.data() as any;
            return {
              id: d.id,
              type: String(v?.type || ""),
              title: String(v?.title || ""),
              body: String(v?.body || ""),
              data: v?.data && typeof v.data === "object" ? v.data : {},
              actorUid: typeof v?.actorUid === "string" ? v.actorUid : "",
              read: v?.read === true,
              // A just-written entry has no server time yet: treat it as now.
              at: v?.createdAt?.toMillis?.() ?? Date.now(),
            };
          })
        );
        setLoaded(true);
      },
      () => setLoaded(true)
    );
  }, [uid]);
  return { items, loaded };
}

export async function markActivityRead(ids: string[]): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !ids.length) return;
  try {
    const batch = writeBatch(db);
    ids.slice(0, 400).forEach((id) => batch.update(doc(db, "users", uid, "activity", id), { read: true }));
    await batch.commit();
  } catch {}
}

export async function clearActivity(ids: string[]): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !ids.length) return;
  try {
    const batch = writeBatch(db);
    ids.slice(0, 400).forEach((id) => batch.delete(doc(db, "users", uid, "activity", id)));
    await batch.commit();
  } catch {}
}
