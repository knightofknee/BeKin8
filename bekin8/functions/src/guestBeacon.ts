// functions/src/guestBeacon.ts
// The web side of sharing a beacon with people who are not on BeKin yet.
//
//   ensureBeaconShare({beaconId})  callable, owner only: mints the beacon's share token.
//   invitePreview   GET  ?code=&b=   who invited you + their open beacon, for the invite web page.
//   guestRsvp       POST {code,b?,guestId,name,on}   "I'm in" from the web, no account.
//   guestChat       GET  ?code=&b=&guestId=   /  POST {code,b,guestId,name,text}
//   guestVote       POST {code,b?,guestId,name,optionIds}   vote on an open time poll from the web.
//
// NAMES (Brian, 2026-11-30): a guest types whatever name they like. When it matches someone already
// in the beacon (an app user, or an earlier guest) the app user keeps the name and the guest is
// SHOWN as "Rob2", "Rob3", ... The write endpoints answer NAME_TAKEN with the name they would get,
// so the page can ask "change it, or go in as Rob2?"; sending confirmDup accepts it. The name a
// guest ends up with is kept per beacon (Beacons/{id}/Guests/{public guest id}, server-only) so it never
// changes under them between an RSVP, a vote and a chat line.
//
// GUEST IDS: the id the browser keeps is the guest's only credential, so it is SECRET. It arrives
// in a request, is hashed on arrival (guestPublicId) and only the hash is ever stored or returned:
// doc ids, actorUid/authorUid, vote docs, the Guests registry, rate counters. Someone who reads a
// beacon's chat or votes learns public ids only, and those cannot be sent back in as a credential.
//
// A share link is the owner's friend link plus the token: /bekin/invite/CODE?b=TOKEN. The token is
// what proves the OWNER chose to show this beacon outside the app, so it unlocks more than a bare
// friend link does:
//   bare friend link  -> shows the inviter's open beacon only when it is for ALL their friends
//                        (whoever taps the link becomes a friend and would see it anyway); RSVP only.
//   link with a token -> shows that beacon whatever its audience, and opens its chat to the guest.
//
// Guests are written into the beacon's ChatMessages by the Admin SDK with uid "guest_<public id>"
// (a one-way hash of the random string the browser keeps), so the app shows them in the going line
// and the chat like anyone else, and the existing chat/RSVP push trigger tells the owner. BeaconShares and GuestRate
// have no rules block: clients can never touch them.
import { createHash, randomBytes } from 'node:crypto';
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { whenLabel } from './beaconWhen.js';
import { clientIp } from './clientIp.js';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

const CORS = ['https://www.waldgrave.com', 'https://waldgrave.com', 'http://localhost:3000'];
const CODE_RE = /^[A-Z0-9]{6}$/;
export const TOKEN_RE = /^[a-z0-9]{16}$/;
const GUEST_RE = /^[a-z0-9]{12,32}$/;
/** The id a guest is KNOWN by (doc ids, uid fields): a one-way hash of the secret id their browser
 *  sends. Never store or return the secret itself. */
