// functions/src/search.ts
//
// Server-kept fields behind the Search tab (public profiles only). All of them are written here
// with the Admin SDK and refused from clients by firestore.rules:
//
//   Posts/{id}.topScore        ranking number for "Top posts" (see searchText.ts for the formula)
//   Posts/{id}.searchTokens    lowercase distinct words of title + content, for text search
//   Posts/{id}.likeCount       how many people liked it (swipe right in Search); feeds topScore
//   Profiles/{uid}.followerCount     how many Follows docs point at this person
//   Profiles/{uid}.displayNameLower  lowercase display name, for the people prefix search
//
// WHICH POSTS: exactly the ones Search may show. `public: true` (stamped by audience.ts on every
// post of an author whose profile is public) AND not `feedHidden` (a complaint kept to the
// author's profile). Any other post has both fields REMOVED, so a query ordered on topScore, or
// filtered on searchTokens, can never return a profile-only or friends-only post: a document
// without the field is not in the index at all.
//
// Nothing here reads on a schedule. The post trigger rides on writes that already happen:
// audience.ts flips `public`, and its onPostCommentCount bumps `commentCount` on every comment,
// which is what makes the score recompute.
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions';
import { engagementPoints, likePoints, postSearchTokens, topScore } from './searchText.js';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

function isNotFound(err: any): boolean {
  return err?.code === 5 || err?.code === 'not-found';
}

function millisOf(v: unknown): number | null {
  if (v instanceof Timestamp) return v.toMillis();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return null;
}

/**
 * When the post was made, for ranking. The client-written `timestamp` is a plain Date.now() the
 * author controls, so a post dated next year would sit on top forever. The document's own create
 * time is the server's and cannot be forged, and it caps whatever the fields say. (A backdated
 * post only hurts itself.)
 */
function createdMsOf(data: any, createTime: Timestamp | undefined): number {
  const stated = millisOf(data?.timestampServer) ?? millisOf(data?.timestamp) ?? millisOf(data?.createdAt);
  const made = createTime ? createTime.toMillis() : Date.now();
  return stated === null ? made : Math.min(stated, made);
}

/** Live comments on a post by people OTHER than its author, counted per commenter. */
async function commentsPerCommenter(
  postRef: FirebaseFirestore.DocumentReference,
  authorUid: string
): Promise<number[]> {
  const snap = await postRef.collection('comments').select('authorUid', 'deleted').limit(2000).get();
  const per = new Map<string, number>();
  snap.forEach((d) => {
    const c = d.data() as any;
    const uid = String(c?.authorUid || '');
    if (!uid || uid === authorUid || c?.deleted === true) return;
    per.set(uid, (per.get(uid) ?? 0) + 1);
  });
  return Array.from(per.values());
}

