// functions/src/audience.ts
//
// Read-audience denormalization for Posts, Beacons and Profiles.
//
// WHY: Firestore only permits a query when the query's own filters prove the read rule. "The author
// is my friend" is not provable from `where('author','in',[...])`, because proving it needs a
// cross-collection join the rules engine will not do at query time. So the rules could only ever say
// `allow read: if request.auth != null`, which meant ANY signed-in account (and signup is open) could
// read every post, beacon, chat message and profile in the app. That is the scraping hole.
//
// FIX: denormalize the audience onto each document as `audienceUids`, so the rule becomes
// `request.auth.uid in resource.data.audienceUids`, which IS provable from a matching
// `where('audienceUids','array-contains', myUid)` query.
//
// The array is written ONLY here, by the Admin SDK, never by clients. If a client could set its own
// audience the whole thing would be decorative: an author could publish a post listing the entire
// user base, or add themselves to someone else's.
//
// AUDIENCE = [owner] + owner's accepted friends
//            + owner's friends-of-friends, when the owner has friendsOfFriendsPosts on.
//            (+ for a beacon: rallyUids, the friends a rallier invited into its chat; see
//             extendRallyAudience in index.ts.)
//
// PUBLIC PROFILES (2026-11-26). A profile with `publicProfile: true` makes its POSTS (never its
// beacons) public: each post gets `public: true`, which the Search tab queries.
//
// FOLLOWERS ARE NOT IN ANY AUDIENCE LIST (changed 2026-11-30). They used to be copied onto every
// post of the person they follow, which meant one follow or unfollow rewrote ALL of that author's
// posts, and a popular author's posts each carried their whole follower list. Now a follow is just
// its own small doc (Follows/{follower_followee}), and the follower's FEED asks for the public
// posts of the people they follow (app/feed.tsx). Nothing is rewritten when someone follows, and
// a post's size no longer grows with its author's following. Followers may still comment: the
// comment rule checks for the Follows doc (firestore.rules).
//
// The friends-of-friends part mirrors getFriendsOfFriends exactly: distance EXACTLY 2, both sides
// must have opted in (the feature is symmetric), and a block in either direction removes the pair.
// Because it is symmetric, stamping it from the owner's side is sufficient: if A and C are mutually
// opted in and share a friend, A lands in C's audience and C lands in A's.
//
// STALENESS is handled by recomputation, not by incremental add/remove. A single friendship changes
// the friends-of-friends set of everyone within two hops, so the triggers below recompute the whole
// affected neighbourhood rather than trying to patch individual entries.
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { onDocumentCreated, onDocumentDeleted, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { markOnce } from './funnel.js';
import { logger } from 'firebase-functions';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

/** Firestore caps a WriteBatch at 500 operations. */
const BATCH_LIMIT = 450;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Accepted friend uids for an owner, from FriendEdges.
 *
 * Membership-only query (no `state` equality filter) so this needs no composite index, and a MISSING
 * `state` counts as accepted for legacy edges that predate the field. This is deliberately the same
 * lenient rule the feed itself used when it queried `where('author','in', friends)`, so switching to
 * audience-scoped reads does not quietly narrow anyone's existing visibility.
 */
export async function acceptedFriendUids(ownerUid: string): Promise<string[]> {
  // BOTH friendship representations count. Long-standing accounts still have LEGACY friendships
  // that exist only as docs under users/{owner}/friends (doc id = friend uid) with no FriendEdges
  // row at all; the notification path honors them (legacyNotifyEnabled), the old feed honored
  // them, and the audience must too. Missing them here was a real production failure: a
  // legacy-only friend could READ a beacon (transitional rules) but every write, including
  // "I'm in", bounced off inParentAudience with a permission error.
  const [edgeSnap, legacySnap] = await Promise.all([
    db.collection('FriendEdges').where('uids', 'array-contains', ownerUid).get(),
    db.collection('users').doc(ownerUid).collection('friends').get(),
  ]);
  const out = new Set<string>();
  edgeSnap.forEach((d) => {
    const data = d.data() as any;
    const state = data?.state;
    if (state !== undefined && state !== 'accepted') return;
    const uids: string[] = Array.isArray(data?.uids) ? data.uids : [];
    if (uids.length !== 2) return;
    const other = uids[0] === ownerUid ? uids[1] : uids[0];
    if (other && other !== ownerUid) out.add(other);
  });
  legacySnap.forEach((d) => {
    if (d.id && d.id !== ownerUid) out.add(d.id);
  });
  return Array.from(out);
}

async function hasFofEnabled(uid: string): Promise<boolean> {
  const snap = await db.collection('Profiles').doc(uid).get();
  return snap.exists && (snap.data() as any)?.friendsOfFriendsPosts === true;
}

/**
 * Friends-of-friends for an owner: distance exactly 2, mutually opted in, not blocked either way.
 * Returns [] when the owner has not opted in, since the feature is symmetric.
 */
async function fofUids(ownerUid: string, friends: string[]): Promise<string[]> {
  if (friends.length === 0) return [];
  if (!(await hasFofEnabled(ownerUid))) return [];

  const friendSet = new Set(friends);
  const candidates = new Set<string>();
  for (const group of chunk(friends, 25)) {
    const results = await Promise.all(group.map((f) => acceptedFriendUids(f)));
    for (const uids of results) for (const c of uids) candidates.add(c);
  }
  candidates.delete(ownerUid);
  for (const f of friendSet) candidates.delete(f);
  if (candidates.size === 0) return [];

  // Symmetric opt-in: the candidate must have the flag on too.
  const optedIn: string[] = [];
  for (const group of chunk(Array.from(candidates), 300)) {
    const snaps = await db.getAll(...group.map((c) => db.collection('Profiles').doc(c)));
    snaps.forEach((snap) => {
      if (snap.exists && (snap.data() as any)?.friendsOfFriendsPosts === true) optedIn.push(snap.id);
    });
  }
  if (optedIn.length === 0) return [];

  // A block in EITHER direction removes the pair, even through a mutual friend.
  const blocked = new Set<string>();
  for (const group of chunk(optedIn, 300)) {
    const [mine, theirs] = await Promise.all([
      db.getAll(...group.map((c) => db.collection('users').doc(ownerUid).collection('blocks').doc(c))),
      db.getAll(...group.map((c) => db.collection('users').doc(c).collection('blocks').doc(ownerUid))),
    ]);
    mine.forEach((s, i) => { if (s.exists) blocked.add(group[i]); });
    theirs.forEach((s, i) => { if (s.exists) blocked.add(group[i]); });
  }

  return optedIn.filter((c) => !blocked.has(c));
}

/** Everyone allowed to read content owned by `ownerUid`. */
export async function audienceFor(ownerUid: string): Promise<string[]> {
  const friends = await acceptedFriendUids(ownerUid);
  const fof = await fofUids(ownerUid, friends);
  return Array.from(new Set([ownerUid, ...friends, ...fof]));
}

async function isPublicProfile(uid: string): Promise<boolean> {
  const snap = await db.collection('Profiles').doc(uid).get();
  return snap.exists && (snap.data() as any)?.publicProfile === true;
}

/**
 * Who may read `ownerUid`'s POSTS through the audience list, and whether those posts are public.
 * (A public owner's followers are NOT in the list: see the note at the top of this file.)
 */
export async function postAudienceFor(
  ownerUid: string,
  base?: string[]
): Promise<{ audience: string[]; isPublic: boolean }> {
  const audience = base ?? (await audienceFor(ownerUid));
  return { audience, isPublic: await isPublicProfile(ownerUid) };
}

export type PostVisibility = 'public' | 'friends' | 'me';

/** The author's choice on a post. Anything else, including no field at all, is friends only. */
export function visibilityOf(data: any): PostVisibility {
  const v = data?.visibility;
  return v === 'public' || v === 'me' ? v : 'friends';
}

/**
 * The audience fields for ONE post.
 *
 * A post made "my profile only" (`feedHidden`, complaint mode) must not reach friends' feeds. The
 * feed is one query on `audienceUids`, on every build since the audience change, and builds
 * already in the stores know nothing of `feedHidden`: they showed these posts to friends. So the
 * data itself keeps them out. Such a post carries only its author in `audienceUids`, and the
 * people who may see it on the author's profile (and comment on it) in `profileAudienceUids`,
 * which only the profile screen queries. An ordinary post has no `profileAudienceUids`.
 * `feedHidden` is set when the post is created and the app never flips it afterwards.
 */
export function postAudienceFields(
  data: any,
  ownerUid: string,
  post: { audience: string[]; isPublic: boolean }
): Record<string, unknown> {
  // `visibility` (2026-12-03) is the author's choice for ONE post, when writing it or later:
  //   'public'   everyone, but only while the author's profile is public
  //   'friends'  the audience list only. ALSO what a post with no choice on it means: nothing is
  //              public unless it was marked public.
  //   'me'       the author alone
  // Everything that serves public content (Search, a follower's feed, a stranger's view of the
  // profile, the web pages, the follower comment rule) reads the server-only `public` flag, and
  // everything else reads the audience lists, so stamping them here is the whole enforcement.
  const vis = visibilityOf(data);
  const isPublic = post.isPublic && vis === 'public';
  if (vis === 'me') {
    return {
      audienceUids: [ownerUid],
      public: false,
      ...(data?.profileAudienceUids !== undefined ? { profileAudienceUids: FieldValue.delete() } : {}),
    };
  }
  if (data?.feedHidden === true) {
    // Never public (Brian, 2026-12-05): a complaint kept out of feeds is seen on BeKin through
    // the author's profile only, by the people who may see that profile. Its public life is on
    // the Universal Complaint System, under the anonymous name.
    return { audienceUids: [ownerUid], profileAudienceUids: post.audience, public: false };
  }
  return {
    audienceUids: post.audience,
    public: isPublic,
    ...(data?.profileAudienceUids !== undefined ? { profileAudienceUids: FieldValue.delete() } : {}),
  };
}

/** Live comments on a post (soft-deleted ones do not count). */
async function liveCommentCount(postRef: FirebaseFirestore.DocumentReference): Promise<number> {
  const [all, gone] = await Promise.all([
    postRef.collection('comments').count().get(),
    postRef.collection('comments').where('deleted', '==', true).count().get(),
  ]);
  return Math.max(0, all.data().count - gone.data().count);
}

function sameMembers(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((x) => set.has(x));
}

/**
 * Recompute and rewrite audienceUids across everything `ownerUid` owns.
 *
 * Runs overlap: flipping Public on then off (or follow then unfollow) starts two of these, and the
 * slower, OLDER one could commit last and leave a private profile's posts public. So after writing,
 * the inputs are read again, and the stamp is redone if they moved underneath it.
 */
async function restampOwner(ownerUid: string): Promise<number> {
  let written = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const done = await restampOwnerOnce(ownerUid);
    written += done.written;
    const now = await postAudienceFor(ownerUid);
    if (now.isPublic === done.post.isPublic && sameMembers(now.audience, done.post.audience)) break;
    logger.info('audience: inputs changed mid-restamp, redoing', { ownerUid, attempt });
  }
  return written;
}