export const guestPublicId = (guestId: string): string => createHash('sha256').update(guestId).digest('hex').slice(0, 24);
/** The secret guest id from a request, turned straight into its public id. '' when malformed. */
const publicIdFrom = (raw: unknown): string => {
  const secret = clean(raw);
  return GUEST_RE.test(secret) ? guestPublicId(secret) : '';
};
const TOKEN_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
/** One line, no control characters, capped. */
const tidy = (v: unknown, max: number): string =>
  clean(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').slice(0, max);

function genToken(): string {
  const bytes = randomBytes(16);
  let out = '';
  for (let i = 0; i < 16; i++) out += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
  return out;
}

// ---- share token ----

export const ensureBeaconShare = onCall({ enforceAppCheck: true }, async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const beaconId = clean(req.data?.beaconId);
  if (!beaconId) throw new HttpsError('invalid-argument', 'beaconId required.');
  const beacon = await db.collection('Beacons').doc(beaconId).get();
  if (!beacon.exists || (beacon.data() as any)?.ownerUid !== uid) {
    throw new HttpsError('permission-denied', 'Only the owner can share a beacon.');
  }
  const existing = await db.collection('BeaconShares').where('beaconId', '==', beaconId).limit(1).get();
  if (!existing.empty) return { token: existing.docs[0].id };
  const token = genToken();
  await db.collection('BeaconShares').doc(token).set({
    beaconId,
    ownerUid: uid,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { token };
});

/**
 * A GROUP invite with no beacon behind it ("Text a group" on Friends while nothing is lit): a token
 * of its own, so the people who come in through that one text can be connected to each other as
 * well as to the sender (redeemInvite). A new token per text: two different friend groups must
 * never be merged because the same person invited both.
 */
export const ensureGroupInvite = onCall({ enforceAppCheck: true }, async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const token = genToken();
  await db.collection('BeaconShares').doc(token).set({
    beaconId: null,
    group: true,
    ownerUid: uid,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { token };
});

/** A share token that belongs to `ownerUid` (a beacon's, or a bare group invite's): its doc ref. */
export async function ownedShareRef(token: string, ownerUid: string): Promise<FirebaseFirestore.DocumentReference | null> {
  if (!TOKEN_RE.test(token)) return null;
  const ref = db.collection('BeaconShares').doc(token);
  const snap = await ref.get();
  return snap.exists && (snap.data() as any)?.ownerUid === ownerUid ? ref : null;
}

/** The beacon a share token points at, when the token belongs to `ownerUid`. */
export async function sharedBeaconId(token: string, ownerUid: string): Promise<string | null> {
  if (!TOKEN_RE.test(token)) return null;
  const snap = await db.collection('BeaconShares').doc(token).get();
  const d = snap.data() as any;
  return snap.exists && d?.ownerUid === ownerUid && typeof d?.beaconId === 'string' ? d.beaconId : null;
}

// ---- resolving what a link may show ----

type Resolved = {
  inviterUid: string;
  inviterName: string;
  /** The beacon this link shows, if any. */
  beacon: { id: string; data: any } | null;
  /** The link carried a valid share token (chat allowed). */
  shared: boolean;
  /** A shared beacon that has since been put out or expired. */
  ended: boolean;
};

const isLive = (b: any, nowMs: number): boolean => {
  const exp = b?.expiresAt?.toMillis?.() ?? 0;
  return b?.active === true && (!exp || exp > nowMs);
};

/** A name for a beacon that is safe to hand to a web page (the doc id holds the owner's uid). The
 *  page keys "I said I'm in" on it, so a link that now shows a different beacon starts clean. */
const beaconKey = (beaconId: string): string => createHash('sha256').update(`bekin-beacon|${beaconId}`).digest('hex').slice(0, 12);

export async function resolveLink(codeRaw: unknown, tokenRaw: unknown): Promise<Resolved | null> {
  const code = clean(codeRaw).toUpperCase();
  if (!CODE_RE.test(code)) return null;
  const inv = await db.collection('Invites').doc(code).get();
  const inviterUid = inv.exists ? clean((inv.data() as any)?.uid) : '';
  if (!inviterUid) return null;

  const prof = ((await db.collection('Profiles').doc(inviterUid).get()).data() as any) ?? {};
  const inviterName = clean(prof.displayName) || clean(prof.username) || 'A friend';
  const nowMs = Date.now();
  const out: Resolved = { inviterUid, inviterName, beacon: null, shared: false, ended: false };

  const token = clean(tokenRaw);
  // A bare group invite (no beacon of its own): the sender picked these people, so whatever
  // open-to-all beacon the sender has lit is shown WITH its chat, like a shared beacon.
  let groupInvite = false;
  if (token) {
    groupInvite = !!(await ownedShareRef(token, inviterUid));
    const beaconId = await sharedBeaconId(token, inviterUid);
    if (beaconId) {
      const snap = await db.collection('Beacons').doc(beaconId).get();
      if (snap.exists && isLive(snap.data(), nowMs)) {
        out.beacon = { id: snap.id, data: snap.data() };
        out.shared = true;
        return out;
      }
      // The beacon this link was made for is out. A beacon's doc is per calendar day, so putting
      // it out and relighting after midnight (or lighting again the next day) is a NEW doc, and
      // the link people already have used to say "ended" while the owner's beacon was burning.
      // The link follows to the owner's live beacon when it is the same room continued: one the
      // owner has shared too, or one lit for the same people as the beacon the link was made for.
      const next = await followOn(inviterUid, snap.exists ? snap.data() : null, nowMs);
      if (next) {
        out.beacon = next;
        out.shared = true;
      } else {
        out.ended = true;
      }
      return out;
    }
  }

  // No token: the inviter's own open beacon, only when it is for all of their friends.
  const qs = await db.collection('Beacons').where('ownerUid', '==', inviterUid).where('active', '==', true).get();
  const open = qs.docs
    .map((d) => ({ id: d.id, data: d.data() as any }))
    .filter(({ data }) => {
      const scoped =
        (Array.isArray(data.groupIds) && data.groupIds.length > 0) ||
        (Array.isArray(data.friendUids) && data.friendUids.length > 0) ||
        (Array.isArray(data.allowedUids) && data.allowedUids.length > 0);
      return isLive(data, nowMs) && !data.rallyOf && !scoped;
    })
    .sort((a, b) => (a.data.startAt?.toMillis?.() ?? 0) - (b.data.startAt?.toMillis?.() ?? 0));
  out.beacon = open[0] ?? null;
  if (out.beacon && groupInvite) out.shared = true;
  return out;
}

const scopeKey = (d: any): string =>
  JSON.stringify([
    (Array.isArray(d?.groupIds) ? [...d.groupIds] : []).sort(),
    (Array.isArray(d?.friendUids) ? [...d.friendUids] : []).sort(),
  ]);

/** The owner's live beacon that an ended shared beacon's link may follow to (see resolveLink). */
async function followOn(ownerUid: string, ended: any, nowMs: number): Promise<{ id: string; data: any } | null> {
  const qs = await db.collection('Beacons').where('ownerUid', '==', ownerUid).where('active', '==', true).get();
  const live = qs.docs
    .map((d) => ({ id: d.id, data: d.data() as any }))
    .filter(({ data }) => isLive(data, nowMs) && !data.rallyOf)
    .sort((a, b) => (b.data.startAt?.toMillis?.() ?? 0) - (a.data.startAt?.toMillis?.() ?? 0));
  for (const b of live) {
    if (ended && scopeKey(b.data) === scopeKey(ended)) return b;
    const sharedToo = await db.collection('BeaconShares').where('beaconId', '==', b.id).limit(1).get();
    if (!sharedToo.empty) return b;
  }
  return null;
}

async function goingNames(beaconId: string, ownerUid: string): Promise<string[]> {
  const qs = await db
    .collection('Beacons')
    .doc(beaconId)
    .collection('ChatMessages')
    .where('type', '==', 'system')
    .where('subtype', '==', 'im-in')
    .get();
  const byActor = new Map<string, { name: string; at: number }>();
  qs.forEach((d) => {
    const m = d.data() as any;
    const actor = clean(m.actorUid);
    if (!actor || actor === ownerUid || byActor.has(actor)) return;
    byActor.set(actor, { name: (clean(m.actorName) || 'Someone').split(' ')[0], at: m.createdAt?.toMillis?.() ?? 0 });
  });
  return Array.from(byActor.values())
    .sort((a, b) => a.at - b.at)
    .map((g) => g.name);
}

// ---- guest names ----

const lower = (v: string) => v.trim().toLowerCase();

/** Names already spoken for in this beacon: its owner and audience (full name and first name),
 *  plus every other guest's shown name. Lowercased. */
async function takenNames(beaconId: string, b: any, exceptGuestPid: string): Promise<Set<string>> {
  const taken = new Set<string>();
  const add = (n: unknown) => {
    const full = lower(clean(n));
    if (!full) return;
    taken.add(full);
    taken.add(full.split(/\s+/)[0]);
  };
  const uids = Array.from(
    new Set<string>([clean(b?.ownerUid), ...(Array.isArray(b?.audienceUids) ? b.audienceUids : [])].filter(Boolean))
  ).slice(0, 80);
  if (uids.length) {
    const snaps = await db.getAll(...uids.map((u) => db.collection('Profiles').doc(u)));
    snaps.forEach((p) => {
      const d = (p.data() as any) ?? {};
      add(d.displayName);
      add(d.username);
    });
  }
  add(b?.ownerName);
  const guests = await db.collection('Beacons').doc(beaconId).collection('Guests').get();
  guests.forEach((g) => {
    if (g.id !== exceptGuestPid) taken.add(lower(clean((g.data() as any)?.shown)));
  });
  return taken;
}

type NameResult = { ok: true; shown: string } | { ok: false; suggest: string; full?: false } | { ok: false; full: true };

/** The name this guest is shown under in this beacon. A clash needs `confirmDup` to go through.
 *  `guestPid` is the PUBLIC id: the registry has no rules block (server-only), and is keyed by the
 *  public id anyway so the secret is never at rest. */
async function guestShownName(beaconId: string, b: any, guestPid: string, name: string, confirmDup: boolean): Promise<NameResult> {
  const ref = db.collection('Beacons').doc(beaconId).collection('Guests').doc(guestPid);
  const cur = ((await ref.get()).data() as any) ?? null;
  if (cur && lower(clean(cur.name)) === lower(name) && clean(cur.shown)) return { ok: true, shown: clean(cur.shown) };
  if (!cur) {
    const count = (await db.collection('Beacons').doc(beaconId).collection('Guests').count().get()).data().count;
    if (count >= MAX_GUESTS_PER_BEACON) return { ok: false, full: true };
  }
  const taken = await takenNames(beaconId, b, guestPid);
  let shown = name;
  if (taken.has(lower(name))) {
    let n = 2;
    while (taken.has(lower(`${name}${n}`)) && n < 500) n++;
    shown = `${name}${n}`;
    if (!confirmDup) return { ok: false, suggest: shown };
  }
  await ref.set({
    name,
    shown,
    updatedAt: FieldValue.serverTimestamp(),
    ...(b?.expiresAt instanceof Timestamp ? { expiresAt: b.expiresAt } : {}),
  });
  return { ok: true, shown };
}

// ---- rate limiting (per network, since guests have no account) ----

const ipHash = (ip: string) => createHash('sha256').update(`bekin-guest|${ip}`).digest('hex');
function callerIp(req: { headers: Record<string, unknown>; ip?: string }): string {
  return clientIp(req.headers, req.ip);
}
const RATE_WINDOW_MS = 60 * 60 * 1000;
// Three budgets per hour, each its own counter; a write must fit all of them:
//   per network   one household or office sharing an address
//   per guest     one browser
//   per beacon    everything guests do to ONE beacon, whatever addresses it comes from, so a
//                 flood spread across many networks still can't bury an owner's chat
const RATE_MAX_PER_NETWORK = 40;
const RATE_MAX_PER_GUEST = 25;
const RATE_MAX_PER_BEACON = 200;
// How many different guests one beacon takes in all.
const MAX_GUESTS_PER_BEACON = 60;

async function spend(key: string, max: number): Promise<boolean> {
  const ref = db.collection('GuestRate').doc(key);
  return db.runTransaction(async (tx) => {
    const d = ((await tx.get(ref)).data() as any) ?? {};
    const now = Date.now();
    const fresh = now - (Number(d.windowStart) || 0) > RATE_WINDOW_MS;
    const count = fresh ? 0 : Number(d.count) || 0;
    if (count >= max) return false;
    tx.set(ref, {
      windowStart: fresh ? now : d.windowStart,
      count: count + 1,
      expiresAt: Timestamp.fromMillis(now + 2 * RATE_WINDOW_MS),
    });
    return true;
  });
}

/** Counts one guest write against its network, its guest and its beacon. False = over budget, refuse. */
async function allowWrite(ip: string, guestPid: string, beaconId: string): Promise<boolean> {
  if (!ip) return false;
  // In this order, stopping at the first refusal, so a blocked network can't run down a beacon's budget.
  if (!(await spend(ipHash(ip), RATE_MAX_PER_NETWORK))) return false;
  if (!(await spend(`g_${guestPid}`, RATE_MAX_PER_GUEST))) return false;
  return spend(`b_${beaconId}`, RATE_MAX_PER_BEACON);
}

// invitePreview answers "does this code exist" to anyone, so MISSES are budgeted per network: a
// code that resolves never counts, and a network that runs out is refused outright for an hour
// (hits included, or a 200 against a 429 would still tell a guesser which codes are real).
const PREVIEW_MISS_MAX = 60;
const previewBlockRef = (netKey: string) => db.collection('GuestRate').doc(`pb_${netKey}`);

async function previewBlocked(netKey: string): Promise<boolean> {
  const d = ((await previewBlockRef(netKey).get()).data() as any) ?? {};
  return (Number(d.blockedUntil) || 0) > Date.now();
}

/** Counts one not-found lookup. False = the budget is spent, and the network is now blocked. */
async function spendPreviewMiss(netKey: string): Promise<boolean> {
  if (await spend(`pm_${netKey}`, PREVIEW_MISS_MAX)) return true;
  const now = Date.now();
  await previewBlockRef(netKey).set({
    blockedUntil: now + RATE_WINDOW_MS,
    expiresAt: Timestamp.fromMillis(now + 2 * RATE_WINDOW_MS),
  });
  return false;
}

// ---- endpoints ----

export const invitePreview = onRequest({ cors: CORS }, async (req, res) => {
  // No address at all is one shared bucket, so it cannot be a way around the limit.
  const netKey = ipHash(callerIp(req as any) || 'unknown');
  let blocked = false;
  try {
    blocked = await previewBlocked(netKey);
  } catch (err) {
    logger.warn('invitePreview: rate check failed', { err });
  }
  if (blocked) {
    res.status(429).json({ ok: false, error: 'RATE_LIMITED' });
    return;
  }
  const link = await resolveLink(req.query.code, req.query.b);
  if (!link) {
    let allowed = true;
    try {
      allowed = await spendPreviewMiss(netKey);
    } catch (err) {
      logger.warn('invitePreview: miss count failed', { err });
    }
    if (!allowed) {
      logger.warn('invitePreview: network blocked after too many misses');
      res.status(429).json({ ok: false, error: 'RATE_LIMITED' });
    } else {
      res.status(404).json({ ok: false });
    }
    return;
  }
  let beacon: Record<string, unknown> | null = null;
  if (link.beacon) {
    const b = link.beacon.data;
    const going = await goingNames(link.beacon.id, link.inviterUid);
    const pollOpen = b?.timePoll?.status === 'open';
    // An open time vote: the options and how many picked each, so the page can show the vote and
    // take one (guestVote). dayMs is the owner's local midnight; the page formats it.
    let poll: { id: string; dayMs: number; timeHHmm: string | null; count: number }[] = [];
    if (pollOpen && Array.isArray(b.timePoll.options)) {
      const votes = await db.collection('Beacons').doc(link.beacon.id).collection('TimeVotes').get();
      const counts = new Map<string, number>();
      votes.forEach((v) => {
        const ids = (v.data() as any)?.optionIds;
        if (Array.isArray(ids)) ids.forEach((id: unknown) => typeof id === 'string' && counts.set(id, (counts.get(id) ?? 0) + 1));
      });
      poll = b.timePoll.options
        .filter((o: any) => o && typeof o.id === 'string' && Number.isFinite(o.dayMs))
        .slice(0, 8)
        .map((o: any) => ({ id: o.id, dayMs: o.dayMs, timeHHmm: typeof o.timeHHmm === 'string' ? o.timeHHmm : null, count: counts.get(o.id) ?? 0 }));
    }
    beacon = {
      key: beaconKey(link.beacon.id),
      when: pollOpen ? '' : whenLabel(b),
      pollOpen,
      poll,
      message: tidy(b.message || b.details, 300),
      going: going.slice(0, 12),
      goingCount: going.length,
      canChat: link.shared,
    };
  }
  res.set('Cache-Control', 'public, max-age=15');
  res.json({ ok: true, inviterName: link.inviterName, beacon, ended: link.ended });
});

export const guestRsvp = onRequest({ cors: CORS }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const body = (req.body ?? {}) as any;
  const guestPid = publicIdFrom(body.guestId);
  const name = tidy(body.name, 30);
  const on = body.on !== false;
  if (!guestPid || (on && !name)) {
    res.status(400).json({ ok: false, error: 'BAD_REQUEST' });
    return;
  }
  const link = await resolveLink(body.code, body.b);
  if (!link?.beacon) {
    res.status(404).json({ ok: false, error: 'NO_BEACON' });
    return;
  }
  if (!(await allowWrite(callerIp(req as any), guestPid, link.beacon.id))) {
    res.status(429).json({ ok: false, error: 'RATE_LIMITED' });
    return;
  }
  const b = link.beacon.data;
  const actorUid = `guest_${guestPid}`;
  // One fixed doc per guest: re-sending is an overwrite, so the "RSVP'd" push fires once.
  const ref = db.collection('Beacons').doc(link.beacon.id).collection('ChatMessages').doc(`${actorUid}_rsvp`);
  if (!on) {
    await ref.delete();
    res.json({ ok: true, on: false });
    return;
  }
  const named = await guestShownName(link.beacon.id, b, guestPid, name, body.confirmDup === true);
  if (!named.ok) {
    if (named.full) res.status(429).json({ ok: false, error: 'RATE_LIMITED' });
    else res.status(409).json({ ok: false, error: 'NAME_TAKEN', suggest: named.suggest });
    return;
  }
  const shownName = named.shown;
  const exists = (await ref.get()).exists;
  await ref.set(
    {
      type: 'system',
      subtype: 'im-in',
      guest: true,
      actorUid,
      actorName: shownName,
      authorUid: actorUid,
      text: `${shownName} RSVP'd`,
      ...(Array.isArray(b.audienceUids) && b.audienceUids.length ? { audienceUids: b.audienceUids } : {}),
      ...(exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
      ...(b.expiresAt instanceof Timestamp ? { expiresAt: b.expiresAt } : {}),
    },
    { merge: true }
  );
  if (!exists) logger.info('guestRsvp', { beaconId: link.beacon.id, shared: link.shared });
  res.json({ ok: true, on: true, name: shownName });
});

export const guestChat = onRequest({ cors: CORS }, async (req, res) => {
  const src = (req.method === 'POST' ? req.body : req.query) as any;
  const guestPid = publicIdFrom(src?.guestId);
  if (!guestPid) {
    res.status(400).json({ ok: false, error: 'BAD_REQUEST' });
    return;
  }
  const link = await resolveLink(src?.code, src?.b);
  // Chat needs the share token: a bare friend link never opens anyone's conversation.
  if (!link?.beacon || !link.shared) {
    res.status(404).json({ ok: false, error: 'NO_BEACON' });
    return;
  }
  const b = link.beacon.data;
  const col = db.collection('Beacons').doc(link.beacon.id).collection('ChatMessages');
  const me = `guest_${guestPid}`;

  if (req.method === 'POST') {
    const name = tidy(src.name, 30);
    const text = clean(src.text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, '').slice(0, 500);
    if (!name || !text) {
      res.status(400).json({ ok: false, error: 'BAD_REQUEST' });
      return;
    }
    if (!(await allowWrite(callerIp(req as any), guestPid, link.beacon.id))) {
      res.status(429).json({ ok: false, error: 'RATE_LIMITED' });
      return;
    }
    const named = await guestShownName(link.beacon.id, b, guestPid, name, src.confirmDup === true);
    if (!named.ok) {
      if (named.full) res.status(429).json({ ok: false, error: 'RATE_LIMITED' });
      else res.status(409).json({ ok: false, error: 'NAME_TAKEN', suggest: named.suggest });
      return;
    }
    await col.add({
      type: 'user',
      guest: true,
      text,
      authorUid: me,
      // Plain: the app marks a guest by the uid (a small globe), not by rewriting their name.
      authorName: named.shown,
      ...(Array.isArray(b.audienceUids) && b.audienceUids.length ? { audienceUids: b.audienceUids } : {}),
      createdAt: FieldValue.serverTimestamp(),
      ...(b.expiresAt instanceof Timestamp ? { expiresAt: b.expiresAt } : {}),
    });
  } else if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }

  const qs = await col.orderBy('createdAt', 'desc').limit(60).get();
  const messages = qs.docs
    .map((d) => ({ id: d.id, m: d.data() as any }))
    .filter(({ m }) => m.type !== 'system' || m.subtype === 'im-in')
    .reverse()
    .map(({ id, m }) => {
      const system = m.type === 'system';
      return {
        id,
        system,
        name: clean(system ? m.actorName : m.authorName) || 'Someone',
        text: system ? (m.rally ? 'is rallying' : 'is going') : m.kind === 'gif' ? 'sent a GIF' : clean(m.text),
        at: m.createdAt?.toMillis?.() ?? 0,
        // Worked out here from the caller's own (hashed) id: the page never compares ids itself.
        mine: (system ? m.actorUid : m.authorUid) === me,
      };
    });
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, messages });
});

