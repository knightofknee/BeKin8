// functions/src/blockedUsers.ts
//
// The people I blocked, by name, for the Blocked list in Advanced Settings (app/blocked.tsx).
// The client cannot read a blocked person's profile (Profiles are audience-scoped, and a block
// takes them out of my audience), so the names come from here: only uid, username and display
// name, and only for uids in the CALLER's own users/{uid}/blocks.
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

type Blocked = { uid: string; username: string; displayName: string; blockedAt: number };

export const listBlockedUsers = onCall<unknown, Promise<{ users: Blocked[] }>>(
  { enforceAppCheck: true },
  async (req) => {
    const me = req.auth?.uid;
    if (!me) throw new HttpsError('unauthenticated', 'Sign in required.');
    const blocks = await db.collection('users').doc(me).collection('blocks').limit(500).get();
    const users = await Promise.all(
      blocks.docs.map(async (b): Promise<Blocked> => {
        const p = (await db.collection('Profiles').doc(b.id).get()).data() as any;
        const at = (b.data() as any)?.blockedAt;
        return {
          uid: b.id,
          username: String(p?.username || ''),
          displayName: String(p?.displayName || ''),
          blockedAt: typeof at?.toMillis === 'function' ? at.toMillis() : 0,
        };
      })
    );
    users.sort((a, b) => b.blockedAt - a.blockedAt);
    return { users };
  }
);