async function restampOwnerOnce(
  ownerUid: string
): Promise<{ written: number; post: { audience: string[]; isPublic: boolean } }> {
  const audience = await audienceFor(ownerUid);
  const post = await postAudienceFor(ownerUid, audience);
  const [posts, beacons] = await Promise.all([
    db.collection('Posts').where('author', '==', ownerUid).get(),
    db.collection('Beacons').where('ownerUid', '==', ownerUid).get(),
  ]);

  // "Most comments" sorting in Search orders on commentCount, and a query ordered on a field skips
  // every doc that lacks it. Posts older than the counter get theirs filled in here.
  const missingCount = post.isPublic
    ? posts.docs.filter((d) => typeof (d.data() as any)?.commentCount !== 'number')
    : [];
  const counts = new Map<string, number>();
  for (const group of chunk(missingCount, 20)) {
    const results = await Promise.all(group.map((d) => liveCommentCount(d.ref)));
    group.forEach((d, i) => counts.set(d.id, results[i]));
  }

  // A beacon that friends RALLIED for also carries the rallied-in people (rallyUids, written only
  // by extendRallyAudience): they were invited into its chat by a friend of theirs, and a graph
  // change on the owner's side must not lock them back out.
  const writes: { ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }[] = [
    ...posts.docs.map((d) => ({
      ref: d.ref,
      data: {
        ...postAudienceFields(d.data(), ownerUid, post),
        ...(counts.has(d.id) ? { commentCount: counts.get(d.id) } : {}),
      },
    })),
    ...beacons.docs.map((d) => {
      const extra: string[] = Array.isArray((d.data() as any)?.rallyUids) ? (d.data() as any).rallyUids : [];
      return { ref: d.ref, data: { audienceUids: extra.length ? Array.from(new Set([...audience, ...extra])) : audience } };
    }),
    { ref: db.collection('Profiles').doc(ownerUid), data: { audienceUids: audience } },
  ];

  let written = 0;
  for (const group of chunk(writes, BATCH_LIMIT)) {
    const batch = db.batch();
    // set/merge rather than update: a Profile doc may not exist yet for a brand-new account.
    for (const w of group) batch.set(w.ref, w.data, { merge: true });
    await batch.commit();
    written += group.length;
  }
  // Chat messages carry their own copy of the beacon's audience (the read rule checks the copy, not
  // the beacon). Rewriting only the beacon left the chat behind: a friend added after the first
  // message could open the chat but saw none of it, and nobody who had RSVP'd. Only beacons still
  // running, and only when the membership really changed, so a graph edit stays cheap.
  const nowMs = Date.now();
  for (const d of beacons.docs) {
    const data = d.data() as any;
    const expMs = data?.expiresAt?.toMillis?.() ?? 0;
    if (expMs ? expMs < nowMs : data?.active !== true) continue;
    const extra: string[] = Array.isArray(data?.rallyUids) ? data.rallyUids : [];
    const next = extra.length ? Array.from(new Set([...audience, ...extra])) : audience;
    if (sameMembers(Array.isArray(data?.audienceUids) ? data.audienceUids : [], next)) continue;
    const msgs = await d.ref.collection('ChatMessages').get();
    for (const group of chunk(msgs.docs, BATCH_LIMIT)) {
      const batch = db.batch();
      for (const m of group) batch.update(m.ref, { audienceUids: next });
      await batch.commit();
      written += group.length;
    }
  }
  return { written, post };
}

