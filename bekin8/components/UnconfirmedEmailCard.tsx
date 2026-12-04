// components/UnconfirmedEmailCard.tsx
// Top of Friends, ONLY for an email sign-up that has not confirmed its address yet (never for
// Apple/Google accounts, never once confirmed): shows the address the account is waiting on and
// lets them fix a typo. Changing it sends a link to the NEW address; the account moves to it (and
// counts as confirmed) when that link is tapped. Firebase wants a fresh sign-in for this, so the
// form asks for the password.
import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { EmailAuthProvider, reauthenticateWithCredential, verifyBeforeUpdateEmail } from "firebase/auth";
import { auth } from "../firebase.config";
import { useAuth } from "../providers/AuthProvider";
import { useTheme } from "../providers/ThemeProvider";
import { needsVerification, resendVerification } from "../lib/emailVerification";
import { press, tap } from "../utils/haptics";

export default function UnconfirmedEmailCard() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (!needsVerification(user)) return null;

  const resend = async () => {
    const u = auth.currentUser;
    if (!u || busy) return;
    tap();
    const res = await resendVerification(u);
    setNote(res.ok ? `Sent to ${u.email}.` : res.waitSeconds ? `Wait ${res.waitSeconds}s, then try again.` : "Couldn't send it. Try again.");
  };

  const change = async () => {
    const u = auth.currentUser;
    const next = email.trim().toLowerCase();
    if (!u || !u.email || busy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(next)) return setNote("That doesn't look like an email address.");
    if (next === u.email.toLowerCase()) return setNote("That's the address you already have.");
    if (!password) return setNote("Enter your password to change it.");
    press();
    setBusy(true);
    setNote(null);
    try {
      await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, password));
      await verifyBeforeUpdateEmail(u, next);
      setNote(`Link sent to ${next}. Tap it and your account moves to that address.`);
      setOpen(false);
      setEmail("");
      setPassword("");
    } catch (e: any) {
      const code = String(e?.code || "");
      setNote(
        code.includes("wrong-password") || code.includes("invalid-credential")
          ? "That password doesn't match."
          : code.includes("email-already-in-use")
          ? "Another account already uses that address."
          : code.includes("too-many-requests")
          ? "Too many tries. Give it a few minutes."
          : "Couldn't change it. Check your connection and try again."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[st.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[st.title, { color: colors.text }]}>Confirm your email</Text>
      <Text style={[st.body, { color: colors.subtle }]}>
        We sent a link to <Text style={{ color: colors.text, fontWeight: "700" }}>{user?.email}</Text>. Tap it to confirm.
      </Text>
      <View style={st.row}>
        <Pressable onPress={resend} hitSlop={8} accessibilityRole="button">
          <Text style={[st.link, { color: colors.primary }]}>Send it again</Text>
        </Pressable>
        <Pressable onPress={() => { tap(); setOpen((v) => !v); setNote(null); }} hitSlop={8} accessibilityRole="button">
          <Text style={[st.link, { color: colors.primary }]}>{open ? "Cancel" : "Wrong address? Change it"}</Text>
        </Pressable>
      </View>
      {open ? (
        <View style={st.form}>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="New email address"
            placeholderTextColor={colors.subtle}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="emailAddress"
            style={[st.input, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }]}
            accessibilityLabel="New email address"
          />
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Your password"
            placeholderTextColor={colors.subtle}
            secureTextEntry
            textContentType="password"
            style={[st.input, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }]}
            accessibilityLabel="Your password"
          />
          <Pressable
            onPress={change}
            disabled={busy}
            style={[st.btn, { backgroundColor: colors.primary }, busy && { opacity: 0.6 }]}
            accessibilityRole="button"
          >
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={st.btnTxt}>Send link to new address</Text>}
          </Pressable>
        </View>
      ) : null}
      {note ? <Text style={[st.note, { color: colors.text }]}>{note}</Text> : null}
    </View>
  );
}

const st = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 14 },
  title: { fontSize: 16, fontWeight: "800" },
  body: { fontSize: 14, marginTop: 4, lineHeight: 20 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 18, marginTop: 10 },
  link: { fontSize: 14, fontWeight: "700" },
  form: { marginTop: 12, gap: 8 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  btn: { borderRadius: 10, paddingVertical: 12, alignItems: "center" },
  btnTxt: { color: "#fff", fontWeight: "800", fontSize: 15 },
  note: { fontSize: 13, marginTop: 10 },
});