/** A vote on an open time poll, from the web. Same doc shape the app writes (lib/timePoll), keyed
 *  by the guest's public id, so the app counts it and shows the name like anyone else's. An empty list
 *  clears the vote. */
export const guestVote = onRequest({ cors: CORS }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const body = (req.body ?? {}) as any;
  const guestPid = publicIdFrom(body.guestId);
  const name = tidy(body.name, 30);
  const picked: string[] = Array.isArray(body.optionIds) ? body.optionIds.filter((x: unknown) => typeof x === 'string').slice(0, 8) : [];
  if (!guestPid || (picked.length > 0 && !name)) {
    res.status(400).json({ ok: false, error: 'BAD_REQUEST' });
    return;
  }
  const link = await resolveLink(body.code, body.b);
  const b = link?.beacon?.data;
  if (!link?.beacon || b?.timePoll?.status !== 'open') {
    res.status(404).json({ ok: false, error: 'NO_POLL' });
    return;
  }
  if (!(await allowWrite(callerIp(req as any), guestPid, link.beacon.id))) {
    res.status(429).json({ ok: false, error: 'RATE_LIMITED' });
    return;
  }
  const valid = new Set<string>((b.timePoll.options ?? []).map((o: any) => String(o?.id ?? '')));
  const optionIds = picked.filter((id) => valid.has(id));
  const ref = db.collection('Beacons').doc(link.beacon.id).collection('TimeVotes').doc(`guest_${guestPid}`);
  if (optionIds.length === 0) {
    await ref.delete();
    res.json({ ok: true, optionIds: [] });
    return;
  }
  const named = await guestShownName(link.beacon.id, b, guestPid, name, body.confirmDup === true);
  if (!named.ok) {
    if (named.full) res.status(429).json({ ok: false, error: 'RATE_LIMITED' });
    else res.status(409).json({ ok: false, error: 'NAME_TAKEN', suggest: named.suggest });
    return;
  }
  await ref.set({
    uid: `guest_${guestPid}`,
    guest: true,
    name: named.shown,
    optionIds,
    updatedAt: FieldValue.serverTimestamp(),
  });
  res.json({ ok: true, optionIds, name: named.shown });
});