/** Recompute for a set of owners, de-duplicated. */
async function restampMany(uids: Iterable<string>): Promise<number> {
  const unique = Array.from(new Set(Array.from(uids).filter(Boolean)));
  let total = 0;
  // Sequential on purpose: each owner fans out its own reads/writes, and these run on graph edits,
  // not in a user-facing path.
  for (const uid of unique) total += await restampOwner(uid);
  return total;
}

/** Everyone whose audience can change when `uid`'s edges change: uid, its friends, and their friends. */
async function twoHopNeighbourhood(uid: string): Promise<string[]> {
  const friends = await acceptedFriendUids(uid);
  const out = new Set<string>([uid, ...friends]);
  for (const group of chunk(friends, 25)) {
    const results = await Promise.all(group.map((f) => acceptedFriendUids(f)));
    for (const uids of results) for (const c of uids) out.add(c);
  }
  return Array.from(out);
}

// ── Stamp on create ───────────────────────────────────────────────────────────
// Stamped server-side AFTER the document lands rather than written by the client: the client cannot
// be trusted to state its own audience, and this needs no create-post/beacon client change. The
// owner is always in their own audience, so an author never loses sight of their own post during the
// sub-second window before this runs.

export const onPostCreatedStampAudience = onDocumentCreated('Posts/{postId}', async (event) => {
  const snap = event.data;
  if (!snap) return;
  const author = String((snap.data() as any)?.author || '');
  if (!author) return;
  try {
    const post = await postAudienceFor(author);
    // increment(0) creates commentCount when absent without clobbering a comment that raced in.
    await snap.ref.update({
      ...postAudienceFields(snap.data(), author, post),
      ...(post.isPublic ? { commentCount: FieldValue.increment(0) } : {}),
    });
  } catch (err) {
    logger.error('onPostCreatedStampAudience failed', { postId: event.params.postId, err });
  }
});

