// lib/postCommentsSwitch.ts
// Whether a post takes comments, and the one "Turn off comments" / "Turn on comments" row on my
// own post's menu.
// Each post has its own switch (Posts.commentsEnabled). Once the author has set it, it decides.
// A post the author never touched follows the account-wide setting in Settings. So one post can
// have comments on while the account setting is off, and the other way round.
import { Alert } from 'react-native';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase.config';

/** Reads the post's own switch off a Posts doc: true, false, or undefined when never set. */
export const postCommentsFlag = (data: any): boolean | undefined =>
  typeof data?.commentsEnabled === 'boolean' ? data.commentsEnabled : undefined;

export function commentsOnFor(postFlag: boolean | undefined, accountOn: boolean | undefined): boolean {
  if (postFlag === true) return true;
  if (postFlag === false) return false;
  return accountOn === true;
}

export const commentsRowLabel = (on: boolean): string => (on ? 'Turn off comments' : 'Turn on comments');

/** Flips comments for one of my posts. Resolves to the post's new switch, or null if it failed. */
export async function switchPostComments(postId: string, on: boolean): Promise<boolean | null> {
  try {
    await updateDoc(doc(db, 'Posts', postId), { commentsEnabled: !on });
    return !on;
  } catch (e: any) {
    Alert.alert('Failed', e?.message ?? 'Try again.');
    return null;
  }
}
