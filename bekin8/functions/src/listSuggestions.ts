// functions/src/listSuggestions.ts
// The bell side of list suggestions (lib/listSuggestions.ts): a new (or replaced) suggestion tells
// the list's owner; the owner adding one tells whoever suggested it. Dismissing says nothing.
// Undoing a dismiss says nothing either. Blocked either way: nothing is logged.
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { logActivity } from './activity.js';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

async function blockedEitherWay(a: string, b: string): Promise<boolean> {
  const [x, y] = await db.getAll(
    db.collection('users').doc(a).collection('blocks').doc(b),
    db.collection('users').doc(b).collection('blocks').doc(a)
  );
  return x.exists || y.exists;
}

export const onListSuggestionWritten = onDocumentWritten(
  'Profiles/{ownerUid}/lists/{listId}/suggestions/{sid}',
  async (event) => {
    const before = event.data?.before?.exists ? (event.data.before.data() as any) : null;
    const after = event.data?.after?.exists ? (event.data.after.data() as any) : null;
    if (!after) return;
    const { ownerUid, listId, sid } = event.params as { ownerUid: string; listId: string; sid: string };
    if (!ownerUid || !sid || ownerUid === sid) return;
    if (await blockedEitherWay(ownerUid, sid)) return;

    const owner = ((await db.collection('Profiles').doc(ownerUid).get()).data() as any) ?? {};
    const ownerUsername = String(owner.username || '').trim();
    const list = ((await db.collection('Profiles').doc(ownerUid).collection('lists').doc(listId).get()).data() as any) ?? {};
    const listTitle = String(list.title || 'your list').trim();
    const data: Record<string, string> = { list: listId };
    if (ownerUsername) data.username = ownerUsername;
    if (typeof after.postId === 'string' && after.postId) data.postId = after.postId;

    const text = String(after.text || '').trim();
    // New = a fresh write by the suggester (it always stamps a new createdAt). The owner undoing a
    // dismiss puts it back to open with the same createdAt: that is not news, so no bell.
    const sameTime = (a: any, b: any) => !!a && !!b && typeof a.isEqual === 'function' && a.isEqual(b);
    const isNew = after.status === 'open' && (!before || !sameTime(before.createdAt, after.createdAt));
    if (isNew) {
      const name = String(after.name || 'Someone').trim();
      await logActivity(
        ownerUid,
        { type: 'list_suggestion', title: `${name} suggested "${text}" for ${listTitle}`, data, actorUid: sid },
        `suggest_${listId}_${sid}`
      );
      return;
    }
    if (after.status === 'added' && before?.status !== 'added') {
      const ownerName = String(owner.displayName || ownerUsername || 'Your friend').trim();
      await logActivity(
        sid,
        { type: 'suggestion_added', title: `${ownerName} added "${text}" to ${listTitle}`, data, actorUid: ownerUid },
        `added_${listId}_${sid}`
      );
    }
  }
);