export const onBeaconCreatedStampAudience = onDocumentCreated('Beacons/{beaconId}', async (event) => {
  const snap = event.data;
  if (!snap) return;
  const owner = String((snap.data() as any)?.ownerUid || '');
  if (!owner) return;
  try {
    await snap.ref.update({ audienceUids: await audienceFor(owner) });
  } catch (err) {
    logger.error('onBeaconCreatedStampAudience failed', { beaconId: event.params.beaconId, err });
  }
});

/**
 * Chat messages carry their own copy of the parent beacon's audience so reads need no get().
 *
 * New builds send that copy themselves (the create rule forces it to match the parent). Builds
 * already in the wild send nothing, so this backstops them: without it, every message sent from an
 * old build during the transition window would be missing an audience and would become invisible
 * the moment the strict read rule lands.
 */
export const onChatMessageCreatedStampAudience = onDocumentCreated(
  'Beacons/{beaconId}/ChatMessages/{msgId}',
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const existing = (snap.data() as any)?.audienceUids;
    if (Array.isArray(existing) && existing.length > 0) return; // new build already supplied it

    try {
      const beacon = await db.collection('Beacons').doc(event.params.beaconId).get();
      const audience: string[] = Array.isArray(beacon.data()?.audienceUids)
        ? (beacon.data() as any).audienceUids
        : [];
      if (audience.length === 0) return;
      await snap.ref.update({ audienceUids: audience });
    } catch (err) {
      logger.error('onChatMessageCreatedStampAudience failed', {
        beaconId: event.params.beaconId,
        msgId: event.params.msgId,
        err,
      });
    }
  }
);

