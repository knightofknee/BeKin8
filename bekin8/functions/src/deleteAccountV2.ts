// functions/src/deleteAccountV2.ts
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { onCall } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { eraseUcsFootprint, UCS_SECRETS } from './ucs.js';

// Safe init (modular Admin v12)
const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);
const auth = getAuth(app);

/** Delete a single doc if it exists. Returns true on success (or if absent). */
async function deleteDocIfExists(path: string): Promise<boolean> {
  try {
    const ref = db.doc(path);
    const snap = await ref.get();
    if (snap.exists) await ref.delete();
    return true;
  } catch (e) {
    logger.error(`Failed deleting ${path}`, e);
    return false;
  }
}

/** Delete docs in a subcollection under a parent, paginated. Returns true on success. */
async function deleteSubcollectionDocs(parentPath: string, subcol: string, pageSize = 300): Promise<boolean> {
  try {
    const colRef = db.collection(`${parentPath}/${subcol}`);
    while (true) {
      const snap = await colRef.limit(pageSize).get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < pageSize) break;
    }
    return true;
  } catch (e) {
    logger.error(`Failed deleting subcollection ${parentPath}/${subcol}`, e);
    return false;
  }
}

/** Delete by query with operator support. Returns true on success. */
type Op = FirebaseFirestore.WhereFilterOp;
// `recursive`: also delete everything under each doc. A plain delete leaves subcollections behind
// (a beacon's chat and votes, a post's comments and likes, much of it written by other people).
async function deleteByQuery(colPath: string, field: string, op: Op, value: any, pageSize = 300, recursive = false): Promise<boolean> {
  try {
    while (true) {
      const q = db.collection(colPath).where(field, op, value).limit(pageSize);
      const snap = await q.get();
      if (snap.empty) break;
      if (recursive) {
        for (const d of snap.docs) await db.recursiveDelete(d.ref);
        if (snap.size < pageSize) break;
        continue;
      }
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < pageSize) break;
    }
    return true;
  } catch (e) {
    logger.error(`Failed deleting by query ${colPath} where ${field} ${op} ${String(value)}`, e);
    return false;
  }
}

/**
 * Delete all docs in a collection GROUP matching field op value, paginated.
 * Used to erase this user's authored comments / chat messages wherever they live
 * (Posts/{postId}/comments/*, Beacons/{beaconId}/ChatMessages/*). Returns true on success.
 */
async function deleteByCollectionGroup(
  collectionId: string,
  field: string,
  op: Op,
  value: any,
  pageSize = 300,
): Promise<boolean> {
  try {
    while (true) {
      const snap = await db.collectionGroup(collectionId).where(field, op, value).limit(pageSize).get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < pageSize) break;
    }
    return true;
  } catch (e) {
    logger.error(`Failed deleting collectionGroup ${collectionId} where ${field} ${op} ${String(value)}`, e);
    return false;
  }
}

/** Remove uid's entry from Friends/{ownerUid}.friends (array of {uid, username}). Returns true on success. */
async function removeUidFromFriendsArray(ownerUid: string, uidToRemove: string): Promise<boolean> {
  try {
    const ref = db.collection('Friends').doc(ownerUid);
    const snap = await ref.get();
    if (!snap.exists) return true;
    const arr = (snap.data() as any)?.friends;
    if (!Array.isArray(arr)) return true;
    const filtered = arr.filter((f: any) => {
      const fUid = typeof f === 'string' ? f : f?.uid;
      return fUid !== uidToRemove;
    });
    if (filtered.length !== arr.length) {
      await ref.set({ friends: filtered }, { merge: true });
    }
    return true;
  } catch (e) {
    logger.error(`Failed removing ${uidToRemove} from Friends/${ownerUid}`, e);
    return false;
  }
}

/** Drop uid from the memberUids of every invite group (BeaconShares) it joined. Returns true on success. */
async function removeUidFromShareGroups(uid: string, pageSize = 300): Promise<boolean> {
  try {
    while (true) {
      const snap = await db.collection('BeaconShares').where('memberUids', 'array-contains', uid).limit(pageSize).get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach((d) => batch.update(d.ref, { memberUids: FieldValue.arrayRemove(uid) }));
      await batch.commit();
      if (snap.size < pageSize) break;
    }
    return true;
  } catch (e) {
    logger.error(`Failed removing ${uid} from BeaconShares.memberUids`, e);
    return false;
  }
}

/**
 * Delete this user's time votes in OTHER people's beacons (Beacons/{id}/TimeVotes/{uid}, see
 * lib/timePoll.ts: keyed by the voter's uid, which is also its `uid` field).
 * Two passes, since either can miss on its own:
 *   - by doc id, in every beacon whose audience still holds the uid (needs no extra index)
 *   - a collection-group sweep on `uid`, which also catches beacons they have since left the
 *     audience of. It needs the TimeVotes.uid COLLECTION_GROUP field override in
 *     firestore.indexes.json; until that is deployed it fails and is only logged.
 * Returns true when at least the first pass went through.
 */
