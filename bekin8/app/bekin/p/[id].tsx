// app/bekin/p/[id].tsx
// Landing route for a post link (https://www.waldgrave.com/bekin/p/ID, lib/outsideLinks). Opens
// the post through the feed's existing postId deep link. Signed out, the Gate sends them to login.
import { Redirect, useLocalSearchParams } from "expo-router";
import { coercePostId } from "../../../lib/outsideLinks";

export default function PostLinkLanding() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const postId = coercePostId(Array.isArray(id) ? id[0] : id);
  return <Redirect href={postId ? `/feed?postId=${postId}` : "/"} />;
}