// ── Keep audiences current as the graph changes ───────────────────────────────
// FriendEdges is the single chokepoint every friendship passes through (the client accept handler,
// addFriendMutual and redeemInvite all end at a FriendEdges doc), so watching it covers every path.
// A new edge changes friends-of-friends for everyone within two hops, hence the neighbourhood
// recompute rather than a targeted arrayUnion.

function edgeUids(data: any): [string, string] | null {
  const uids: string[] = Array.isArray(data?.uids) ? data.uids : [];
  if (uids.length !== 2) return null;
  const [a, b] = uids;
  if (!a || !b || a === b) return null;
  return [a, b];
}

async function handleEdgeChange(pair: [string, string], label: string) {
  const [a, b] = pair;
  try {
    const [na, nb] = await Promise.all([twoHopNeighbourhood(a), twoHopNeighbourhood(b)]);
    const affected = new Set<string>([...na, ...nb]);
    const docs = await restampMany(affected);
    logger.info(`audience: ${label}`, { a, b, owners: affected.size, docsRestamped: docs });
  } catch (err) {
    logger.error(`audience: ${label} failed`, { a, b, err });
  }
}

export const onFriendEdgeCreatedSyncAudience = onDocumentCreated(
  'FriendEdges/{edgeId}',
  async (event) => {
    const pair = edgeUids(event.data?.data());
    if (pair) {
      // Funnel stamp: when each side got their first friend (see funnel.ts). The Add-Brian edge is
      // not one: it used to make every new user who tapped that button read as "got a friend".
      if (event.data?.data()?.via !== 'creator') {
        await Promise.all(pair.map((u) => markOnce(u, 'firstFriendAt')));
      }
      await handleEdgeChange(pair, 'friendship added');
    }
  }
);

export const onFriendEdgeDeletedSyncAudience = onDocumentDeleted(
  'FriendEdges/{edgeId}',
  async (event) => {
    const pair = edgeUids(event.data?.data());
    if (pair) await handleEdgeChange(pair, 'friendship removed');
  }
);

/**
 * Toggling friendsOfFriendsPosts changes who can see this user's content AND who this user can see,
 * so both sides of every distance-2 pair need recomputing.
 *
 * The guard is load-bearing: this trigger writes audienceUids back onto Profiles, which re-fires it.
 * Returning unless the FLAG itself changed is what stops that from looping.
 */
export const onProfileFofToggled = onDocumentUpdated('Profiles/{uid}', async (event) => {
  const before = (event.data?.before.data() as any)?.friendsOfFriendsPosts === true;
  const after = (event.data?.after.data() as any)?.friendsOfFriendsPosts === true;
  if (before === after) return;

  const uid = event.params.uid;
  try {
    const affected = await twoHopNeighbourhood(uid);
    const docs = await restampMany(affected);
    logger.info('audience: fof flag toggled', { uid, after, owners: affected.length, docsRestamped: docs });
  } catch (err) {
    logger.error('onProfileFofToggled failed', { uid, err });
  }
});

