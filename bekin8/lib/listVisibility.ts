// lib/listVisibility.ts
// Who sees ONE list on my profile (Profiles/{uid}/lists/{id}.visibility; Brian, 2026-12-06):
//   'public'   anyone who can see my profile: my friends, and everyone while my profile is public.
//              Also what a list with no choice on it means (lists were always shown with the profile).
//   'friends'  my friends (my profile's audience)
//   'me'       me alone
// Changed from the list's ⋯ on my profile, with the same rows as a post's (VisibilityMenuRows).
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase.config';
import type { PostVisibility } from './postVisibility';

export type ListVisibility = PostVisibility;

/** The choice stored on a list doc. Anything else, including no field, is public. */
export function listVisibilityOf(data: any): ListVisibility {
  const v = data?.visibility;
  return v === 'friends' || v === 'me' ? v : 'public';
}

/** Whether this viewer may see the list. inCircle: they are in the owner's audience (a friend). */
export function canSeeList(v: ListVisibility, who: { isOwner: boolean; inCircle: boolean; ownerPublic: boolean }): boolean {
  if (who.isOwner) return true;
  if (v === 'me') return false;
  if (who.inCircle) return true;
  return v === 'public' && who.ownerPublic;
}

export function setListVisibility(ownerUid: string, listId: string, visibility: ListVisibility): Promise<void> {
  return setDoc(doc(db, 'Profiles', ownerUid, 'lists', listId), { visibility }, { merge: true });
}
