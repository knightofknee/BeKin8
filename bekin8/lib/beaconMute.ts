// lib/beaconMute.ts
// Muting one beacon chat. Beacon chats are group texts (Brian, 2026-12-06): everyone in one hears
// about every message unless they mute THAT chat, which is one tap on the speaker in the chat
// header. Stored as users/{uid}/mutedBeacons/{beaconId} (owner-only, firestore.rules); the server
// (functions/src/index.ts, the beacon chat push) skips anyone whose doc exists.
import { useEffect, useState } from "react";
import { deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "../firebase.config";

export function useBeaconMuted(beaconId: string | null | undefined): boolean {
  const uid = auth.currentUser?.uid;
  const [muted, setMuted] = useState(false);
  useEffect(() => {
    if (!uid || !beaconId) { setMuted(false); return; }
    return onSnapshot(
      doc(db, "users", uid, "mutedBeacons", beaconId),
      (snap) => setMuted(snap.exists()),
      () => setMuted(false)
    );
  }, [uid, beaconId]);
  return muted;
}

export async function setBeaconMuted(beaconId: string, muted: boolean): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const ref = doc(db, "users", uid, "mutedBeacons", beaconId);
  if (muted) await setDoc(ref, { mutedAt: serverTimestamp() });
  else await deleteDoc(ref);
}
