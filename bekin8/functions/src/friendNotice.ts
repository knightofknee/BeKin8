// functions/src/friendNotice.ts
// "Your friend is here" notices: the moment a friendship lands that the OTHER person set in motion.
//   joined    someone NEW came in through my friend link (redeemInvite)
//   linked    someone who was already on BeKin used my friend link (redeemInvite)
//   accepted  someone accepted the friend request I sent
// Until now nothing told that person. They shared a link, closed the app, and never heard that it
// worked, which is the one moment a lapsed inviter has a reason to come back and light a beacon.
//
// A notice is one doc at users/{toUid}/friendNotices/{friendUid}. The create trigger in index.ts
// (onFriendNoticeCreated) fills in the friend's name and sends the push; the app shows the
// celebration the next time it is open and deletes the doc (owner read + delete only, see rules).
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

// group = someone came in through the same group invite I did (or that I sent to several people).
export type FriendNoticeKind = 'joined' | 'linked' | 'accepted' | 'group';

export async function writeFriendNotice(toUid: string, friendUid: string, kind: FriendNoticeKind): Promise<void> {
  if (!toUid || !friendUid || toUid === friendUid) return;
  try {
    await db
      .collection('users')
      .doc(toUid)
      .collection('friendNotices')
      .doc(friendUid)
      .set({ kind, friendUid, createdAt: FieldValue.serverTimestamp() });
  } catch (err) {
    logger.warn('writeFriendNotice failed', { toUid, friendUid, kind, err });
  }
}

const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Display name + username of a friend, waiting briefly for a brand-new account's auto username. */
export async function friendNames(friendUid: string): Promise<{ name: string; username: string }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const p = ((await db.collection('Profiles').doc(friendUid).get()).data() as any) ?? {};
    const username = clean(p.username);
    const name = clean(p.displayName) || username;
    if (name) return { name, username };
    // Redeem can run before assignDefaultUsername has landed on a first launch.
    await new Promise((r) => setTimeout(r, 2500));
  }
  return { name: '', username: '' };
}
