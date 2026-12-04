// lib/tourOffer.ts
// Someone who arrives through a shared beacon goes STRAIGHT INTO THAT BEACON'S CHAT (Brian,
// 2026-11-30: being in a chat is peak interaction; nothing gets in front of it). The tour does not
// auto-start for them. Instead, once they have spent a little while in the app outside the chat,
// Home asks whether they want it: now, later (asked again from the next day), or never.
//
//   pending  arrived by beacon link, not asked yet
//   later    said "Later"; `at` = when it may be asked again
//   stopped  said "Stop asking" (or took the tour)
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { getPendingInvite } from "./inviteLink";

export type TourOffer = { state: "none" | "pending" | "later" | "stopped"; at?: number };

/** Set by app/_layout.tsx once the iOS "did this network open an invite link" question is answered. */
export const INVITE_CLAIM_DONE_KEY = "@bekin_invite_claim_done";
const key = (uid: string) => `@bekin_tour_offer:${uid}`;

export async function getTourOffer(uid: string): Promise<TourOffer> {
  try {
    const o = JSON.parse((await AsyncStorage.getItem(key(uid))) || "null");
    if (o && (o.state === "pending" || o.state === "later" || o.state === "stopped")) return o;
  } catch {}
  return { state: "none" };
}

export async function setTourOffer(uid: string, offer: TourOffer): Promise<void> {
  try {
    await AsyncStorage.setItem(key(uid), JSON.stringify(offer));
  } catch {}
}

/** The start of tomorrow, local time: when a "Later" may be asked again. */
export function tomorrowMs(now: Date = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
}

/**
 * Resolves once it is known whether a link is about to drop this person into a beacon: no tapped
 * invite is still waiting to be redeemed and, on iOS, the first-launch claim has been answered.
 * Gives up after `maxMs` so a dead network can't hold Home's own decisions forever.
 */
export async function inviteArrivalSettled(maxMs = 6000): Promise<void> {
  const until = Date.now() + maxMs;
  for (;;) {
    try {
      const pending = await getPendingInvite();
      const claimed = Platform.OS !== "ios" || !!(await AsyncStorage.getItem(INVITE_CLAIM_DONE_KEY));
      if (!pending && claimed) return;
    } catch {
      return;
    }
    if (Date.now() >= until) return;
    await new Promise((r) => setTimeout(r, 500));
  }
}
