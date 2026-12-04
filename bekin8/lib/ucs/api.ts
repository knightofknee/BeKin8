// lib/ucs/api.ts
// Complaint mode's two calls (functions/src/ucs.ts), and the shape of what the Universal Complaint
// System's model says about a complaint (a subset of UCS src/lib/types.ts).
import { getFunctions, httpsCallable } from 'firebase/functions';

export type IntakeResult = {
  safety?: { unsafe: boolean; reason: string | null };
  isComplaint: boolean;
  notComplaintReason: string | null;
  pii: { found: string[]; redactedText: string | null; sensitive: string[] };
  points: { matchedPointId: string | null; statement: string }[];
  tone: 'constructive' | 'neutral' | 'rant';
  /** 1-5 peppers. 5 is over the line (name-calling at people) and can't post. */
  spice?: number;
  spiceReason?: string | null;
  alternatives?: string[];
  missing?: string[];
  suggestedRewrite: string | null;
};

export type Analysis = {
  draftId: string;
  result: IntakeResult;
  matched: Record<string, { id: string; text: string; supportCount: number }>;
  termsAccepted: boolean;
};

export type ComplaintVisibility = 'feed' | 'profile' | 'hidden';

export type Submitted = { submissionId: string; url: string | null; authorName: string | null; joined: number; added: number };

export const UCS_TERMS_URL = 'https://www.waldgrave.com/ucs/app/terms';

export async function ucsAnalyze(text: string, notSure: boolean): Promise<Analysis> {
  const res = await httpsCallable(getFunctions(), 'ucsAnalyze', { timeout: 125_000 })({ text, notSure });
  return res.data as Analysis;
}

export async function ucsSubmit(input: {
  draftId: string;
  useRewrite: boolean;
  removePII: boolean;
  keepPoints: number[];
  acceptTerms: boolean;
  visibility: ComplaintVisibility;
}): Promise<Submitted> {
  const res = await httpsCallable(getFunctions(), 'ucsSubmit', { timeout: 125_000 })(input);
  return res.data as Submitted;
}

/** Their public name on the complaint system (the one their next complaint goes up under). */
export async function ucsName(): Promise<string> {
  const res = await httpsCallable(getFunctions(), 'ucsName', { timeout: 65_000 })({});
  return String((res.data as any)?.name ?? '');
}

/** The name they already have there, or null. Unlike {@link ucsName} it never creates one. */
export async function ucsNamePeek(): Promise<string | null> {
  const res = await httpsCallable(getFunctions(), 'ucsName', { timeout: 65_000 })({ peek: true });
  const name = (res.data as any)?.name;
  return typeof name === 'string' && name ? name : null;
}

/** A dozen other names to shuffle through. */
export async function ucsNameOptions(): Promise<string[]> {
  const res = await httpsCallable(getFunctions(), 'ucsName', { timeout: 65_000 })({ options: true });
  const names = (res.data as any)?.names;
  return Array.isArray(names) ? names.filter((n: unknown): n is string => typeof n === 'string') : [];
}

/** Take one of those names. Throws with a message for the person when it can't be taken. */
export async function ucsChooseName(name: string): Promise<string> {
  const res = await httpsCallable(getFunctions(), 'ucsName', { timeout: 65_000 })({ choose: name });
  return String((res.data as any)?.name ?? name);
}

/**
 * Shuffle the complaint name: steps through a batch of options (fetching another batch when it
 * runs out) and takes each one as it is shown. `set` gets the new name at once and the old one
 * back if the pick is refused. `onBusy` flips true while a shuffle is in flight (taps are ignored
 * then), so the button can show a spinner instead of looking dead.
 */
export function makeNameShuffler(
  get: () => string | null,
  set: (n: string | null) => void,
  onError: (msg: string) => void,
  onBusy?: (busy: boolean) => void
) {
  let queue: string[] = [];
  // The next batch, fetched ahead as the current one runs out, so no tap waits on it.
  let refill: Promise<string[]> | null = null;
  let busy = false;
  return async () => {
    if (busy) return;
    busy = true;
    onBusy?.(true);
    const before = get();
    try {
      if (!queue.length && refill) queue = await refill;
      refill = null;
      if (!queue.length) queue = await ucsNameOptions();
      const next = queue.shift();
      if (!next) return;
      set(next);
      await ucsChooseName(next);
      if (!queue.length) refill = ucsNameOptions().catch(() => []);
    } catch (e: any) {
      set(before);
      queue = [];
      refill = null;
      onError(e?.message ?? 'Try again in a moment.');
    } finally {
      busy = false;
      onBusy?.(false);
    }
  };
}

/** Delete one of your complaints: off the Universal Complaint System, and its BeKin post with it. */
export async function ucsDelete(submissionId: string): Promise<{ deleted: boolean; postId: string | null }> {
  const res = await httpsCallable(getFunctions(), 'ucsDelete', { timeout: 125_000 })({ submissionId });
  return res.data as { deleted: boolean; postId: string | null };
}
