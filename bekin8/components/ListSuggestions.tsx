// components/ListSuggestions.tsx
// Suggestions for a list (lib/listSuggestions.ts holds the model; Brian, 2026-12-06).
//   - Under a post that shares a list with "Take suggestions" on: everyone who sees the post sees
//     the suggestions made there and can +1 them; most votes first. Below the list's "Show all N",
//     above the comments.
//   - Under a list on a profile: private. The owner sees every open one on that list; anyone else
//     sees only their own.
// The owner can Add one (it goes on the end of the list) or Dismiss it. Dismiss asks nothing: the
// row turns into an Undo row in the same place, one per dismissed suggestion, until they leave the
// screen (Brian, 2026-12-06: undo instead of confirms). Each person has one suggestion per list;
// editing it replaces it.
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { auth } from "../firebase.config";
import { useTheme } from "../providers/ThemeProvider";
import { selection, tap } from "../utils/haptics";
import { resolveDisplayName } from "../lib/names";
import {
  SUGGESTION_MAX,
  addToList,
  dismiss,
  sortSuggestions,
  suggest,
  undismiss,
  useSuggestions,
  vote,
  type Suggestion,
} from "../lib/listSuggestions";
import ExpandButton from "./ExpandButton";

const SHOW = 3;
const openLink = (l: string) => Linking.openURL(/^https?:\/\//i.test(l) ? l : `https://${l}`).catch(() => {});

type Props = {
  ownerUid: string;
  listId: string;
  /** Set on a post (public suggestions with votes); null on a profile list (private). */
  postId?: string | null;
};

export default function ListSuggestions({ ownerUid, listId, postId }: Props) {
  const { colors } = useTheme();
  const me = auth.currentUser?.uid ?? null;
  const isOwner = !!me && me === ownerUid;
  const onPost = !!postId;
  // The owner's profile list is their inbox (every open one); everywhere else it is the post's
  // public ones plus my own.
  const { items, loaded } = useSuggestions(ownerUid, listId, { postId: postId ?? null, owner: isOwner && !onPost });
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // Dismissed while on this screen: they stay where they were, as Undo rows.
  const [undoable, setUndoable] = useState<Suggestion[]>([]);

  if (!me) return null;
  const mine = items.find((s) => s.id === me) ?? null;
  // Once mine was added it is done: the button offers a new one (it replaces the old record; the
  // item itself stays on the list).
  const editable = mine && mine.status !== "added" ? mine : null;
  // On a profile the owner only needs what is still waiting on them.
  const live = !onPost && isOwner ? items.filter((s) => s.status === "open") : items;
  const liveIds = new Set(live.map((s) => s.id));
  const undoRows = undoable.filter((s) => !liveIds.has(s.id));
  const undoIds = new Set(undoRows.map((s) => s.id));
  const shownAll = undoRows.length ? sortSuggestions([...live, ...undoRows]) : live;
  if (!loaded) return null;
  // Nothing to show and nothing to do (the owner's own list with no suggestions yet).
  if (shownAll.length === 0 && isOwner) return null;

  const shown = open ? shownAll : shownAll.slice(0, SHOW);

  const run = async (id: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(id);
    try { await fn(); } catch (e: any) {
      Alert.alert("That didn't save", e?.message === "This list was deleted." ? e.message : "Check your connection and try again.");
    } finally { setBusy(null); }
  };

  const row = (s: Suggestion, i: number) => {
    if (undoIds.has(s.id)) {
      return (
        <View key={s.id} style={[st.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
          <Text style={[st.gone, { color: colors.subtle }]} numberOfLines={1}>
            Dismissed &ldquo;{s.text}&rdquo;
          </Text>
          <Pressable
            onPress={() => {
              selection();
              run(s.id, async () => {
                await undismiss(listId, s);
                setUndoable((u) => u.filter((x) => x.id !== s.id));
              });
            }}
            disabled={!!busy}
            style={({ pressed }) => [st.undoBtn, { borderColor: colors.primary }, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel={`Undo dismissing ${s.text}`}
          >
            {busy === s.id ? <ActivityIndicator size="small" color={colors.primary} /> : <Text style={[st.undoTxt, { color: colors.primary }]}>Undo</Text>}
          </Pressable>
        </View>
      );
    }
    const voted = s.votes.includes(me);
    const isMine = s.id === me;
    return (
      <View key={s.id} style={[st.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
        <View style={{ flex: 1 }}>
          <Text style={[st.text, { color: colors.text }]}>{s.text}</Text>
          {s.link ? (
            <Pressable
              onPress={() => { tap(); openLink(s.link!); }}
              hitSlop={{ top: 4, bottom: 4, left: 0, right: 16 }}
              style={({ pressed }) => [st.linkTap, pressed && { opacity: 0.6 }]}
              accessibilityRole="link"
              accessibilityLabel={`Open ${s.link}`}
            >
              <Text style={[st.link, { color: colors.linkText }]} numberOfLines={1}>{s.link.replace(/^https?:\/\//i, "")}</Text>
            </Pressable>
          ) : null}
          <Text style={[st.by, { color: colors.subtle }]} numberOfLines={1}>
            {isMine ? "Your suggestion" : s.name || "Someone"}
            {s.status === "added" ? "  ·  Added" : ""}
          </Text>
        </View>

        {/* The owner (on the post AND on their profile) and the suggester see the count, as plain
            info to the LEFT of any buttons (Brian, 2026-12-06: on the right it looked odd). */}
        {(isOwner || isMine) && s.votes.length ? (
          <View style={st.voteStatic} accessibilityLabel={`${s.votes.length} ${s.votes.length === 1 ? "vote" : "votes"}`}>
            <Ionicons name="arrow-up" size={15} color={colors.subtle} />
            <Text style={[st.voteNum, { color: colors.subtle }]}>{s.votes.length}</Text>
          </View>
        ) : null}

        {isOwner && s.status === "open" ? (
          <View style={st.ownerBtns}>
            <Pressable
              onPress={() => {
                selection();
                run(s.id, async () => {
                  await dismiss(listId, s);
                  setUndoable((u) => [...u.filter((x) => x.id !== s.id), s]);
                });
              }}
              disabled={!!busy}
              hitSlop={6}
              style={({ pressed }) => [st.iconBtn, { borderColor: colors.border }, pressed && { opacity: 0.6 }]}
              accessibilityRole="button"
              accessibilityLabel={`Dismiss ${s.text}`}
            >
              <Ionicons name="close" size={20} color={colors.subtle} />
            </Pressable>
            <Pressable
              onPress={() => { selection(); run(s.id, () => addToList(listId, s)); }}
              disabled={!!busy}
              style={({ pressed }) => [st.addBtn, { backgroundColor: colors.primary }, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
              accessibilityLabel={`Add ${s.text} to the list`}
            >
              {busy === s.id ? <ActivityIndicator size="small" color="#fff" /> : <Text style={st.addTxt}>Add</Text>}
            </Pressable>
          </View>
        ) : null}

        {onPost && !isOwner && !isMine ? (
          // Everyone else +1s, on a post only.
          <Pressable
            onPress={() => { selection(); vote(ownerUid, listId, s.id, !voted).catch(() => Alert.alert("That didn't save", "Check your connection and try again.")); }}
            style={({ pressed }) => [
              st.voteBtn,
              { borderColor: voted ? colors.primary : colors.border, backgroundColor: voted ? colors.primary : "transparent" },
              pressed && { opacity: 0.7 },
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: voted }}
            accessibilityLabel={`${voted ? "Take back your vote for" : "Vote for"} ${s.text}. ${s.votes.length} votes`}
          >
            <Ionicons name="arrow-up" size={15} color={voted ? "#fff" : colors.text} />
            <Text style={[st.voteNum, { color: voted ? "#fff" : colors.text }]}>{s.votes.length}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <View style={st.wrap}>
      {shownAll.length ? (
        <>
          <Text style={[st.head, { color: colors.subtle }]}>Suggestions</Text>
          <View style={[st.box, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
            {shown.map(row)}
            {shownAll.length > SHOW ? (
              <ExpandButton
                label={open ? "Show less" : `Show all ${shownAll.length}`}
                onPress={() => setOpen(!open)}
                style={[st.more, { borderTopColor: colors.border }]}
              />
            ) : null}
          </View>
        </>
      ) : null}

      {!isOwner ? (
        <Pressable
          onPress={() => { tap(); setEditing(true); }}
          style={({ pressed }) => [st.suggestBtn, { borderColor: colors.primary }, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
        >
          <Ionicons name={editable ? "create-outline" : "add"} size={18} color={colors.primary} />
          <Text style={[st.suggestTxt, { color: colors.primary }]}>{editable ? "Edit your suggestion" : "Suggest"}</Text>
        </Pressable>
      ) : null}

      <SuggestSheet
        visible={editing}
        mine={editable}
        onClose={() => setEditing(false)}
        onSend={async (text, link) => {
          const name = await resolveDisplayName(me);
          await suggest(ownerUid, listId, { text, link, name }, { postId: postId ?? null });
        }}
        isPublic={onPost}
      />
    </View>
  );
}

function SuggestSheet({
  visible,
  mine,
  onClose,
  onSend,
  isPublic,
}: {
  visible: boolean;
  mine: Suggestion | null;
  onClose: () => void;
  onSend: (text: string, link: string) => Promise<void>;
  isPublic: boolean;
}) {
  const { colors } = useTheme();
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [sending, setSending] = useState(false);

  // Filled once each time it opens (not on every snapshot of the list, which would wipe typing).
  const mineText = mine?.text ?? "";
  const mineLink = mine?.link ?? "";
  useEffect(() => {
    if (!visible) return;
    setText(mineText);
    setLink(mineLink);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      await onSend(text, link);
      onClose();
    } catch {
      Alert.alert("That didn't send", "Check your connection and try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={st.sheetWrap}>
        <Pressable style={st.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={[st.sheet, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[st.sheetTitle, { color: colors.text }]}>{mine ? "Your suggestion" : "Suggest something"}</Text>
          <Text style={[st.sheetNote, { color: colors.subtle }]}>
            {isPublic
              ? "Everyone who sees this post can see it and vote on it."
              : "Only the list's owner will see it."}
            {mine ? " Changing it starts its votes over." : ""}
          </Text>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Your suggestion"
            placeholderTextColor={colors.subtle}
            maxLength={SUGGESTION_MAX}
            autoFocus
            style={[st.input, { color: colors.text, backgroundColor: colors.inputBg, borderColor: colors.border }]}
          />
          <TextInput
            value={link}
            onChangeText={setLink}
            placeholder="Link (optional)"
            placeholderTextColor={colors.subtle}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            maxLength={300}
            style={[st.input, { color: colors.text, backgroundColor: colors.inputBg, borderColor: colors.border }]}
          />
          <View style={st.sheetBtns}>
            <Pressable onPress={onClose} style={[st.sheetBtn, { borderColor: colors.border, borderWidth: 1 }]} accessibilityRole="button">
              <Text style={[st.sheetBtnTxt, { color: colors.text }]}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={send}
              disabled={!text.trim() || sending}
              style={[st.sheetBtn, { backgroundColor: colors.primary, opacity: !text.trim() ? 0.5 : 1 }]}
              accessibilityRole="button"
            >
              {sending ? <ActivityIndicator color="#fff" /> : <Text style={[st.sheetBtnTxt, { color: "#fff" }]}>{mine ? "Save" : "Suggest"}</Text>}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  wrap: { marginBottom: 8 },
  head: { fontSize: 13, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 6, marginTop: 2 },
  box: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, minHeight: 52 },
  text: { fontSize: 15, lineHeight: 21, fontWeight: "500" },
  linkTap: { alignSelf: "flex-start", minHeight: 32, justifyContent: "center" },
  link: { fontSize: 14, lineHeight: 18, textDecorationLine: "underline" },
  by: { fontSize: 13, marginTop: 2 },
  ownerBtns: { flexDirection: "row", alignItems: "center", gap: 8 },
  iconBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  addBtn: { minWidth: 56, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  addTxt: { color: "#fff", fontSize: 15, fontWeight: "800" },
  voteBtn: { flexDirection: "row", alignItems: "center", gap: 3, minWidth: 52, height: 36, borderRadius: 18, borderWidth: 1, justifyContent: "center", paddingHorizontal: 10 },
  voteStatic: { flexDirection: "row", alignItems: "center", gap: 3 },
  voteNum: { fontSize: 14, fontWeight: "800", fontVariant: ["tabular-nums"] },
  gone: { flex: 1, fontSize: 15, fontStyle: "italic" },
  undoBtn: { minWidth: 64, height: 36, borderRadius: 18, borderWidth: 1.5, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  undoTxt: { fontSize: 15, fontWeight: "800" },
  more: { borderTopWidth: StyleSheet.hairlineWidth },
  suggestBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44, borderRadius: 12, borderWidth: 1.5, marginTop: 8 },
  suggestTxt: { fontSize: 15, fontWeight: "800" },
  sheetWrap: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { borderTopLeftRadius: 18, borderTopRightRadius: 18, borderWidth: 1, padding: 18, paddingBottom: 34, gap: 10 },
  sheetTitle: { fontSize: 19, fontWeight: "800" },
  sheetNote: { fontSize: 14, lineHeight: 19 },
  input: { height: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 16 },
  sheetBtns: { flexDirection: "row", gap: 10, marginTop: 4 },
  sheetBtn: { flex: 1, height: 46, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  sheetBtnTxt: { fontSize: 16, fontWeight: "800" },
});
