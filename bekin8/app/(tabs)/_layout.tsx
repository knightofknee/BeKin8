// app/(tabs)/_layout.tsx
// The five main screens are REAL tabs: each one is built the first time you open it and then
// stays alive, so switching back and forth is instant and nothing reloads (Brian, 2026-12-04).
// They used to be plain pages in the root stack, so every switch rebuilt a screen from scratch:
// Home relit its whole scene, Feed went back to its loading state and refetched.
// The bar itself is still components/BottomBar, drawn by each screen (Home hides it under its
// sheets), so the navigator's own bar is off. A screen that is not showing must not work in the
// background: Home's fire, sound and scene already gate on useIsFocused.
// To go to a tab from anywhere (a screen above the tabs, a notification tap), use lib/nav goTab:
// router.push / replace from above the tabs would build a SECOND copy of all five.
import React, { useEffect } from "react";
import { InteractionManager } from "react-native";
import { Tabs, router } from "expo-router";
import { useTheme } from "../../providers/ThemeProvider";
import { useAuth } from "../../providers/AuthProvider";

export const unstable_settings = { initialRouteName: "home" };

export default function TabsLayout() {
  const { colors } = useTheme();
  const { user, profile } = useAuth();
  const hasSearch = profile?.publicProfile === true;

  // The other tabs are built quietly in the background once the first screen has settled, one at
  // a time, so the FIRST tap on each is as instant as every later one (Brian, 2026-12-04). Not all
  // at launch: building five screens at once would slow the thing you are actually looking at.
  // Search only for people who have the tab.
  useEffect(() => {
    if (!user) return;
    const hrefs = ["/feed", "/friends", "/settings", ...(hasSearch ? ["/search"] : [])];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const task = InteractionManager.runAfterInteractions(() => {
      hrefs.forEach((h, i) => {
        timers.push(setTimeout(() => {
          try { router.prefetch(h as any); } catch { /* it just loads on first tap instead */ }
        }, 1500 + i * 700));
      });
    });
    return () => { task.cancel(); timers.forEach(clearTimeout); };
  }, [user?.uid, hasSearch]);

  return (
    <Tabs
      tabBar={() => null}
      backBehavior="history"
      screenOptions={{ headerShown: false, lazy: true, sceneStyle: { backgroundColor: colors.bg } }}
    >
      <Tabs.Screen name="home" />
      <Tabs.Screen name="feed" />
      <Tabs.Screen name="search" />
      <Tabs.Screen name="friends" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
