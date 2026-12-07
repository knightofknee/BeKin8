// lib/postSwipes.ts
// Search's swipes: the posts I liked and the posts I hid. Two private lists under my own user doc
// (users/{me}/likedPosts, users/{me}/hiddenPosts), keyed by post id.
//
// A like is also a vote: the server counts likedPosts docs onto the post and "Top posts" ranks on
// it (onPostLikeWritten in functions/src/search.ts). Hiding is only ever about my own Search.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebase.config';

export type SwipeKind = 'like' | 'hide';
/** post id -> when I swiped it (ms), which is the order the Liked and Hidden lists show in. */
export type SwipeList = Map<string, number>;

const listName = (kind: SwipeKind) => (kind === 'like' ? 'likedPosts' : 'hiddenPosts');

export async function loadSwipeList(uid: string, kind: SwipeKind): Promise<SwipeList> {
  const out: SwipeList = new Map();
  const snap = await getDocs(collection(db, 'users', uid, listName(kind)));
  snap.forEach((d) => {
    const at = (d.data() as any)?.at;
    out.set(d.id, typeof at === 'number' ? at : 0);
  });
  return out;
}

/** Put a post on one of my lists (at = when, so an undo can put it back where it was) or take it off. */
export function writeSwipe(uid: string, kind: SwipeKind, postId: string, at: number | null): Promise<void> {
  const ref = doc(db, 'users', uid, listName(kind), postId);
  return at === null ? deleteDoc(ref) : setDoc(ref, { postId, at, createdAt: serverTimestamp() });
}

// The first like and the first hide each ask once, so nobody learns what a swipe does by accident.
const seenKey = (uid: string, kind: SwipeKind) => `@bekin_swipe_seen:${kind}:${uid}`;

export async function swipeExplained(uid: string, kind: SwipeKind): Promise<boolean> {
  try { return (await AsyncStorage.getItem(seenKey(uid, kind))) === '1'; } catch { return true; }
}

export function markSwipeExplained(uid: string, kind: SwipeKind): void {
  AsyncStorage.setItem(seenKey(uid, kind), '1').catch(() => {});
}
