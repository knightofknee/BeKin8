// lib/outsideLinks.ts
// Links to BeKin posts and profiles that work OUTSIDE the app. They open a page on waldgrave.com
// (pages/bekin/p/[id].js and pages/bekin/u/[username].js in the-waldgrave) that shows the post or
// profile when it is public and offers the app. With the app installed the same link opens the
// in-app screen (app/bekin/p/[id].tsx, app/bekin/u/[username].tsx).
//
// Only PUBLIC things have a page: a post whose doc carries the server-stamped `public: true`, that
// is not a "my profile only" post (feedHidden) and not a complaint, by an author whose profile is
// public. The server checks all of that again (functions/src/publicPages.ts); these helpers just
// avoid handing out a link that would land on "only visible in the BeKin app".
//
// What gets shared is the LINK and nothing else, like the friend link (lib/shareInvite): the
// page's preview card says what it is, and the sender adds their own words.
import { Platform, Share } from "react-native";
import * as Clipboard from "expo-clipboard";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../firebase.config";

export const POST_WEB_BASE = "https://www.waldgrave.com/bekin/p";
export const PROFILE_WEB_BASE = "https://www.waldgrave.com/bekin/u";

const POST_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function buildPostUrl(postId: string): string {
  return `${POST_WEB_BASE}/${encodeURIComponent(postId)}`;
}

export function buildProfileUrl(username: string): string {
  return `${PROFILE_WEB_BASE}/${encodeURIComponent(username.trim().toLowerCase())}`;
}

// ---- lists ----
// A list on someone's profile. It is the profile link plus which list, so it lands on the profile
// everywhere (the web page ignores the extra part) and the app opens that list on top of it.
// A post that shares a list carries this as its link (app/create-post.tsx).
const LIST_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function buildListUrl(username: string, listId: string): string {
  return `${buildProfileUrl(username)}?list=${encodeURIComponent(listId)}`;
}

/** The profile and list out of a list link, or null when the link is anything else. */
export function parseListLink(url: string | null | undefined): { username: string; listId: string } | null {
  if (!url) return null;
  const m = url.trim().match(/^(?:bekin8:\/\/bekin\/|https:\/\/www\.waldgrave\.com\/bekin\/)u\/([^/?#]{1,120})\/?\?list=([A-Za-z0-9_-]{1,64})$/i);
  if (!m) return null;
  try {
    const username = decodeURIComponent(m[1]).trim();
    return username && LIST_ID_RE.test(m[2]) ? { username, listId: m[2] } : null;
  } catch {
    return null;
  }
}

/** The post id out of a route param or pasted text, or null when it is not shaped like one. */
export function coercePostId(raw: string | null | undefined): string | null {
  const id = (raw || "").trim();
  return POST_ID_RE.test(id) ? id : null;
}

export type OutsideLink = { kind: "post"; id: string } | { kind: "profile"; username: string };

/**
 * A post or profile link, from the https page URL or the bekin8:// scheme. Anchored to the shapes
 * buildPostUrl / buildProfileUrl issue, like parseInviteCode.
 */
export function parseOutsideLink(url: string | null | undefined): OutsideLink | null {
  if (!url) return null;
  const m = url.match(/^(?:bekin8:\/\/bekin\/|https:\/\/www\.waldgrave\.com\/bekin\/)(p|u)\/([^/?#]{1,120})(?:[/?#]|$)/i);
  if (!m) return null;
  let value = m[2];
  try {
    value = decodeURIComponent(value);
  } catch {
    return null;
  }
  if (m[1].toLowerCase() === "p") {
    const id = coercePostId(value);
    return id ? { kind: "post", id } : null;
  }
  const username = value.trim();
  return username ? { kind: "profile", username } : null;
}

/** Whether a Posts doc (raw Firestore data) has a page outside the app. */
export function postHasOutsideLink(data: { public?: unknown; feedHidden?: unknown; complaint?: unknown } | null | undefined): boolean {
  return !!data && data.public === true && data.feedHidden !== true && data.complaint !== true;
}

export type ShareLinkResult = "shared" | "copied" | "cancelled" | "private";

/** The system share sheet with just the link. Browsers without one get the link copied. */
export async function shareOutsideLink(url: string): Promise<ShareLinkResult> {
  try {
    if (Platform.OS === "web") {
      const nav: any = typeof navigator !== "undefined" ? navigator : null;
      if (nav?.share) {
        await nav.share({ url });
        return "shared";
      }
      await Clipboard.setStringAsync(url);
      return "copied";
    }
    // Android ignores `url`, so the link is the message.
    const res = Platform.OS === "ios" ? await Share.share({ url }) : await Share.share({ message: url });
    return res.action === Share.dismissedAction ? "cancelled" : "shared";
  } catch {
    return "cancelled";
  }
}

/** Share a public profile. The caller only offers this for a profile with publicProfile on. */
export function shareProfileLink(username: string): Promise<ShareLinkResult> {
  return shareOutsideLink(buildProfileUrl(username));
}

/**
 * Share a post by id. Any post can be shared (Brian, 2026-12-06: "we should share things"), except
 * an "Only me" one, which comes back "private". The link is the same either way: a public post opens
 * for anyone, on the web too; any other post opens in the app for the people who can already see
 * it, and its web page shows nothing of it (functions/src/publicPages.ts reads only public posts).
 */
export async function sharePostLink(postId: string): Promise<ShareLinkResult> {
  try {
    const snap = await getDoc(doc(db, "Posts", postId));
    if (!snap.exists() || (snap.data() as any)?.visibility === "me") return "private";
  } catch {
    return "private";
  }
  return shareOutsideLink(buildPostUrl(postId));
}

// ---- complaints ----
// A complaint's page outside the app is its page on the Universal Complaint System, where it sits
// under its anonymous name. That link is kept only in the owner's own users/{uid}/complaints and
// never on the Posts doc (see functions/src/ucs.ts), so only the person who wrote a complaint can
// get it. Someone else's complaint has no outside link at all.

/** My own complaint's Universal Complaint System page, by its id there (the complaints doc id). */
export async function getMyComplaintUrl(submissionId: string): Promise<string | null> {
  const uid = auth.currentUser?.uid;
  if (!uid || !submissionId) return null;
  try {
    const url = (await getDoc(doc(db, "users", uid, "complaints", submissionId))).data()?.url;
    return typeof url === "string" && /^https:\/\//.test(url) ? url : null;
  } catch {
    return null;
  }
}

/** Share my own complaint's Universal Complaint System page. "private" = it has none. */
export async function shareMyComplaintLink(submissionId: string): Promise<ShareLinkResult> {
  const url = await getMyComplaintUrl(submissionId);
  return url ? shareOutsideLink(url) : "private";
}
