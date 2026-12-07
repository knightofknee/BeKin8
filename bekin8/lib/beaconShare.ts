// lib/beaconShare.ts
// Sharing a lit beacon with people who are NOT on BeKin: a link (the owner's friend link plus the
// beacon's share token) that opens the beacon on the web, where they can say "I'm in" and chat
// with no account, and that auto-friends them if they install.
//
// Two ways out: a group text to "text friends" (people picked from the phone's contacts), or the
// system share sheet. The words that go with the link are a DESCRIPTION of the beacon, in the third
// person, the same line the push notification uses. It never speaks as the sender.
//
// Text friends live on this device only (AsyncStorage). BeKin's servers never see the address
// book or anyone's phone number.
import { Platform, Share, Alert } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getFunctions, httpsCallable } from "firebase/functions";
import { INVITE_WEB_BASE, prefetchMyInviteCode } from "./inviteLink";
import { formatTimeHHmmDisplay } from "./beaconTime";
import { optionLabel, sortOptions, type TimeOption } from "./timePoll";

export type ShareableBeacon = {
  id: string;
  ownerName: string;
  startAt: Date;
  timeHHmm?: string | null;
  message?: string | null;
  /** An OPEN time vote's options. With these the beacon has no day or time yet, and the text says
   *  so and points at the link, where people can vote without the app. */
  pollOptions?: TimeOption[] | null;
};

// ---- link ----

const urlCache = new Map<string, string>();

/** The beacon's share URL, or null when it can't be made (offline, no username yet). */
export async function getBeaconShareUrl(uid: string, beaconId: string): Promise<string | null> {
  const hit = urlCache.get(beaconId);
  if (hit) return hit;
  try {
    const [code, res] = await Promise.all([
      prefetchMyInviteCode(uid),
      httpsCallable(getFunctions(), "ensureBeaconShare")({ beaconId }),
    ]);
    const token = String((res.data as any)?.token ?? "");
    if (!code || !/^[a-z0-9]{16}$/.test(token)) return null;
    const url = `${INVITE_WEB_BASE}/${code}?b=${token}`;
    urlCache.set(beaconId, url);
    return url;
  } catch {
    return null;
  }
}

/** A fresh group-invite link (no beacon): everyone who joins through it is connected to each other. */
export async function getGroupInviteUrl(uid: string): Promise<string | null> {
  try {
    const [code, res] = await Promise.all([
      prefetchMyInviteCode(uid),
      httpsCallable(getFunctions(), "ensureGroupInvite")({}),
    ]);
    const token = String((res.data as any)?.token ?? "");
    if (!code || !/^[a-z0-9]{16}$/.test(token)) return null;
    return `${INVITE_WEB_BASE}/${code}?b=${token}`;
  } catch {
    return null;
  }
}

// ---- description ----

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayIndex = (d: Date) => Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86_400_000);

/** "Tonight at 8 PM", "Tomorrow", "Friday at 7:30 PM": the same wording the push uses. */
export function beaconWhen(b: Pick<ShareableBeacon, "startAt" | "timeHHmm">, now: Date = new Date()): string {
  const diff = Math.round(dayIndex(b.startAt) - dayIndex(now));
  const time = formatTimeHHmmDisplay(b.timeHHmm).replace(":00 ", " ");
  const evening = /^(1[7-9]|2\d):/.test((b.timeHHmm || "").trim());
  const day =
    diff === 0 ? (evening ? "Tonight" : "Today") : diff === -1 ? "Tonight" : diff === 1 ? "Tomorrow" : WEEKDAYS[b.startAt.getDay()];
  return time ? `${day} at ${time}` : day;
}

/** For the person who will NOT download anything: said first, right above the link. */
export const WEB_LINE = "RSVP and chat here, no download needed:";
/** For the person who wants more (Brian's wording, 2026-11-30, pointed at the link 2026-12-01). Comes after the link. The same
 *  link's page has the store buttons, and an install through it opens this beacon's chat. */
export const BEKIN_LINE = "Through the link above, you can also download the BeKin app for a streamlined experience and control of your notifications.";

/** "today", "tonight at 8 PM", "tomorrow", "Friday at 7:30 PM": beaconWhen, mid-sentence. */
function whenInline(b: Pick<ShareableBeacon, "startAt" | "timeHHmm">): string {
  return beaconWhen(b).replace(/^(Today|Tonight|Tomorrow)/, (w) => w.toLowerCase());
}

/**
 * The beacon in one line, third person: who lit it, for when, and what its owner wrote.
 *   "Alex lit a beacon for today at 7 PM: Hang out at my place?"
 * With an open time vote there is no "when" yet (the beacon's own day is only the first option),
 * so it lists the options and says the link takes a vote.
 */
export function beaconHeadline(b: ShareableBeacon): string {
  const who = b.ownerName.trim() || "A friend";
  const note = (b.message || "").trim();
  const options = b.pollOptions?.length ? sortOptions(b.pollOptions) : null;
  if (options) {
    return `${who} lit a beacon${note ? `: ${note}` : "."}\nThe time is open (${options.map(optionLabel).join(", ")}). Mark the times that work at the link.`;
  }
  return `${who} lit a beacon for ${whenInline(b)}${note ? `: ${note}` : "."}`;
}

