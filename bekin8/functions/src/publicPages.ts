// functions/src/publicPages.ts
// Read-only JSON for the public web pages on waldgrave.com ("outside links"):
//
//   publicPost     GET ?id=         one public post                -> /bekin/p/<id>
//   publicProfile  GET ?username=   a public profile + recent posts -> /bekin/u/<username>
//
// Nobody is signed in on those pages, so these endpoints decide what the open web may see. They
// mirror the app's own idea of "public" (functions/src/audience.ts, the Search tab) and then stay
// on the careful side of it:
//   * the post carries the server-stamped `public: true`, AND
//   * its author's profile has `publicProfile: true` right now (the stamp is rewritten by a trigger
//     when someone goes private, so there is a short window where it is stale), AND
//   * it is not `feedHidden` ("my profile only"; the Search tab never shows those either), AND
//   * it is not a complaint. A complaint's home outside the app is its Universal Complaint System
//     page, under its anonymous name. Showing the same words here under the BeKin name would tie
//     the two together for anyone on the web.
// Anything else answers with the same bare 404, whether the thing is private or does not exist, so
// the page can only say "this is only visible in the BeKin app".
//
// Only display fields leave here. Never audienceUids, profileAudienceUids, emails, or any uid.
// No writes anywhere in this file.
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

const CORS = ['https://www.waldgrave.com', 'https://waldgrave.com', 'http://localhost:3000'];
const POST_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PROFILE_POSTS = 20;
const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

type PublicAuthor = { username: string; displayName: string; color: string };
type PublicPost = { id: string; title: string; content: string; link: string | null; at: number };

/** The author as the page shows them, or null when their profile is not public. */
function publicAuthor(prof: any): PublicAuthor | null {
  if (prof?.publicProfile !== true) return null;
  const username = clean(prof.username);
  if (!username) return null;
  const color = clean(prof.profileColor) || clean(prof.avatarColor);
  return {
    username,
    displayName: clean(prof.displayName) || username,
    color: /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#2F6FED',
  };
}

/** The post as the page shows it, or null when it is not for the open web. */
function publicPostOf(id: string, d: any): PublicPost | null {
  if (!d || d.public !== true || d.feedHidden === true || d.complaint === true) return null;
  const link = clean(d.link ?? d.url);
  const ts = d.timestampServer?.toMillis?.() ?? (typeof d.timestamp === 'number' ? d.timestamp : 0);
  return {
    id,
    title: clean(d.title),
    content: clean(d.content),
    link: /^https?:\/\//i.test(link) ? link : null,
    at: ts,
  };
}

function notPublic(res: { status: (n: number) => any; set: (k: string, v: string) => any }) {
  res.set('Cache-Control', 'no-store');
  res.status(404).json({ ok: false });
}

export const publicPost = onRequest({ cors: CORS }, async (req, res) => {
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }
  const id = clean(req.query.id);
  if (!POST_ID_RE.test(id)) return notPublic(res);

  const snap = await db.collection('Posts').doc(id).get();
  const data = snap.data() as any;
  const post = snap.exists ? publicPostOf(snap.id, data) : null;
  const authorUid = clean(data?.author);
  if (!post || !authorUid) return notPublic(res);

  const author = publicAuthor((await db.collection('Profiles').doc(authorUid).get()).data());
  if (!author) return notPublic(res);

  res.set('Cache-Control', 'public, max-age=60');
  res.json({ ok: true, post, author });
});

export const publicProfile = onRequest({ cors: CORS }, async (req, res) => {
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }
  const lower = clean(req.query.username).toLowerCase();
  if (!lower || lower.length > 40) return notPublic(res);

  // The same lookup the app's profile screen makes for a stranger.
  const found = await db
    .collection('Profiles')
    .where('publicProfile', '==', true)
    .where('usernameLower', '==', lower)
    .limit(1)
    .get();
  const doc = found.docs[0];
  const author = doc ? publicAuthor(doc.data()) : null;
  if (!doc || !author) return notPublic(res);

  // Same query (and index) as the profile screen's public branch. A few extra are read because
  // complaints and "my profile only" posts are dropped afterwards.
  const qs = await db
    .collection('Posts')
    .where('public', '==', true)
    .where('author', '==', doc.id)
    .orderBy('timestamp', 'desc')
    .limit(PROFILE_POSTS * 2)
    .get();
  const posts = qs.docs
    .map((d) => publicPostOf(d.id, d.data()))
    .filter((p): p is PublicPost => !!p)
    .slice(0, PROFILE_POSTS);

  res.set('Cache-Control', 'public, max-age=60');
  res.json({ ok: true, profile: { ...author, bio: clean((doc.data() as any).bio) }, posts });
});
