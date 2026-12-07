// functions/src/listVisibility.ts
//
// Every profile list carries `visibility` ('public' | 'friends' | 'me'; lib/listVisibility.ts).
// The profile screen asks only for the lists a viewer may see, with where('visibility','in',...),
// so a list with no field would be shown to nobody but its owner. Builds before 1.2.31 save new
// lists without it; this fills in the default (Public) the moment such a list is written.
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';

const app = getApps().length ? getApp() : initializeApp();
getFirestore(app);

export const onProfileListWritten = onDocumentWritten('Profiles/{uid}/lists/{listId}', async (event) => {
  const after = event.data?.after;
  if (!after?.exists) return;
  const v = after.get('visibility');
  if (v === 'public' || v === 'friends' || v === 'me') return;
  await after.ref.set({ visibility: 'public' }, { merge: true });
});
