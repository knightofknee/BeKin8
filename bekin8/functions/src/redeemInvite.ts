// functions/src/redeemInvite.ts
// Referral invite codes. Two callables:
//   ensureInviteCode() -> { code }   : returns (or generates) the caller's permanent 6-char code.
//   redeemInvite({code}) -> { ok }   : turns an inviter's code into an accepted friendship.
//
// The friendship writes happen server-side (Admin SDK) so this endpoint is the single source of
// truth for invite-created friendships and stays idempotent across concurrent redeems. It mirrors
// the write shape of handleAddBrian() in app/friends.tsx (the legacy Friends arrayUnion uses
// {uid, username} with no timestamp so the union dedupes correctly, keep the shapes identical).
import { randomBytes } from 'node:crypto';
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { resolveLink, ownedShareRef, guestPublicId } from './guestBeacon.js';
import { writeFriendNotice, type FriendNoticeKind } from './friendNotice.js';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

const edgeId = (a: string, b: string) => [a, b].sort().join('_');

// Look-alike-free alphabet (no 0/O, 1/I/L). 31 symbols ^ 6 ≈ 887M codes.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-Z0-9]{6}$/;

function genCode(len = 6): string {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

const cleanName = (v: any): string => (typeof v === 'string' ? v.trim() : '');

// ── Redeem brute-force limiting ───────────────────────────────────────────────
// A correct guess creates an ACCEPTED friendship immediately, with no consent step for the
// inviter, so a redeem attempt is a write primitive and not just a lookup. The code space is
// 31^6 (~887M), which is only a real defense if guessing is bounded: unlimited authenticated
// attempts turn it into a matter of throughput. Failures are counted per caller uid in a rolling
// window; successes never count, so ordinary users are unaffected.
// Attempts live in InviteRedeemAttempts/{uid}. That collection deliberately has NO match block in
// firestore.rules, so the closed catch-all denies clients all access while the Admin SDK here
// bypasses rules. Do not add a rule for it.
const REDEEM_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const REDEEM_MAX_FAILURES = 10;

const attemptRef = (uid: string) => db.collection('InviteRedeemAttempts').doc(uid);

/** True when this caller has burned through the failure budget for the current window. */
async function redeemBlocked(uid: string): Promise<boolean> {
  const snap = await attemptRef(uid).get();
  if (!snap.exists) return false;
  const d = snap.data() as any;
  const windowStart = typeof d?.windowStart === 'number' ? d.windowStart : 0;
  const failures = typeof d?.failures === 'number' ? d.failures : 0;
  if (Date.now() - windowStart > REDEEM_WINDOW_MS) return false; // window rolled over
  return failures >= REDEEM_MAX_FAILURES;
}

/** Records one failed redeem, starting a fresh window if the previous one has expired. */
async function recordRedeemFailure(uid: string): Promise<void> {
  await db.runTransaction(async (tx) => {
    const ref = attemptRef(uid);
    const snap = await tx.get(ref);
    const d = snap.exists ? (snap.data() as any) : null;
    const now = Date.now();
    const windowStart = typeof d?.windowStart === 'number' ? d.windowStart : 0;
    const prior = typeof d?.failures === 'number' ? d.failures : 0;
    const expired = now - windowStart > REDEEM_WINDOW_MS;
    tx.set(
      ref,
      {
        windowStart: expired ? now : windowStart,
        failures: expired ? 1 : prior + 1,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });
}

/** Returns the caller's permanent invite code, generating + persisting one if needed.
 *  Stored on users/{uid} (OWNER-ONLY readable) + mirrored to Invites/{code} (the code->uid map the
 *  Admin-SDK redeem path reads). Deliberately NOT on the world-readable Profiles doc anymore: a
 *  public invite code is a "force-friend-me" token anyone could read and redeem. A legacy code on
 *  Profiles is migrated here and the public copy cleared. Lock the Invites collection in the console
 *  rules (allow read: if false) so the map can't be enumerated; the Admin SDK bypasses rules. */
export const ensureInviteCode = onCall({ enforceAppCheck: true }, async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

  const userRef = db.collection('users').doc(uid);
  const profRef = db.collection('Profiles').doc(uid);
  const [userSnap, profSnap] = await Promise.all([userRef.get(), profRef.get()]);
  const userData = userSnap.exists ? (userSnap.data() as any) : null;
  const profData = profSnap.exists ? (profSnap.data() as any) : null;

  // Migrate a legacy world-readable Profiles.inviteCode into the owner-only users doc, then always
  // strip the public copy (the Profile exists here, so the field-delete removes only the field).
  let existingCode: string | undefined =
    userData?.inviteCode && CODE_RE.test(String(userData.inviteCode)) ? String(userData.inviteCode) : undefined;
  const legacyCode =
    profData?.inviteCode && CODE_RE.test(String(profData.inviteCode)) ? String(profData.inviteCode) : undefined;
  if (!existingCode && legacyCode) {
    existingCode = legacyCode;
    await userRef.set({ inviteCode: existingCode }, { merge: true });
  }
  if (profSnap.exists && profData?.inviteCode) {
    await profRef.set({ inviteCode: FieldValue.delete() }, { merge: true }).catch(() => {});
  }
  if (existingCode) {
    return { code: existingCode };
  }

  // A code maps to a friendable identity and the redeem writes the inviter's username into friend
  // docs, so never issue one before the user has a username.
  if (!cleanName(profData?.username) && !cleanName(userData?.username)) {
    throw new HttpsError('failed-precondition', 'Set a username before sharing an invite.');
  }

  // Generate-and-check, retrying on the rare collision.
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = genCode();
    const result = await db.runTransaction(async (tx) => {
      // All reads before any writes.
      const uSnap = await tx.get(userRef);
      const uCode = uSnap.exists ? (uSnap.data() as any)?.inviteCode : null;
      if (uCode && CODE_RE.test(String(uCode))) return String(uCode); // concurrent winner
      const inviteRef = db.collection('Invites').doc(code);
      const invSnap = await tx.get(inviteRef);
      if (invSnap.exists) return null; // collision, retry with a new code
      tx.set(inviteRef, { uid, createdAt: FieldValue.serverTimestamp() });
      tx.set(userRef, { inviteCode: code, inviteCodeAt: FieldValue.serverTimestamp() }, { merge: true });
      return code;
    });
    if (result === null) continue;
    return { code: result };
  }

  throw new HttpsError('internal', 'Could not generate an invite code. Please try again.');
});

const GUEST_RE = /^[a-z0-9]{12,32}$/;

/**
 * Turn a web guest's "I'm in" on a beacon into the signed-in user's own RSVP. The guest id is the
 * random string the invite page keeps in the browser; it reaches the app through the Play install
 * referrer, the browser app's URL, or (iPhone) the visit record matched at first launch.
 *   - the guest RSVP doc is replaced by a normal one for this user, keeping its place in line.
 *     `carried` tells the chat push trigger not to announce the same person a second time.
 *   - the name they typed on the page becomes their display name if they have none (an email
 *     sign-up otherwise shows as a handle made from the address).
 * The id that arrives here is the browser's SECRET one. Everything stored for a guest is keyed by
 * its one-way hash (guestPublicId, see guestBeacon.ts), so an id read out of a beacon's chat or
 * votes cannot be passed in here to take someone else's RSVP.
 * Best effort: any failure leaves the guest RSVP as it was.
 */
async function carryGuestRsvp(beaconId: string, meUid: string, guestId: string): Promise<void> {
  if (!GUEST_RE.test(guestId)) return;
  const guestPid = guestPublicId(guestId);
  try {
    const col = db.collection('Beacons').doc(beaconId).collection('ChatMessages');
    const guestRef = col.doc(`guest_${guestPid}_rsvp`);
    const guestSnap = await guestRef.get();
    if (!guestSnap.exists) return;
    const g = guestSnap.data() as any;
    const beacon = ((await db.collection('Beacons').doc(beaconId).get()).data() as any) ?? {};
    if (beacon.ownerUid === meUid) return;

    const profRef = db.collection('Profiles').doc(meUid);
    const prof = ((await profRef.get()).data() as any) ?? {};
    // The name they TYPED, not the numbered one a clash may have shown them as ("Rob2").
    const typed = cleanName(((await db.collection('Beacons').doc(beaconId).collection('Guests').doc(guestPid).get()).data() as any)?.name);
    const guestName = (typed || cleanName(g.actorName)).slice(0, 30);
    if (guestName && !cleanName(prof.displayName)) {
      await profRef.set({ displayName: guestName }, { merge: true });
    }
    const actorName = cleanName(prof.displayName) || guestName || cleanName(prof.username) || 'Someone';

    const audience = new Set<string>(Array.isArray(beacon.audienceUids) ? beacon.audienceUids : []);
    audience.add(meUid);
    const batch = db.batch();
    batch.set(col.doc(`${meUid}_rsvp`), {
      type: 'system',
      subtype: 'im-in',
      carried: true,
      actorUid: meUid,
      actorName,
      authorUid: meUid,
      text: `${actorName} RSVP'd`,
      audienceUids: Array.from(audience),
      createdAt: g.createdAt instanceof Timestamp ? g.createdAt : FieldValue.serverTimestamp(),
      ...(beacon.expiresAt instanceof Timestamp ? { expiresAt: beacon.expiresAt } : {}),
    });
    batch.delete(guestRef);
    await batch.commit();
    logger.info('redeemInvite: carried guest RSVP', { meUid, beaconId });
  } catch (err) {
    logger.warn('redeemInvite: guest RSVP carry failed', { meUid, beaconId, err });
  }
}

/**
 * The same for the availability they gave on the page: it becomes THEIR vote. Left behind, it
 * stayed as a guest's and was counted next to the one they then gave in the app.
 */
async function carryGuestVote(beaconId: string, meUid: string, guestId: string): Promise<void> {
  if (!GUEST_RE.test(guestId)) return;
  try {
    const votes = db.collection('Beacons').doc(beaconId).collection('TimeVotes');
    const guestRef = votes.doc(`guest_${guestPublicId(guestId)}`);
    const guestSnap = await guestRef.get();
    if (!guestSnap.exists) return;
    const g = guestSnap.data() as any;
    const mineRef = votes.doc(meUid);
    const batch = db.batch();
    if (!(await mineRef.get()).exists && Array.isArray(g.optionIds) && g.optionIds.length) {
      const prof = ((await db.collection('Profiles').doc(meUid).get()).data() as any) ?? {};
      batch.set(mineRef, {
        uid: meUid,
        name: cleanName(prof.displayName) || cleanName(prof.username) || cleanName(g.name) || 'Someone',
        optionIds: g.optionIds,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    batch.delete(guestRef);
    await batch.commit();
    logger.info('redeemInvite: carried guest vote', { meUid, beaconId });
  } catch (err) {
    logger.warn('redeemInvite: guest vote carry failed', { meUid, beaconId, err });
  }
}

/** An accepted friendship between two people, unless one has blocked the other. True if it is new. */
async function befriend(a: string, b: string): Promise<boolean> {
  if (!a || !b || a === b) return false;
  const edgeRef = db.collection('FriendEdges').doc(edgeId(a, b));
  const now = FieldValue.serverTimestamp();
  return db.runTransaction(async (tx) => {
    const edge = await tx.get(edgeRef);
    if (edge.exists && (edge.data() as any)?.state === 'accepted') return false;
    const [ab, ba, aP, bP] = await Promise.all([
      tx.get(db.collection('users').doc(a).collection('blocks').doc(b)),
      tx.get(db.collection('users').doc(b).collection('blocks').doc(a)),
      tx.get(db.collection('Profiles').doc(a)),
      tx.get(db.collection('Profiles').doc(b)),
    ]);
    if (ab.exists || ba.exists) return false;
    const aName = cleanName((aP.data() as any)?.username);
    const bName = cleanName((bP.data() as any)?.username);
    tx.set(edgeRef, { uids: [a, b], state: 'accepted', via: 'group', createdAt: now, updatedAt: now }, { merge: true });
    tx.set(db.collection('users').doc(a).collection('friends').doc(b), { uid: b, username: bName, status: 'accepted', acceptedAt: now, notify: true }, { merge: true });
    tx.set(db.collection('users').doc(b).collection('friends').doc(a), { uid: a, username: aName, status: 'accepted', acceptedAt: now, notify: true }, { merge: true });
    tx.set(db.collection('Friends').doc(a), { friends: FieldValue.arrayUnion({ uid: b, username: bName }) }, { merge: true });
    tx.set(db.collection('Friends').doc(b), { friends: FieldValue.arrayUnion({ uid: a, username: aName }) }, { merge: true });
    return true;
  });
}

// How many people one group invite connects to each other. Past this, newcomers are still
// connected to the sender, just not to the whole crowd.
const GROUP_MAX = 30;

/**
 * GROUP INVITES (Brian, 2026-11-30): everyone who comes in through the same shared link (a
 * beacon's share link, or a "Text a group" invite) is connected to EACH OTHER, not only to the
 * sender. The link's token is the group; its doc keeps who has joined (memberUids, server-only).
 * Blocks are honoured pair by pair. Best effort: a failure leaves the sender friendship intact.
 */
async function joinInviteGroup(token: string, inviterUid: string, meUid: string): Promise<void> {
  try {
    const ref = await ownedShareRef(token, inviterUid);
    if (!ref) return;
    const members: string[] = ((await ref.get()).data() as any)?.memberUids ?? [];
    if (members.includes(meUid)) return;
    const others = members.filter((u) => u && u !== meUid && u !== inviterUid).slice(0, GROUP_MAX);
    for (const other of others) {
      if (await befriend(meUid, other)) {
        // Each hears about the other; the newcomer's own celebration covers the sender.
        await writeFriendNotice(other, meUid, 'group');
        await writeFriendNotice(meUid, other, 'group');
      }
    }
    if (members.length < GROUP_MAX) await ref.update({ memberUids: FieldValue.arrayUnion(meUid) });
    if (others.length) logger.info('redeemInvite: joined invite group', { meUid, inviterUid, connected: others.length });
  } catch (err) {
    logger.warn('redeemInvite: group join failed', { meUid, err });
  }
}

/** Redeems an inviter's code into an instantly-accepted friendship with the caller. */
export const redeemInvite = onCall({ enforceAppCheck: true }, async (req) => {
  const meUid = req.auth?.uid;
  if (!meUid) throw new HttpsError('unauthenticated', 'Sign in required.');

  if (await redeemBlocked(meUid)) {
    logger.warn('redeemInvite: caller rate limited', { meUid });
    return { ok: false, error: 'RATE_LIMITED' };
  }

  const code = String(req.data?.code ?? '').trim().toUpperCase();
  if (!CODE_RE.test(code)) {
    await recordRedeemFailure(meUid);
    return { ok: false, error: 'BAD_CODE' };
  }

  const invSnap = await db.collection('Invites').doc(code).get();
  if (!invSnap.exists) {
    await recordRedeemFailure(meUid);
    return { ok: false, error: 'NOT_FOUND' };
  }
  const inviterUid = String((invSnap.data() as any)?.uid || '');
  if (!inviterUid) {
    await recordRedeemFailure(meUid);
    return { ok: false, error: 'NOT_FOUND' };
  }
  if (inviterUid === meUid) return { ok: false, error: 'SELF' };

  const edgeRef = db.collection('FriendEdges').doc(edgeId(meUid, inviterUid));
  const now = FieldValue.serverTimestamp();

  // Whole thing in one transaction so concurrent redeems for the same pair can't both pass the
  // idempotency guard. Usernames resolved INSIDE the tx (Profiles, falling back to users) for a
  // consistent snapshot, so a username-less inviter doesn't write a blank-vs-uid mismatch.
  const meProfRef = db.collection('Profiles').doc(meUid);
  const meUserRef = db.collection('users').doc(meUid);
  const invProfRef = db.collection('Profiles').doc(inviterUid);
  const invUserRef = db.collection('users').doc(inviterUid);

  // Block docs: sharing the code is consent, but a block in EITHER direction overrides
  // it. Read both inside the transaction (all reads before writes) so a concurrent block
  // can't race in after the check.
  const meBlockRef = db.collection('users').doc(meUid).collection('blocks').doc(inviterUid);
  const invBlockRef = db.collection('users').doc(inviterUid).collection('blocks').doc(meUid);

  const outcome = await db.runTransaction(async (tx) => {
    const edgeSnap = await tx.get(edgeRef);
    if (edgeSnap.exists && (edgeSnap.data() as any)?.state === 'accepted') {
      return { status: 'already' as const, inviterUsername: '' };
    }
    const [meBlock, invBlock] = await Promise.all([
      tx.get(meBlockRef),
      tx.get(invBlockRef),
    ]);
    if (meBlock.exists || invBlock.exists) {
      return { status: 'blocked' as const, inviterUsername: '' };
    }
    const [meP, meU, invP, invU] = await Promise.all([
      tx.get(meProfRef),
      tx.get(meUserRef),
      tx.get(invProfRef),
      tx.get(invUserRef),
    ]);
    const myUsername = cleanName((meP.data() as any)?.username) || cleanName((meU.data() as any)?.username);
    const inviterUsername =
      cleanName((invP.data() as any)?.username) || cleanName((invU.data() as any)?.username);

    tx.set(edgeRef, { uids: [meUid, inviterUid], state: 'accepted', createdAt: now, updatedAt: now }, { merge: true });
    // notify: true = new friendships DEFAULT ON for beacon notifications, both directions,
    // until someone flips the per-friend switch off.
    tx.set(
      db.collection('users').doc(meUid).collection('friends').doc(inviterUid),
      { uid: inviterUid, username: inviterUsername, status: 'accepted', acceptedAt: now, notify: true },
      { merge: true }
    );
    tx.set(
      db.collection('users').doc(inviterUid).collection('friends').doc(meUid),
      { uid: meUid, username: myUsername, status: 'accepted', acceptedAt: now, notify: true },
      { merge: true }
    );
    tx.set(
      db.collection('Friends').doc(meUid),
      { friends: FieldValue.arrayUnion({ uid: inviterUid, username: inviterUsername }) },
      { merge: true }
    );
    tx.set(
      db.collection('Friends').doc(inviterUid),
      { friends: FieldValue.arrayUnion({ uid: meUid, username: myUsername }) },
      { merge: true }
    );
    return { status: 'created' as const, inviterUsername };
  });

  if (outcome.status === 'blocked') return { ok: false, error: 'BLOCKED' };

  // A link that came from a shared beacon carries its token: make sure the newcomer can see that
  // beacon even when it is scoped to a group (they are added as an individually invited friend,
  // the same field the "+" chip writes), and hand its id back so the app can open it.
  let beaconId: string | null = null;
  try {
    // The SAME beacon the link's web page shows (resolveLink): the one it was made for, or, once
    // that is out, the owner's beacon it follows on to. Reading only the original meant someone
    // who said "I'm in" on the page for today's beacon arrived in the app with no beacon, and
    // their RSVP stayed behind as a separate guest.
    const token = String(req.data?.beaconToken ?? '');
    const link = token ? await resolveLink(code, token) : null;
    beaconId = link?.shared && link.beacon && link.inviterUid === inviterUid ? link.beacon.id : null;
    if (beaconId) {
      const bRef = db.collection('Beacons').doc(beaconId);
      const b = (await bRef.get()).data() as any;
      const live = b?.active === true && (!(b?.expiresAt?.toMillis?.() > 0) || b.expiresAt.toMillis() > Date.now());
      if (!live) {
        beaconId = null;
      } else {
        const scoped =
          (Array.isArray(b.groupIds) && b.groupIds.length > 0) || (Array.isArray(b.friendUids) && b.friendUids.length > 0);
        if (scoped) await bRef.update({ friendUids: FieldValue.arrayUnion(meUid) });
        // Into the beacon's audience NOW, and into the chat so far. Reads are audience-only
        // (firestore.rules), and the trigger that restamps audiences after a new friendship takes
        // seconds: the app opens this beacon the moment this call returns, and was told "no longer
        // active". The trigger later rewrites the same membership.
        await bRef.update({ audienceUids: FieldValue.arrayUnion(meUid) });
        const msgs = await bRef.collection('ChatMessages').get();
        for (let i = 0; i < msgs.docs.length; i += 400) {
          const batch = db.batch();
          msgs.docs.slice(i, i + 400).forEach((m) => batch.update(m.ref, { audienceUids: FieldValue.arrayUnion(meUid) }));
          await batch.commit();
        }
      }
    }
  } catch (err) {
    logger.warn('redeemInvite: beacon token handling failed', { meUid, err });
    beaconId = null;
  }

  // Came in through a group's link: connect them to the others who did too.
  await joinInviteGroup(String(req.data?.beaconToken ?? ''), inviterUid, meUid);

  // They said "I'm in" on the web page before installing: move that RSVP onto their account, so
  // the owner sees one person (not a guest and a newcomer) and it survives as theirs.
  if (beaconId) {
    await carryGuestRsvp(beaconId, meUid, String(req.data?.guestId ?? ''));
    await carryGuestVote(beaconId, meUid, String(req.data?.guestId ?? ''));
  }

  if (outcome.status === 'already') return { ok: true, already: true, inviterUid, beaconId };

  // Attribution (funnel): who brought this account in, written once. `via` is how the code got
  // here ('link' tapped, 'install' carried through the store, 'web'); it is a label only.
  try {
    const via = ['link', 'install', 'web'].includes(String(req.data?.via)) ? String(req.data.via) : 'link';
    await db.runTransaction(async (tx) => {
      const meSnap = await tx.get(meUserRef);
      if (meSnap.exists && !(meSnap.data() as any)?.invitedBy) {
        tx.set(
          meUserRef,
          { invitedBy: inviterUid, invitedAt: FieldValue.serverTimestamp(), invitedVia: via, invitedToBeacon: !!beaconId },
          { merge: true }
        );
        tx.set(invUserRef, { inviteCount: FieldValue.increment(1) }, { merge: true });
      }
    });
  } catch (err) {
    logger.warn('redeemInvite: attribution write failed', { meUid, err });
  }

  // Tell the inviter their link worked (push + a celebration next time they open the app).
  // "X joined BeKin" is only true of a new account: someone who was already here and tapped the
  // link gets 'linked' ("X used your friend link") instead.
  let noticeKind: FriendNoticeKind = 'joined';
  try {
    const createdMs = Date.parse((await getAuth(app).getUser(meUid)).metadata.creationTime);
    if (Number.isFinite(createdMs) && Date.now() - createdMs > 24 * 60 * 60 * 1000) noticeKind = 'linked';
  } catch (err) {
    logger.warn('redeemInvite: account age lookup failed', { meUid, err });
  }
  await writeFriendNotice(inviterUid, meUid, noticeKind);

  logger.info('redeemInvite: friendship created', { meUid, inviterUid, code });
  return { ok: true, inviterUid, inviterUsername: outcome.inviterUsername, beaconId };
});
