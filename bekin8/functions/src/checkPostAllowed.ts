// functions/src/checkPostAllowed.ts
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';

const app = getApps().length ? getApp() : initializeApp();
const db = getFirestore(app);

// ── Day helpers ───────────────────────────────────────────────────────────────
// THE LIMIT IS COUNTED IN CALENDAR DAYS, NOT HOURS (Brian, 2026-12-05): post Wednesday at 8pm,
// Thursday is the day off, and Friday's post is there from midnight. "We judge behavior in a day."
// The day is the poster's own: the app sends its clock's offset from UTC (tzOffsetMin, what
// Date.getTimezoneOffset() returns). Builds that send nothing get US Central, as before. A forged
// offset only slides someone's own midnight by a few hours, which buys nothing worth guarding.
const CENTRAL_OFFSET_MS = 6 * 60 * 60 * 1000;

export function offsetMsFrom(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return CENTRAL_OFFSET_MS;
  // Real zones run from UTC+14 (-840) to UTC-12 (720).
  return Math.max(-840, Math.min(720, Math.round(raw))) * 60 * 1000;
}

/**
 * Returns the UTC epoch ms for the start of a calendar day in the poster's time.
 * offsetDays = 0 → today, -1 → yesterday, -2 → day before yesterday, +1 → tomorrow, etc.
 */
export function startOfLocalDay(offsetMs: number, offsetDays = 0): number {
  const d = new Date(Date.now() - offsetMs);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.getTime() + offsetMs; // convert back to UTC epoch ms
}

/** Returns the day-of-week name (e.g. "Thursday") for a UTC epoch ms timestamp. */
function dayOfWeekName(utcMs: number, offsetMs: number): string {
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return days[new Date(utcMs - offsetMs).getUTCDay()];
}

// ── Types ─────────────────────────────────────────────────────────────────────
type CheckPostAllowedRequest = {
  /** Spend a bonus post IF this post needs one. On a day with a free post it spends nothing. */
  useBonus: boolean;
  tzOffsetMin?: number;
};

type CheckPostAllowedResponse =
  // usedBonus / bonusLeft: set when this check spent a bonus post.
  | { allowed: true; usedBonus?: boolean; bonusLeft?: number }
  | { allowed: false; reason: 'rate_limited' | 'daily_cap' | 'no_bonus'; availableDay?: string };

// ── Callable ──────────────────────────────────────────────────────────────────
export const checkPostAllowed = onCall<CheckPostAllowedRequest, Promise<CheckPostAllowedResponse>>(
  { enforceAppCheck: true },
  async (req) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

    const useBonus = !!req.data?.useBonus;

    // Compute day boundaries in Central time (UTC epoch ms)
    const tz = offsetMsFrom(req.data?.tzOffsetMin);
    const startToday     = startOfLocalDay(tz, 0);
    const startYesterday = startOfLocalDay(tz, -1);

    // Count on `timestampServer`, NOT the sibling numeric `timestamp`. That one is a client-written
    // Date.now(), so it was both forgeable (backdate a post out of both windows and the rate limit
    // never applied) and, per create-post.tsx's own comment, unreliable on skewed device clocks.
    // The Posts create rule now pins timestampServer to request.time, so this is server truth.
    const todaySnap = await db
      .collection('Posts')
      .where('author', '==', uid)
      .where('timestampServer', '>=', Timestamp.fromMillis(startToday))
      .get();
    // A complaint kept out of friends' feeds (create-post complaint mode, `feedHidden`) is not a
    // post in the rationed sense: nobody's feed carries it, so it spends nothing.
    const rationed = (snap: FirebaseFirestore.QuerySnapshot) => snap.docs.filter((d) => d.get('feedHidden') !== true).length;
    const todayCount = rationed(todaySnap);

    // Count posts yesterday
    const yesterdaySnap = await db
      .collection('Posts')
      .where('author', '==', uid)
      .where('timestampServer', '>=', Timestamp.fromMillis(startYesterday))
      .where('timestampServer', '<', Timestamp.fromMillis(startToday))
      .get();
    const yesterdayCount = rationed(yesterdaySnap);

    // ── 5/day hard cap ────────────────────────────────────────────────────────
    if (todayCount >= 5) {
      logger.info('checkPostAllowed: daily cap hit', { uid, todayCount });
      return { allowed: false, reason: 'daily_cap' };
    }

    // ── Rate limit check ──────────────────────────────────────────────────────
    const isRateLimited = todayCount > 0 || yesterdayCount > 0;

    if (isRateLimited) {
      // Next day with a free post: posted today → the day after tomorrow; only yesterday → tomorrow.
      const availableDay = todayCount > 0
        ? dayOfWeekName(startOfLocalDay(tz, 2), tz)
        : 'Tomorrow';
      if (!useBonus) {

        logger.info('checkPostAllowed: rate limited', { uid, todayCount, yesterdayCount, availableDay });
        return { allowed: false, reason: 'rate_limited', availableDay };
      }

      // useBonus === true, attempt atomic bonus deduction
      const userRef = db.collection('users').doc(uid);
      let bonusLeft = 0;

      try {
        await db.runTransaction(async (tx) => {
          const userSnap = await tx.get(userRef);
          const current: number = userSnap.exists
            ? ((userSnap.data() as any)?.bonusPosts ?? 3)
            : 3;

          if (current <= 0) {
            throw new HttpsError('resource-exhausted', 'no_bonus');
          }

          // Also enforce the 5/day cap for bonus posts
          if (todayCount >= 5) {
            throw new HttpsError('resource-exhausted', 'daily_cap');
          }

          bonusLeft = current - 1;
          tx.set(userRef, { bonusPosts: current - 1 }, { merge: true });
        });
      } catch (e: any) {
        if (e instanceof HttpsError) {
          const reason = e.message === 'no_bonus' ? 'no_bonus' : 'daily_cap';
          logger.info('checkPostAllowed: bonus blocked', { uid, reason });
          return { allowed: false, reason, availableDay };
        }
        logger.error('checkPostAllowed: transaction error', { uid, e });
        throw new HttpsError('internal', 'Could not process bonus post.');
      }

      logger.info('checkPostAllowed: bonus used', { uid });
      return { allowed: true, usedBonus: true, bonusLeft };
    }

    // ── Not rate-limited, free post ──────────────────────────────────────────
    logger.info('checkPostAllowed: allowed (free)', { uid, todayCount, yesterdayCount });
    return { allowed: true };
  }
);
