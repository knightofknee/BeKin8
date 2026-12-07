// lib/nav.ts
// Going to one of the five tabs (Home, Feed, Search, Friends, Settings) from anywhere.
// The tabs live in one navigator that stays alive (app/(tabs)). From a screen stacked ABOVE the
// tabs (new post, a profile, notifications), router.push or router.replace to a tab's address
// would build a second copy of the whole tab set on top. So: close whatever is stacked above,
// then switch tab. On a tab already, it is just the switch.
import { router, type Href } from "expo-router";

export function goTab(href: Href) {
  if (router.canDismiss()) router.dismissAll();
  router.navigate(href);
}