/** One descriptive line about the beacon (the system share sheet's text). */
export function describeBeacon(b: ShareableBeacon): string {
  return beaconHeadline(b);
}

/**
 * Everything that goes out, by text or through the share sheet. One link serves both readers:
 *   1. what the sender typed, if anything, as it is (it is their own text message);
 *   2. the beacon: who lit it, for when, and what its owner wrote in the app (third person);
 *   3. for someone who won't download: RSVP and chat on the web, then the link;
 *   4. for someone who wants more: the app.
 * Nothing here is written as if the sender said it, except the part they typed.
 */
export function composeBeaconText(b: ShareableBeacon, url: string, note?: string): string {
  const mine = (note || "").trim();
  const parts = [beaconHeadline(b), `${WEB_LINE}\n${url}`, BEKIN_LINE];
  if (mine) parts.unshift(mine);
  return parts.join("\n\n");
}

// ---- text friends (device-local) ----

export type TextFriend = { id: string; name: string; phone: string; on: boolean };
const keyFor = (uid: string) => `@bekin_text_friends:${uid}`;

export async function loadTextFriends(uid: string): Promise<TextFriend[]> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(uid));
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((f) => f && typeof f.phone === "string" && typeof f.name === "string") : [];
  } catch {
    return [];
  }
}

export async function saveTextFriends(uid: string, list: TextFriend[]): Promise<void> {
  try {
    await AsyncStorage.setItem(keyFor(uid), JSON.stringify(list));
  } catch {
    /* device-local convenience only */
  }
}

const digits = (s: string) => s.replace(/[^\d+]/g, "");

export type PickResult = { ok: true; friend: TextFriend } | { ok: false; reason: "cancelled" | "no-phone" | "denied" | "unavailable" };

/** The system contact picker, one person at a time. iOS shows it with no permission prompt (the app
 *  only ever receives the one contact picked); Android needs the contacts permission to read it. */
export async function pickTextFriend(): Promise<PickResult> {
  if (Platform.OS === "web") return { ok: false, reason: "unavailable" };
  try {
    const Contacts = await import("expo-contacts");
    if (Platform.OS === "android") {
      const perm = await Contacts.requestPermissionsAsync();
      if (!perm.granted) return { ok: false, reason: "denied" };
    }
    const c = await Contacts.presentContactPickerAsync();
    if (!c) return { ok: false, reason: "cancelled" };
    const numbers = c.phoneNumbers ?? [];
    const best = numbers.find((n) => /mobile|iphone|cell/i.test(n.label || "")) ?? numbers[0];
    const phone = digits(best?.number || "");
    if (!phone) return { ok: false, reason: "no-phone" };
    const name = (c.firstName || c.name || "").trim() || phone;
    return { ok: true, friend: { id: phone, name, phone, on: true } };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/**
 * Add one person from the system contact picker to the list (the app only ever receives the
 * contacts actually chosen). `onChange` gets the new list (new people arrive switched on).
 * Returns why it stopped when that is worth telling the user.
 */
export async function pickTextFriends(
  current: TextFriend[],
  onChange: (next: TextFriend[]) => void
): Promise<"done" | "no-phone" | "denied" | "unavailable"> {
  // One person per tap. The picker used to reopen after every pick, but it gave no sign the pick
  // had landed and "Cancel" meant "done", which read as a failure.
  const res = await pickTextFriend();
  if (!res.ok) return res.reason === "cancelled" ? "done" : res.reason;
  onChange([...current.filter((f) => f.id !== res.friend.id), res.friend]);
  return "done";
}

// ---- sending ----

/** Opens the Messages composer addressed to `phones` with the text filled in. The person still
 *  presses send themselves. "sent" = the composer reported it went (or opened, on Android);
 *  "unavailable" = this device can't text (an iPad, a simulator): the caller offers the link instead. */
export async function textBeacon(phones: string[], body: string): Promise<"sent" | "cancelled" | "unavailable"> {
  try {
    const SMS = await import("expo-sms");
    if (!(await SMS.isAvailableAsync())) return "unavailable";
    const { result } = await SMS.sendSMSAsync(phones, body);
    return result === "cancelled" ? "cancelled" : "sent";
  } catch {
    return "unavailable";
  }
}

/** The system share sheet with the whole text (composeBeaconText: the link is inside it, between
 *  the web line and the app line, so it is not passed separately). */
export async function shareBeaconLink(text: string): Promise<boolean> {
  try {
    if (Platform.OS === "web") {
      const nav: any = typeof navigator !== "undefined" ? navigator : null;
      if (nav?.share) {
        await nav.share({ text });
        return true;
      }
      const Clipboard = await import("expo-clipboard");
      await Clipboard.setStringAsync(text);
      // No share sheet in this browser: say what happened, or the sheet just closes on a tap.
      Alert.alert("Copied", "Paste it into a text or a chat.");
      return true;
    }
    const res = await Share.share({ message: text });
    return res.action !== Share.dismissedAction;
  } catch {
    return false;
  }
}
