#!/usr/bin/env node
// tools/backfillSearch.js
//
// One-off backfill for the Search tab's server-kept fields (functions/src/search.ts). The triggers
// there stamp them from now on; this stamps what already existed:
//
//   Posts     topScore + searchTokens on every post Search may show (public: true, not feedHidden),
//             and REMOVES both from any post that carries them but is no longer eligible.
//   Profiles  followerCount + displayNameLower on every public profile.
//
// The tokenizer and the score formula are loaded from the compiled functions code
// (functions/lib/searchText.js), so this can never drift from what the triggers write. Build the
// functions first if that file is missing:  cd functions && npm run build
//
// Idempotent: a document whose fields are already right is skipped, so it is safe to re-run.
// Defaults to a DRY RUN; pass --commit to actually write.
//
//   node tools/backfillSearch.js            # report only, writes nothing
//   node tools/backfillSearch.js --commit    # perform the backfill
//
// Auth: uses Application Default Credentials (gcloud auth application-default login).

// firebase-admin lives in functions/node_modules (the app itself uses the client SDK, not admin),
// so resolve it from there explicitly rather than relying on the cwd this is run from.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'));

const PROJECT_ID = 'waldgrave-profiles';
const COMMIT = process.argv.includes('--commit');
const BATCH_LIMIT = 450; // Firestore caps a WriteBatch at 500 ops.

admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();
const { FieldValue, Timestamp } = admin.firestore;

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function millisOf(v) {
  if (v instanceof Timestamp) return v.toMillis();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return null;
}

/** Mirrors createdMsOf in functions/src/search.ts: the stated date, capped by the doc's own
 *  (unforgeable) create time. */
function createdMsOf(data, createTime) {
  const stated = millisOf(data.timestampServer) ?? millisOf(data.timestamp) ?? millisOf(data.createdAt);
  const made = createTime ? createTime.toMillis() : Date.now();
  return stated === null ? made : Math.min(stated, made);
}

/** Mirrors commentsPerCommenter in functions/src/search.ts. */
async function commentsPerCommenter(postRef, authorUid) {
  const snap = await postRef.collection('comments').select('authorUid', 'deleted').limit(2000).get();
  const per = new Map();
  snap.forEach((d) => {
    const c = d.data() || {};
    const uid = String(c.authorUid || '');
    if (!uid || uid === authorUid || c.deleted === true) return;
    per.set(uid, (per.get(uid) || 0) + 1);
  });
  return Array.from(per.values());
}

function sameList(a, b) {
  return Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);
}

async function commit(writes, label) {
  if (!COMMIT || writes.length === 0) return;
  let written = 0;
  for (const group of chunk(writes, BATCH_LIMIT)) {
    const batch = db.batch();
    for (const w of group) batch.update(w.ref, w.data);
    await batch.commit();
    written += group.length;
    console.log(`  ${label}: wrote ${written}/${writes.length}`);
  }
}

async function backfillPosts(text) {
  const [publicSnap, scoredSnap, tokenSnap] = await Promise.all([
    db.collection('Posts').where('public', '==', true).get(),
    db.collection('Posts').orderBy('topScore').get(),       // every post that has a score
    db.collection('Posts').orderBy('searchTokens').get(),   // every post that has tokens
  ]);
  const docs = new Map();
  for (const snap of [publicSnap, scoredSnap, tokenSnap]) snap.forEach((d) => docs.set(d.id, d));

  const writes = [];
  let eligible = 0;
  let stripped = 0;
  for (const group of chunk(Array.from(docs.values()), 20)) {
    await Promise.all(group.map(async (d) => {
      const data = d.data() || {};
      if (data.public !== true || data.feedHidden === true) {
        if (data.topScore !== undefined || data.searchTokens !== undefined) {
          stripped++;
          writes.push({ ref: d.ref, data: { topScore: FieldValue.delete(), searchTokens: FieldValue.delete() } });
        }
        return;
      }
      eligible++;
      const patch = {};
      const tokens = text.postSearchTokens(data.title, data.content);
      if (!sameList(data.searchTokens, tokens)) patch.searchTokens = tokens;
      const per = await commentsPerCommenter(d.ref, String(data.author || ''));
      const score = text.topScore(createdMsOf(data, d.createTime), text.engagementPoints(per) + text.likePoints(data.likeCount));
      if (data.topScore !== score) patch.topScore = score;
      if (Object.keys(patch).length > 0) writes.push({ ref: d.ref, data: patch });
    }));
  }
  console.log(
    `Posts: ${publicSnap.size} public, ${eligible} searchable, ` +
      `${stripped} to strip (no longer searchable), ${writes.length} to write`
  );
  await commit(writes, 'Posts');
  return writes.length;
}

async function backfillProfiles() {
  const snap = await db.collection('Profiles').where('publicProfile', '==', true).get();
  const writes = [];
  for (const group of chunk(snap.docs, 20)) {
    await Promise.all(group.map(async (d) => {
      const data = d.data() || {};
      const patch = {};
      const lower = (typeof data.displayName === 'string' ? data.displayName : '').trim().toLowerCase();
      if (data.displayNameLower !== lower) patch.displayNameLower = lower;
      const count = (await db.collection('Follows').where('followeeUid', '==', d.id).count().get()).data().count;
      if (data.followerCount !== count) patch.followerCount = count;
      if (Object.keys(patch).length > 0) writes.push({ ref: d.ref, data: patch });
    }));
  }
  console.log(`Profiles: ${snap.size} public, ${writes.length} to write`);
  await commit(writes, 'Profiles');
  return writes.length;
}

(async () => {
  const compiled = path.join(__dirname, '..', 'functions', 'lib', 'searchText.js');
  let text;
  try {
    text = await import(pathToFileURL(compiled).href);
  } catch (err) {
    console.error(`Could not load ${compiled}. Build the functions first: cd functions && npm run build`);
    process.exit(1);
  }

  console.log(`Project: ${PROJECT_ID}  (${COMMIT ? 'COMMIT' : 'dry run, pass --commit to write'})`);
  const posts = await backfillPosts(text);
  const profiles = await backfillProfiles();
  console.log(
    COMMIT
      ? `Done. ${posts} posts and ${profiles} profiles written.`
      : `Dry run. ${posts} posts and ${profiles} profiles would be written.`
  );
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