async function deleteTimeVotes(uid: string, pageSize = 300): Promise<boolean> {
  let ok = true;
  try {
    const beacons = await db.collection('Beacons').where('audienceUids', 'array-contains', uid).get();
    for (let i = 0; i < beacons.docs.length; i += pageSize) {
      const batch = db.batch();
      beacons.docs.slice(i, i + pageSize).forEach((b) => batch.delete(b.ref.collection('TimeVotes').doc(uid)));
      await batch.commit();
    }
  } catch (e) {
    logger.error(`Failed deleting TimeVotes by audience for ${uid}`, e);
    ok = false;
  }
  try {
    while (true) {
      const snap = await db.collectionGroup('TimeVotes').where('uid', '==', uid).limit(pageSize).get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < pageSize) break;
    }
  } catch (e) {
    logger.warn(`TimeVotes collection-group sweep failed for ${uid} (is the TimeVotes.uid index deployed?)`, e);
  }
  return ok;
}

/**
 * Callable: deletes the caller's data + Auth user.
 * Auth required. PII (posts, comments, chat messages, profile, friend graph) is erased
 * before the Auth user is deleted. Aggregates failures and returns ok:false if any
 * critical step failed so the client can surface a retry.
 */
export const deleteAccountDataV2 = onCall({ enforceAppCheck: true, timeoutSeconds: 300, secrets: UCS_SECRETS }, async (req) => {
  const uid = req.auth?.uid;
  if (!uid) {
    return { ok: false, error: 'UNAUTHENTICATED', message: 'Sign in required.' };
  }

  logger.info('Starting account deletion', { uid });

  // Track failures. `critical` failures flip ok:false so the client can retry.
  const failures: string[] = [];
  const record = (label: string, ok: boolean, critical = true) => {
    if (!ok) {
      failures.push(label);
      if (!critical) logger.warn(`Non-critical deletion step failed: ${label}`, { uid });
    }
  };

  // Read the user's friend list + invite code up front, we need them for the
  // reverse-denorm cleanup and Invites deletion below.
  let friendUids: string[] = [];
  try {
    const friendDocs = await db.collection('users').doc(uid).collection('friends').get();
    friendUids = friendDocs.docs.map((d) => (typeof (d.data() as any)?.uid === 'string' ? (d.data() as any).uid : d.id));
  } catch (e) {
    logger.error('Failed reading friend list for cleanup', e);
    failures.push('read-friends');
  }

  // The code lives on users/{uid}.inviteCode (ensureInviteCode in redeemInvite.ts); a legacy copy
  // may still sit on Profiles. Read both now: both docs are deleted further down.
  const inviteCodes = new Set<string>();
  try {
    const [userDoc, prof] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection('Profiles').doc(uid).get(),
    ]);
    for (const c of [(userDoc.data() as any)?.inviteCode, (prof.data() as any)?.inviteCode]) {
      // No "/" so a stray value can never turn into a path into another collection.
      if (typeof c === 'string' && c && !c.includes('/')) inviteCodes.add(c);
    }
  } catch (e) {
    logger.error('Failed reading invite code for cleanup', e);
  }

  // 1) Erase authored content (PII). collectionGroup sweeps hit comments/chat wherever
  //    they are nested. Comments: Posts/{postId}/comments/* with field authorUid.
  //    Chat: Beacons/{beaconId}/ChatMessages/* with field authorUid.
  record('posts', await deleteByQuery('Posts', 'author', '==', uid, 300, true));
  record('posts-authorUid', await deleteByQuery('Posts', 'authorUid', '==', uid, 300, true));
  record('comments', await deleteByCollectionGroup('comments', 'authorUid', '==', uid));
  record('chatMessages', await deleteByCollectionGroup('ChatMessages', 'authorUid', '==', uid));
  // RSVP "im-in" system chat messages carry actorUid/actorName (no authorUid), so sweep those too,
  // else the deleted user's uid + display name linger in other users' beacon chats.
  record('chatMessages-actor', await deleteByCollectionGroup('ChatMessages', 'actorUid', '==', uid));
  // Time votes cast in other people's beacons name the voter (uid + name).
  record('timeVotes', await deleteTimeVotes(uid));
  record('beacons', await deleteByQuery('Beacons', 'ownerUid', '==', uid, 300, true));
  // Other people's bells: entries this user caused (friend requests, follows, RSVPs) name them.
  record('activity-actor', await deleteByCollectionGroup('activity', 'actorUid', '==', uid));
  // Suggestions they made on other people's lists carry their name (doc id and `uid` = them).
  record('listSuggestions', await deleteByCollectionGroup('suggestions', 'uid', '==', uid));
  // Share links and group invites they made, and their membership of anyone else's invite group.
  record('beaconShares-owned', await deleteByQuery('BeaconShares', 'ownerUid', '==', uid));
  record('beaconShares-member', await removeUidFromShareGroups(uid));
  record('beaconReminders', await deleteByQuery('BeaconReminders', 'uid', '==', uid));

  // 2) Reverse friend denorms: for each friend, drop users/{friendUid}/friends/{uid}
  //    and the uid's entry in Friends/{friendUid}.friends.
  for (const friendUid of friendUids) {
    if (!friendUid || friendUid === uid) continue;
    record(`reverse-friend-doc:${friendUid}`, await deleteDocIfExists(`users/${friendUid}/friends/${uid}`));
    record(`reverse-friends-array:${friendUid}`, await removeUidFromFriendsArray(friendUid, uid));
  }

  // 3) Friend graph docs owned by / referencing the user.
  record('friendRequests-sender', await deleteByQuery('FriendRequests', 'senderUid', '==', uid));
  record('friendRequests-receiver', await deleteByQuery('FriendRequests', 'receiverUid', '==', uid));
  record('friendEdges', await deleteByQuery('FriendEdges', 'uids', 'array-contains', uid));
  // Follows in both directions (public profiles).
  record('follows-out', await deleteByQuery('Follows', 'followerUid', '==', uid));
  record('follows-in', await deleteByQuery('Follows', 'followeeUid', '==', uid));
  record('friendGroups', await deleteByQuery('FriendGroups', 'ownerUid', '==', uid));

  // 4) Per-user subtree (new + legacy). ChatMessages under the user's own (now deleted)
  //    Beacons are already gone via the collectionGroup sweep; deleting the Beacons docs
  //    above leaves no dangling parent for those. Sweep the user's own subcollections.
  const userRoot = `users/${uid}`;
  // Complaints first: each one is withdrawn from the Universal Complaint System (deleting an
  // account erases what it filed there too), then the link to the anonymous name goes. Logged
  // only, never a reported failure: the login is deleted below either way, so "try again" would
  // be a promise the person cannot act on. The BeKin-side records are removed just below.
  try {
    const ucs = await eraseUcsFootprint(uid);
    if (ucs.failed > 0) logger.error('deleteAccount: complaints left on UCS', { uid, ...ucs });
  } catch (err) {
    logger.error('deleteAccount: UCS cleanup failed', { uid, err });
  }
  // likedPosts: deleting each one also fires onPostLikeWritten, which drops the like from the post's count.
  const userSubcols = ['friends', 'friendSubscriptions', 'pushTokens', 'blocks', 'silencedPosts', 'complaints', 'friendNotices', 'activity', 'likedPosts', 'hiddenPosts', 'mutedBeacons'];
  for (const sc of userSubcols) {
    record(`user-subcol:${sc}`, await deleteSubcollectionDocs(userRoot, sc));
  }
  record('user-root', await deleteDocIfExists(userRoot));

  // 5) Top-level docs owned by user + invite code cleanup.
  // The profile's lists (Profiles/{uid}/lists) are their own docs: deleting the profile leaves them.
  // Recursive: each list's suggestions (other people's names and words) go with it.
  record('profile-lists', await db.recursiveDelete(db.collection(`Profiles/${uid}/lists`)).then(() => true, (e) => {
    logger.error('deleteAccount: profile lists cleanup failed', { uid, e });
    return false;
  }));
  record('profile', await deleteDocIfExists(`Profiles/${uid}`));
  record('friends-doc', await deleteDocIfExists(`Friends/${uid}`));
  for (const inviteCode of inviteCodes) {
    record('invite-code-doc', await deleteDocIfExists(`Invites/${inviteCode}`));
  }
  // Any code that maps to this uid, whatever the user docs said: a live Invites doc would keep
  // resolving a friend link to a deleted account.
  record('invite-code-query', await deleteByQuery('Invites', 'uid', '==', uid));
  // Release the username reservation(s) (Usernames/{lower} = { uid, ... }, see username.ts), so the
  // name is free again and no doc keeps pointing at the deleted uid.
  record('usernames', await deleteByQuery('Usernames', 'uid', '==', uid));
  // The user and Profiles docs (which held inviteCode) are deleted above, so there is nothing left
  // to clear on them. Do NOT set(..., {merge:true}) here: on a non-existent doc that RESURRECTS an
  // empty Profiles/{uid}, leaving a ghost profile for a deleted account.

  // 6) Legacy + ticket cleanup (non-critical: no PII, safe to retry later).
  record('ownerFanOuts', await deleteDocIfExists(`OwnerFanOuts/${uid}`), false);
  record('legacy-pushtokens-doc', await deleteDocIfExists(`PushTokens/${uid}`), false);
  record('legacy-pushtokens-query', await deleteByQuery('PushTokens', 'uid', '==', uid), false);
  record('expoTickets', await deleteByQuery('expoPushTickets', 'subscriberUid', '==', uid), false);

  // 7) Auth user deletion LAST, so a failure earlier doesn't orphan the login.
  let authDeleted = false;
  try {
    await auth.deleteUser(uid);
    authDeleted = true;
  } catch (e) {
    logger.error('Failed to delete Auth user', e);
    failures.push('auth-user');
  }

  if (failures.length > 0) {
    logger.error('Account deletion completed with failures', { uid, failures, authDeleted });
    return {
      ok: false,
      error: 'PARTIAL',
      message: 'Some of your data could not be deleted. Please try again.',
      failed: failures,
    };
  }

  logger.info('Account deletion complete', { uid });
  return { ok: true };
});
