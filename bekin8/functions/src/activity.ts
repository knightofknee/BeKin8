// functions/src/activity.ts
// The in-app notifications list (the bell on Home): a history of what happened around a person's
// posts and friendships, kept under users/{uid}/activity. It is written whether or not the person
// takes PUSH notifications for that kind of thing: turning phone notifications off should not
// mean never finding out. Beacon activity is not logged here; it lives in the beacon's chat.
//
//   type          what tapping it opens (app/activity.tsx)
//   post_comment  the post, at the comment            data: { postId, commentId }
//   follow        the follower's profile               data: { username }
//   friend        the Friends tab (joined / accepted / asked)   data: { username? }
//   list_suggestion   someone suggested something for my list   data: { username, list, postId? }
//   suggestion_added  the owner added my suggestion              data: { username, list, postId? }
//
// There is no opt out: everyone gets the list. (users/{uid}.activityOff was one once; it is ignored.)
// Entries carry expiresAt (60 days) for a Firestore TTL policy on the `activity` collection group.
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

const KEEP_MS = 60 * 24 * 3_600_000;

export type Activity = {
  type: 'post_comment' | 'follow' | 'friend' | 'list_suggestion' | 'suggestion_added';
  title: string;
  body?: string;
  data?: Record<string, string>;
  /** The other person, so the list can hide entries from someone blocked later. */
  actorUid?: string;
};

/** Add one entry to a person's activity list. Best effort: never throws. `id` makes it idempotent. */
export async function logActivity(uid: string, a: Activity, id?: string): Promise<void> {
  if (!uid) return;
  try {
    const col = db.collection('users').doc(uid).collection('activity');
    const doc = {
      type: a.type,
      title: a.title.slice(0, 140),
      body: (a.body || '').slice(0, 240),
      data: a.data ?? {},
      ...(a.actorUid ? { actorUid: a.actorUid } : {}),
      read: false,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + KEEP_MS),
    };
    if (id) await col.doc(id).set(doc);
    else await col.add(doc);
  } catch (err) {
    logger.warn('logActivity failed', { uid, type: a.type, err });
  }
}

// A new follower, in the list. The optional push (Profiles/{uid}.followNotify, off by default) is
// onFollowCreatedPush in index.ts. Follows docs are {followerUid, followeeUid}, create/delete only.
export const onFollowCreatedActivity = onDocumentCreated('Follows/{followId}', async (event) => {
  const d = (event.data?.data() as any) ?? {};
  const followerUid = typeof d.followerUid === 'string' ? d.followerUid : '';
  const followeeUid = typeof d.followeeUid === 'string' ? d.followeeUid : '';
  if (!followerUid || !followeeUid || followerUid === followeeUid) return;
  const [a, b] = await db.getAll(
    db.collection('users').doc(followeeUid).collection('blocks').doc(followerUid),
    db.collection('users').doc(followerUid).collection('blocks').doc(followeeUid)
  );
  if (a.exists || b.exists) return;
  const prof = ((await db.collection('Profiles').doc(followerUid).get()).data() as any) ?? {};
  const username = String(prof.username || '').trim();
  const name = String(prof.displayName || username || 'Someone').trim();
  await logActivity(
    followeeUid,
    { type: 'follow', title: `${name} followed you`, data: username ? { username } : {}, actorUid: followerUid },
    `follow_${followerUid}`
  );
});
