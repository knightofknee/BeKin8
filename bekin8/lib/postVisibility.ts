// lib/postVisibility.ts
// Who sees ONE post: public, friends only, or only me (Posts.visibility, 2026-12-03).
//
// The author writes only `visibility`. The server answers by stamping its own `public` flag and
// the audience lists (functions/src/audience.ts), and those are what the feed, Search, a
// stranger's view of the profile and the web pages all read.
//   'public'   everyone, but only while the author's profile is public
//   'friends'  friends. Also what a post with no choice on it means: nothing is public unless it
//              was marked public.
//   'me'       the author alone
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase.config';

export type PostVisibility = 'public' | 'friends' | 'me';

/** The choice stored on a post doc. Anything else, including no field, is friends only. */
export function visibilityOf(data: any): PostVisibility {
  const v = data?.visibility;
  return v === 'public' || v === 'me' ? v : 'friends';
}

const OPTIONS: { key: PostVisibility; label: string; icon: 'globe-outline' | 'people-outline' | 'lock-closed-outline' }[] = [
  { key: 'me', label: 'Only me', icon: 'lock-closed-outline' },
  { key: 'friends', label: 'Friends only', icon: 'people-outline' },
  { key: 'public', label: 'Public', icon: 'globe-outline' },
];

/** The levels this author can pick. Public is only real for someone whose profile is public. */
export function visibilityOptions(isPublicAuthor: boolean) {
  return isPublicAuthor ? OPTIONS : OPTIONS.filter((o) => o.key !== 'public');
}

export function visibilityLabel(v: PostVisibility): string {
  return OPTIONS.find((o) => o.key === v)!.label;
}

/** What a post actually is for this author: Public falls back to friends without a public profile. */
export function effectiveVisibility(v: PostVisibility, isPublicAuthor: boolean): PostVisibility {
  return v === 'public' && !isPublicAuthor ? 'friends' : v;
}

// The composer starts on the choice the author last picked (saved when they tap it, not only when
// they post), per account on this phone. Someone who has never picked starts on Friends only.
const prefKey = (uid: string) => `@bekin_post_visibility:${uid}`;

export async function loadVisibilityPref(uid: string): Promise<PostVisibility> {
  try { return visibilityOf({ visibility: await AsyncStorage.getItem(prefKey(uid)) }); } catch { return 'friends'; }
}

export function saveVisibilityPref(uid: string, v: PostVisibility): void {
  AsyncStorage.setItem(prefKey(uid), v).catch(() => {});
}

/** Change one of my own posts. The server restamps who can read it a moment later. */
export function setPostVisibility(postId: string, visibility: PostVisibility): Promise<void> {
  return updateDoc(doc(db, 'Posts', postId), { visibility });
}