// ── Public profiles and follows ───────────────────────────────────────────────

/**
 * Going public or private changes this user's own posts (the `public` flag).
 *
 * Same load-bearing guard as onProfileFofToggled: restamping writes audienceUids back onto
 * Profiles, which re-fires this; returning unless the FLAG itself changed stops the loop.
 */
export const onProfilePublicToggled = onDocumentUpdated('Profiles/{uid}', async (event) => {
  const before = (event.data?.before.data() as any)?.publicProfile === true;
  const after = (event.data?.after.data() as any)?.publicProfile === true;
  if (before === after) return;

  const uid = event.params.uid;
  try {
    const docs = await restampOwner(uid);
    logger.info('audience: public flag toggled', { uid, after, docsRestamped: docs });
  } catch (err) {
    logger.error('onProfilePublicToggled failed', { uid, err });
  }
});

/**
 * The author changed who sees one post (`visibility`, client-written: public / friends / me).
 *
 * Fires on every post update, restamps included, so it reads nothing unless there is work: the
 * choice changed, or the stamped fields disagree with it (a whole-profile restamp that read the
 * post just before the change can write the old answer back after it).
 */
export const onPostVisibilityChanged = onDocumentUpdated('Posts/{postId}', async (event) => {
  const b = event.data?.before.data() as any;
  const a = event.data?.after.data() as any;
  if (!a) return;
  const vis = visibilityOf(a);
  const changed = visibilityOf(b) !== vis;
  const aud: unknown[] = Array.isArray(a.audienceUids) ? a.audienceUids : [];
  const leaked =
    (vis !== 'public' && a.public === true)
    || (vis === 'me' && (aud.length !== 1 || a.profileAudienceUids !== undefined));
  if (!changed && !leaked) return;
  const author = String(a.author || '');
  if (!author) return;
  const ref = event.data!.after.ref;
  try {
    // The author may change it again while this runs: stamp from a fresh read, then check.
    for (let attempt = 0; attempt < 3; attempt++) {
      const snap = await ref.get();
      if (!snap.exists) return;
      const data = snap.data() as any;
      const fields = postAudienceFields(data, author, await postAudienceFor(author));
      await ref.update({
        ...fields,
        // commentCount: Search's "Most comments" sort skips a post without one.
        ...(fields.public === true && typeof data?.commentCount !== 'number' ? { commentCount: await liveCommentCount(ref) } : {}),
      });
      const now = await ref.get();
      if (!now.exists || visibilityOf(now.data()) === visibilityOf(data)) break;
    }
  } catch (err: any) {
    if (err?.code === 5 || err?.code === 'not-found') return;
    logger.error('onPostVisibilityChanged failed', { postId: event.params.postId, err });
  }
});

/**
 * Keeps Posts/{id}.commentCount for Search's "Most comments" sort. A comment counts while it exists
 * and is not soft-deleted. Clients cannot write the field (rules).
 */
export const onPostCommentCount = onDocumentWritten('Posts/{postId}/comments/{commentId}', async (event) => {
  const live = (snap: FirebaseFirestore.DocumentSnapshot | undefined) =>
    !!snap?.exists && (snap.data() as any)?.deleted !== true;
  const delta = (live(event.data?.after) ? 1 : 0) - (live(event.data?.before) ? 1 : 0);
  if (delta === 0) return;
  try {
    const ref = db.collection('Posts').doc(event.params.postId);
    const snap = await ref.get();
    if (!snap.exists) return;
    // A post from before the counter existed has no field yet: incrementing would start it at 1
    // whatever it already had, so it gets a real count the first time instead.
    if (typeof snap.get('commentCount') !== 'number') await ref.update({ commentCount: await liveCommentCount(ref) });
    else await ref.update({ commentCount: FieldValue.increment(delta) });
  } catch (err: any) {
    // The post was deleted along with its comments: nothing to count.
    if (err?.code === 5 || err?.code === 'not-found') return;
    logger.error('onPostCommentCount failed', { postId: event.params.postId, err });
  }
});
