#!/usr/bin/env node
// tools/backfillPostVisibility.js
//
// One-off for the 2026-12-03 change "a post is only public when it is MARKED public"
// (Posts.visibility, functions/src/audience.ts). Before it, every post of a public profile was
// public with nothing written on the post. Those posts are public today and their authors chose
// that, so this writes the choice down: visibility 'public' on every post that currently carries
// the server's `public: true` and has no visibility yet. It makes nothing public that is not
// already, and without it the next restamp would quietly turn all of them friends only.
//
// A post the author already kept to friends (the short-lived `friendsOnly: true`) is left alone:
// no field means friends only.
//
// Idempotent. Defaults to a DRY RUN; pass --commit to write.
//   node tools/backfillPostVisibility.js
//   node tools/backfillPostVisibility.js --commit
//
// Auth: Application Default Credentials (gcloud auth application-default login).
const path = require('node:path');
const admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'));

const COMMIT = process.argv.includes('--commit');
admin.initializeApp({ projectId: 'waldgrave-profiles' });
const db = admin.firestore();

(async () => {
  const snap = await db.collection('Posts').where('public', '==', true).get();
  const todo = snap.docs.filter((d) => d.get('visibility') === undefined && d.get('friendsOnly') !== true);
  const authors = new Set(todo.map((d) => String(d.get('author') || '')));
  console.log(`public posts: ${snap.size}; to mark visibility 'public': ${todo.length} (from ${authors.size} authors)`);
  if (!COMMIT) { console.log('dry run, nothing written. Pass --commit to write.'); return; }
  for (let i = 0; i < todo.length; i += 450) {
    const batch = db.batch();
    for (const d of todo.slice(i, i + 450)) batch.update(d.ref, { visibility: 'public' });
    await batch.commit();
  }
  console.log(`wrote ${todo.length}`);
})().catch((err) => { console.error(err); process.exit(1); });
