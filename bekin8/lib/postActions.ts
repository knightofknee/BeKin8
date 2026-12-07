// lib/postActions.ts
// The things anyone can do to a post from its ⋯ (components/PostMenu), done the same way on every
// screen: share, report, block the author, delete my own (asks, then leaves an Undo row). Each asks first where it should and says
// how it went; the screen only updates its own list afterwards.
import { Alert } from "react-native";
import { addDoc, collection, deleteDoc, doc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "../firebase.config";
import { sharePostLink } from "./outsideLinks";
import { warning } from "../utils/haptics";
import { quoteOf, schedulePending } from "./pendingUndo";

export type ActionPost = {
  id: string;
  authorUid: string;
  authorName?: string | null;
  title?: string | null;
  content?: string | null;
  url?: string | null;
};

export async function sharePost(p: ActionPost): Promise<void> {
  const res = await sharePostLink(p.id);
  if (res === "copied") Alert.alert("Link copied");
  else if (res === "private") Alert.alert("Can't share this one", "Only you can see this post.");
}

export function reportPost(p: ActionPost): void {
  Alert.alert("Report post?", "Are you sure you want to report this post?", [
    { text: "Cancel", style: "cancel" },
    {
      text: "Report",
      style: "destructive",
      onPress: async () => {
        warning();
        const me = auth.currentUser?.uid;
        if (!me) return;
        try {
          await addDoc(collection(db, "Reports"), {
            targetType: "post",
            targetId: p.id,
            targetOwnerUid: p.authorUid,
            targetOwnerUsername: p.authorName || null,
            reporterUid: me,
            createdAt: serverTimestamp(),
            status: "open",
            snippet: String(p.title || "").slice(0, 100),
            contentSnippet: String(p.content || "").slice(0, 300),
            url: p.url || null,
          });
          Alert.alert("Thanks", "We received your report.");
        } catch (e: any) {
          Alert.alert("Report failed", e?.message ?? "Try again.");
        }
      },
    },
  ]);
}

export function blockAuthor(p: ActionPost, onBlocked?: () => void): void {
  const me = auth.currentUser?.uid;
  if (!me || p.authorUid === me) return;
  const name = p.authorName || "this user";
  Alert.alert("Block user?", `You will no longer see posts from ${name}. Are you sure?`, [
    { text: "Cancel", style: "cancel" },
    {
      text: "Block",
      style: "destructive",
      onPress: async () => {
        warning();
        try {
          await setDoc(doc(db, "users", me, "blocks", p.authorUid), { blockedAt: serverTimestamp() });
          onBlocked?.();
          Alert.alert("Blocked", "You will no longer see this user’s content. Unblock in Advanced Settings.");
        } catch (e: any) {
          Alert.alert("Block failed", e?.message ?? "Try again.");
        }
      },
    },
  ]);
}

/**
 * Delete my post: asks first, then the post turns into an Undo row (components/UndoRow) and is only
 * really deleted when that row goes away, when I leave the screen (lib/pendingUndo). `owner` is
 * that screen's useUndoOwner; onDeleted runs after the real delete.
 */
export function deletePost(p: ActionPost, owner: string, onDeleted?: () => void): void {
  Alert.alert("Delete post?", undefined, [
    { text: "Cancel", style: "cancel" },
    {
      text: "Delete",
      style: "destructive",
      onPress: () => {
        warning();
        schedulePending(`post:${p.id}`, {
          label: `Deleted ${quoteOf(p.title || p.content, "post")}`,
          owner,
          failTitle: "That didn't delete",
          commit: async () => {
            await deleteDoc(doc(db, "Posts", p.id));
            // Everything else that points at it (comments, pin, complaint record, likes, bell
            // entries) is cleaned up by the server: onPostDeleted, functions/src/postCleanup.ts.
            onDeleted?.();
          },
        });
      },
    },
  ]);
}
