// lib/inviteLink.ts
// Client helpers for the referral invite flow: build/parse the smart link, stash an incoming
// code across the signup boundary, and redeem it server-side once authenticated.
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getFunctions, httpsCallable } from "firebase/functions";

// The smart https link. Lives on waldgrave.com so a single link works whether or not the app
// is installed (Universal/App Links open the app; otherwise the page redirects to the store).
export const INVITE_WEB_BASE = "https://www.waldgrave.com/bekin/invite";

const PENDING_KEY = "@bekin_pending_invite";
const CODE_RE = /^[A-Z0-9]{6}$/;

export function buildInviteUrl(code: string): string {
  return `${INVITE_WEB_BASE}/${code}`;
}

/**
 * Extract a 6-char invite code from a deep link or web URL.
 * Matches both `bekin8://invite/<code>` and `https://waldgrave.com/bekin/invite/<code>`.
 */
export function parseInviteCode(url: string | null | undefined): string | null {
  if (!url) return null;
  // Anchor to the shapes we actually issue so a hostile page can't fire
  // bekin8://anything/invite/XXXXXX and silently friend the user via the custom scheme.
  const m =
    url.match(/^(?:bekin8:\/\/invite\/|https:\/\/www\.waldgrave\.com\/bekin\/invite\/)([A-Za-z0-9]{6})(?:[/?#]|$)/i) ||
    // The web app, opened from the invite page ("use BeKin in your browser"): /bekin/app?invite=CODE
    url.match(/^https:\/\/www\.waldgrave\.com\/bekin\/app\/?[^#]*[?&]invite=([A-Za-z0-9]{6})(?:[&#]|$)/i);
  if (!m) return null;
  const code = m[1].toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

/** The shared-beacon token riding on an invite link (?b=...), if any. Only read from URLs that
 *  parseInviteCode accepts, so it can't arrive on its own. */
export function parseBeaconToken(url: string | null | undefined): string | null {
  if (!url || !parseInviteCode(url)) return null;
  const m = url.match(/[?&]b=([a-z0-9]{16})(?:[&#]|$)/);
  return m ? m[1] : null;
}

/** The web guest id riding on an invite link (&g=...): the person said "I'm in" on the invite
 *  page before opening the app, and the server moves that RSVP onto their account at redeem. */
export function parseGuestId(url: string | null | undefined): string | null {
  if (!url || !parseInviteCode(url)) return null;
  const m = url.match(/[?&]g=([a-z0-9]{12,32})(?:[&#]|$)/);
  return m ? m[1] : null;
}

/**
 * Coerce arbitrary text (e.g. clipboard contents) into an invite code.
 * Accepts a bare 6-char code or a full invite URL. Returns null if neither matches.
 */
export function coerceInviteCode(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = text.trim();
  if (CODE_RE.test(t.toUpperCase())) return t.toUpperCase();
  return parseInviteCode(t);
}

/** Persist a pending invite code so it survives the signup round-trip. */
export async function stashPendingInvite(code: string): Promise<void> {
  const c = (code || "").trim().toUpperCase();
  if (!CODE_RE.test(c)) return;
  try {
    await AsyncStorage.setItem(PENDING_KEY, c);
  } catch {
    /* ignore */
  }
}

export async function getPendingInvite(): Promise<string | null> {
  try {
    const v = await AsyncStorage.getItem(PENDING_KEY);
    return v && CODE_RE.test(v) ? v : null;
  } catch {
    return null;
  }
}

export async function clearPendingInvite(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([PENDING_KEY, PENDING_BEACON_KEY, PENDING_VIA_KEY, PENDING_GUEST_KEY]);
  } catch {
    /* ignore */
  }
}

// A pending invite can carry the shared beacon it came from, and how it arrived ('link' = tapped,
// 'install' = carried through the store, 'web' = the browser app). Both ride along to redeem.
const PENDING_BEACON_KEY = "@bekin_pending_invite_beacon";
const PENDING_VIA_KEY = "@bekin_pending_invite_via";
const PENDING_GUEST_KEY = "@bekin_pending_invite_guest";
const GUEST_RE = /^[a-z0-9]{12,32}$/;
export type InviteVia = "link" | "install" | "web";

export async function stashPendingInviteExtras(beaconToken: string | null, via: InviteVia, guestId?: string | null): Promise<void> {
  try {
    if (beaconToken && /^[a-z0-9]{16}$/.test(beaconToken)) await AsyncStorage.setItem(PENDING_BEACON_KEY, beaconToken);
    else await AsyncStorage.removeItem(PENDING_BEACON_KEY);
    if (guestId && GUEST_RE.test(guestId)) await AsyncStorage.setItem(PENDING_GUEST_KEY, guestId);
    else await AsyncStorage.removeItem(PENDING_GUEST_KEY);
    await AsyncStorage.setItem(PENDING_VIA_KEY, via);
  } catch {
    /* ignore */
  }
}

export async function getPendingInviteExtras(): Promise<{ beaconToken?: string; via: InviteVia; guestId?: string }> {
  try {
    const [[, b], [, v], [, g]] = await AsyncStorage.multiGet([PENDING_BEACON_KEY, PENDING_VIA_KEY, PENDING_GUEST_KEY]);
    return {
      beaconToken: b && /^[a-z0-9]{16}$/.test(b) ? b : undefined,
      guestId: g && GUEST_RE.test(g) ? g : undefined,
      via: v === "install" || v === "web" ? v : "link",
    };
  } catch {
    return { via: "link" };
  }
}

export type RedeemResult = {
  ok: boolean;
  // RATE_LIMITED is deliberately NOT handled as terminal in _layout.tsx: it means the caller
  // burned the hourly redeem-failure budget, so the pending code should stay stashed and retry
  // later rather than being discarded like a BAD_CODE.
  error?: "BAD_CODE" | "NOT_FOUND" | "SELF" | "RATE_LIMITED" | string;
  already?: boolean;
  inviterUid?: string;
  inviterUsername?: string;
  /** The live shared beacon this link came from, when it carried one. */
  beaconId?: string | null;
};

/** Call the server to redeem a code into an accepted friendship. */
export async function redeemInviteCode(
  code: string,
  extras?: { beaconToken?: string; via?: InviteVia; guestId?: string }
): Promise<RedeemResult> {
  const fn = httpsCallable(getFunctions(), "redeemInvite");
  const res = await fn({ code, beaconToken: extras?.beaconToken, via: extras?.via, guestId: extras?.guestId });
  return ((res.data as RedeemResult) ?? { ok: false });
}

// ---- My own permanent code (the payload of my friend link) ----
// Cached per uid so the Share button is live the moment Friends renders, instead of waiting on a
// cold ensureInviteCode call. The code never changes, so the cache never goes stale.
const MY_CODE_KEY_PREFIX = "@bekin_my_invite_code:";

export async function getCachedMyInviteCode(uid: string): Promise<string | null> {
  try {
    const v = await AsyncStorage.getItem(MY_CODE_KEY_PREFIX + uid);
    return v && CODE_RE.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** Return my code, minting + caching it if needed. Safe to fire-and-forget at app start; fails
 *  quietly when no username exists yet (the server refuses to mint until then). */
export async function prefetchMyInviteCode(uid: string): Promise<string | null> {
  const cached = await getCachedMyInviteCode(uid);
  if (cached) return cached;
  try {
    const res = await httpsCallable(getFunctions(), "ensureInviteCode")({});
    const code = String((res.data as any)?.code ?? "").toUpperCase();
    if (CODE_RE.test(code)) {
      AsyncStorage.setItem(MY_CODE_KEY_PREFIX + uid, code).catch(() => {});
      return code;
    }
  } catch {
    // no username yet, or offline; callers retry on demand
  }
  return null;
}

// ---- Deferred attribution: carry an invite THROUGH an app-store install ----

// Android: the Play Store officially passes the store link's `referrer` param to the app on first
// launch. The waldgrave landing page sets referrer=bekin_invite%3D<CODE>; read it once, stash the
// code, and the normal redeem flow connects the pair at signup. Returns true if a code was found.
const REFERRER_CHECKED_KEY = "@bekin_install_referrer_checked";
export async function captureInstallReferrerInvite(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    if (await AsyncStorage.getItem(REFERRER_CHECKED_KEY)) return false;
    const Application = await import("expo-application");
    const ref = (await Application.getInstallReferrerAsync()) || "";
    // Burn the one-shot only after a successful read, so a dev client without the native module
    // (pre-rebuild) doesn't permanently skip the check.
    AsyncStorage.setItem(REFERRER_CHECKED_KEY, "1").catch(() => {});
    // Keep the raw referrer for signup attribution: an ad install carries utm_* / gclid here.
    if (ref) AsyncStorage.setItem("@bekin_install_referrer", ref.slice(0, 500)).catch(() => {});
    const m = /(?:^|[&?])bekin_invite=([A-Za-z0-9]{6})(?:&|$)/.exec(ref);
    if (!m) return false;
    const b = /(?:^|[&?])bekin_b=([a-z0-9]{16})(?:&|$)/.exec(ref);
    const g = /(?:^|[&?])bekin_g=([a-z0-9]{12,32})(?:&|$)/.exec(ref);
    await stashPendingInvite(m[1].toUpperCase());
    await stashPendingInviteExtras(b ? b[1] : null, "install", g ? g[1] : null);
    return true;
  } catch {
    return false; // module missing or referrer unavailable; retry next launch is fine
  }
}

// iOS: Apple passes nothing through an App Store install, so the landing page records the visit
// (code + hashed IP) server-side and the app claims it here on first launch. CLAIM-ALL: every
// live visit on this network comes back, so a room of sharers all connect with the newcomer.
export type DeferredInvite = { code: string; inviterUsername?: string; beaconToken?: string; guestId?: string };
export async function claimDeferredInvites(): Promise<DeferredInvite[]> {
  const fn = httpsCallable(getFunctions(), "claimInviteVisit");
  const res = await fn({});
  const raw = (res.data as any)?.invites;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((i: any) => typeof i?.code === "string" && CODE_RE.test(i.code))
    .map((i: any) => ({
      code: String(i.code),
      inviterUsername: typeof i.inviterUsername === "string" && i.inviterUsername ? i.inviterUsername : undefined,
      beaconToken: typeof i.beaconToken === "string" && /^[a-z0-9]{16}$/.test(i.beaconToken) ? i.beaconToken : undefined,
      guestId: typeof i.guestId === "string" && GUEST_RE.test(i.guestId) ? i.guestId : undefined,
    }));
}
