// functions/src/postCleanup.ts
//
// Deleting a post deletes it EVERYWHERE (Brian, 2026-12-06: "deleting a post should delete it
// everywhere"). The app deletes only Posts/{id}; whichever screen it was deleted from, this
// takes away everything else that points at it:
//   - its comments and likes (subcollections stay behind a deleted doc; comments are other
//     people's words)
//   - the author's pin (Profiles/{author}.pinnedPostIds)
//   - the author's complaint record, if it was a complaint's BeKin post (users/{a}/complaints)
//   - everyone's Liked and Hidden entries for it (users/{x}/likedPosts|hiddenPosts/{id})
//   - bell entries about it (users/{x}/activity with data.postId)
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

async function deleteAll(q: FirebaseFirestore.Query): Promise<void> {
  while (true) {
    const snap = await q.limit(300).get();
    if (snap.empty) return;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    if (snap.size < 300) return;
  }
}

export const onPostDeleted = onDocumentDeleted('Posts/{postId}', async (event) => {
  const postId = event.params.postId as string;
  const d = (event.data?.data() as any) ?? {};
  const author = String(d.author || d.authorUid || '');
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { await fn(); } catch (err: any) {
      if (err?.code === 5 || err?.code === 'not-found') return;
      logger.error(`onPostDeleted: ${name} failed`, { postId, err });
    }
  };
  await Promise.all([
    step('subcollections', () => db.recursiveDelete(db.collection('Posts').doc(postId))),
    author ? step('pin', async () => {
      const ref = db.collection('Profiles').doc(author);
      const ids = (await ref.get()).get('pinnedPostIds');
      if (Array.isArray(ids) && ids.includes(postId)) await ref.update({ pinnedPostIds: FieldValue.arrayRemove(postId) });
    }) : Promise.resolve(),
    author ? step('complaint', async () => {
      const snap = await db.collection('users').doc(author).collection('complaints').where('postId', '==', postId).get();
      await Promise.all(snap.docs.map((c) => c.ref.update({ visibility: 'hidden', postId: null })));
    }) : Promise.resolve(),
    step('likedPosts', () => deleteAll(db.collectionGroup('likedPosts').where('postId', '==', postId))),
    step('hiddenPosts', () => deleteAll(db.collectionGroup('hiddenPosts').where('postId', '==', postId))),
    step('activity', () => deleteAll(db.collectionGroup('activity').where('data.postId', '==', postId))),
  ]);
});
