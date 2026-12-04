// lib/devFresh.ts
// DEV ONLY switches for looking at first-run screens. None of them changes anything in Firestore
// and none applies to a store build (__DEV__ is false there).

// While true, every reload of a development build treats the tutorial as never seen: it
// auto-starts on Home, and leaving it early shows what a first-time user gets.
export const DEV_TREAT_AS_NEW = __DEV__ && true;

// The setup bar ("Finish setting up BeKin") and its steps. A dev build normally HIDES the bar
// (dev accounts are rarely fully set up, and it is noise). Set this to pretend an item is done or
// not done and the bar shows for that state:
//   null                                   real account state, bar hidden in dev (the default)
//   { notifications: false }               has a friend, has not decided on notifications
//   { friend: false }                      no friend yet
//   { friend: false, notifications: false } nothing done
export const DEV_SETUP: null | { friend?: boolean; notifications?: boolean } = __DEV__ ? { notifications: false } : null;

// A pretended "notifications not decided" ends for this reload once the button is tapped, so
// the step can be watched completing.
let notifDecided = false;
export const devNotifDecided = () => { notifDecided = true; };
/** false while the dev switch pretends notifications are undecided; otherwise undefined (use the real value). */
export const devNotifOverride = (): false | undefined =>
  DEV_SETUP?.notifications === false && !notifDecided ? false : undefined;
