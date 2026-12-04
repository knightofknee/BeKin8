// app/bekin/u/[username].tsx
// Landing route for a profile link (https://www.waldgrave.com/bekin/u/USERNAME, lib/outsideLinks).
// Opens the profile screen. Signed out, the Gate sends them to login.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function ProfileLinkLanding() {
  const { username } = useLocalSearchParams<{ username?: string | string[] }>();
  const name = String((Array.isArray(username) ? username[0] : username) ?? "").trim();
  return <Redirect href={name ? `/profile/${encodeURIComponent(name)}` : "/"} />;
}
