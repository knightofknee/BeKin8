// app/bekin/u/[username].tsx
// Landing route for a profile link (https://www.waldgrave.com/bekin/u/USERNAME, lib/outsideLinks).
// Opens the profile screen. Signed out, the Gate sends them to login.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function ProfileLinkLanding() {
  // `list`: a list link (lib/outsideLinks buildListUrl) opens that list on the profile.
  const { username, list } = useLocalSearchParams<{ username?: string | string[]; list?: string | string[] }>();
  const listId = String((Array.isArray(list) ? list[0] : list) ?? "").trim();
  const tail = /^[A-Za-z0-9_-]{1,64}$/.test(listId) ? `?list=${listId}` : "";
  const name = String((Array.isArray(username) ? username[0] : username) ?? "").trim();
  return <Redirect href={name ? `/profile/${encodeURIComponent(name)}${tail}` : "/"} />;
}