function sameList(a: unknown, b: string[]): boolean {
  return Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * Keeps topScore and searchTokens on a post.
 *
 * It fires on EVERY post write (audience restamps included), so it is built to do nothing most of
 * the time: the words are recomputed in memory and compared, and the comments are only read when
 * the score's inputs moved (first stamp, a comment count change, a changed date). Its own write
 * re-fires it once, and that run finds nothing to change, which is what ends the loop.
 */
export const onPostWrittenSearchFields = onDocumentWritten('Posts/{postId}', async (event) => {
  const after = event.data?.after;
  if (!after?.exists) return;
  const a = after.data() as any;
  const b = event.data?.before.exists ? (event.data.before.data() as any) : undefined;

  try {
    const eligible = a?.public === true && a?.feedHidden !== true;
    if (!eligible) {
      if (a?.topScore !== undefined || a?.searchTokens !== undefined) {
        await after.ref.update({ topScore: FieldValue.delete(), searchTokens: FieldValue.delete() });
      }
      return;
    }

    const patch: Record<string, unknown> = {};

    const tokens = postSearchTokens(a?.title, a?.content);
    if (!sameList(a?.searchTokens, tokens)) patch.searchTokens = tokens;

    const createdMs = createdMsOf(a, after.createTime);
    const scoreInputsMoved =
      typeof a?.topScore !== 'number'
      || !b
      || b.commentCount !== a.commentCount
      || b.likeCount !== a.likeCount
      || createdMsOf(b, after.createTime) !== createdMs;
    if (scoreInputsMoved) {
      const author = String(a?.author || '');
      const per = (a?.commentCount ?? 0) > 0 ? await commentsPerCommenter(after.ref, author) : [];
      const score = topScore(createdMs, engagementPoints(per) + likePoints(a?.likeCount));
      if (a?.topScore !== score) patch.topScore = score;
    }

    if (Object.keys(patch).length > 0) await after.ref.update(patch);
  } catch (err) {
    if (isNotFound(err)) return; // deleted while this ran
    logger.error('onPostWrittenSearchFields failed', { postId: event.params.postId, err });
  }
});

/**
 * A like or an unlike. The person writes only their OWN list (users/{uid}/likedPosts/{postId},
 * which is also what their "Liked" view reads). This mirrors it under the post, where clients
 * cannot write, and recounts: a count taken from the mirror cannot drift the way +1/-1 does when a
 * trigger runs twice or out of order. A like only counts on a post the person can see, and never
 * on their own.
 */
export const onPostLikeWritten = onDocumentWritten('users/{uid}/likedPosts/{postId}', async (event) => {
  const { uid, postId } = event.params;
  const postRef = db.collection('Posts').doc(postId);
  try {
    const [post, mine] = await Promise.all([
      postRef.get(),
      db.collection('users').doc(uid).collection('likedPosts').doc(postId).get(),
    ]);
    if (!post.exists) return;
    const p = post.data() as any;
    const maySee = p?.public === true || (Array.isArray(p?.audienceUids) && p.audienceUids.includes(uid));
    const mirror = postRef.collection('likes').doc(uid);
    if (mine.exists && maySee && String(p?.author || '') !== uid) {
      await mirror.set({ uid, createdAt: FieldValue.serverTimestamp() }, { merge: true });
    } else {
      await mirror.delete();
    }
    const count = (await postRef.collection('likes').count().get()).data().count;
    if (p?.likeCount !== count) await postRef.update({ likeCount: count });
  } catch (err) {
    if (isNotFound(err)) return;
    logger.error('onPostLikeWritten failed', { uid, postId, err });
  }
});

/** How many people follow `uid` (one aggregation read per 1000 follows). */
async function countFollowers(uid: string): Promise<number> {
  const snap = await db.collection('Follows').where('followeeUid', '==', uid).count().get();
  return snap.data().count;
}

/**
 * Writes Profiles/{uid}.followerCount from a fresh count rather than +1/-1. Triggers can run
 * twice for one event and out of order, which would leave an incremented number wrong for good; a
 * recount cannot drift. The count is read again after the write, so two follows landing together
 * cannot leave the older number on the profile.
 */
async function writeFollowerCount(uid: string): Promise<void> {
  const ref = db.collection('Profiles').doc(uid);
  let count = await countFollowers(uid);
  for (let attempt = 0; attempt < 3; attempt++) {
    // update, not set/merge: a profile that is gone (deleted account) must not be recreated.
    await ref.update({ followerCount: count });
    const now = await countFollowers(uid);
    if (now === count) return;
    count = now;
  }
}

/** A follow or unfollow changes the followed person's follower count. */
export const onFollowWrittenCount = onDocumentWritten('Follows/{followId}', async (event) => {
  // Follows docs are create/delete only (rules refuse updates); an edit changes no count.
  if (event.data?.before.exists && event.data?.after.exists) return;
  const data = (event.data?.after.data() ?? event.data?.before.data()) as any;
  const followee = String(data?.followeeUid || '');
  if (!followee) return;
  try {
    await writeFollowerCount(followee);
  } catch (err) {
    if (isNotFound(err)) return;
    logger.error('onFollowWrittenCount failed', { followee, err });
  }
});

/**
 * Keeps the two search fields on a PUBLIC profile: `displayNameLower` (prefix search on names is
 * case-sensitive in Firestore, so it needs a lowercase copy) and `followerCount` when it is missing
 * (a profile that just went public, or one whose field was dropped by a whole-document rewrite).
 * Private profiles are left alone: every people query filters on publicProfile.
 *
 * Like the post trigger this fires on every profile write and normally does nothing; its own write
 * re-fires it once and that run finds nothing to change.
 */
export const onProfileWrittenSearchFields = onDocumentWritten('Profiles/{uid}', async (event) => {
  const after = event.data?.after;
  if (!after?.exists) return;
  const a = after.data() as any;
  if (a?.publicProfile !== true) return;
  try {
    const patch: Record<string, unknown> = {};
    const lower = (typeof a?.displayName === 'string' ? a.displayName : '').trim().toLowerCase();
    if (a?.displayNameLower !== lower) patch.displayNameLower = lower;
    if (typeof a?.followerCount !== 'number') patch.followerCount = await countFollowers(event.params.uid);
    if (Object.keys(patch).length > 0) await after.ref.update(patch);
  } catch (err) {
    if (isNotFound(err)) return;
    logger.error('onProfileWrittenSearchFields failed', { uid: event.params.uid, err });
  }
});
