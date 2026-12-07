// app/index.tsx
import React, { useEffect, useState, useRef } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Dimensions,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableWithoutFeedback,
  View,
} from "react-native";
import { Link, Stack, useRouter } from "expo-router";
import { createUserWithEmailAndPassword, signInWithEmailAndPassword } from "firebase/auth";
import { doc, setDoc, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase.config";
import { sendInitialVerification } from "../lib/emailVerification";
import { signupMeta } from "../lib/signupMeta";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { initNotifications, syncPushTokenIfGranted } from "../lib/push";
import { statusCodes } from "@react-native-google-signin/google-signin";
import { Ionicons } from "@expo/vector-icons";
import { signInWithGoogle } from "../lib/googleAuth";
import { signInWithApple } from "../lib/appleAuth";
import GoogleLogo from "../components/GoogleLogo";
import PasswordInput, { type PasswordInputHandle } from "../components/PasswordInput";
import { useTheme } from "../providers/ThemeProvider";
import { track } from "../lib/analytics";

const TOP_OFFSET = 64; // consistent "reach-friendly" offset
const BOTTOM_GAP = 28; // desired minimal space between keyboard and card

// One-account-per-email collisions: Google sign-in against an existing same-email
// account is auto-resolved by Firebase to the SAME account (project-level
// one-account-per-email default), so success paths need no change. These catches
// cover the combinations Firebase refuses to auto-link (e.g. Apple vs password).
const CROSS_PROVIDER_COLLISION_MSG =
  "You already have an account with this email. Sign in with the method you first signed up with.";
const isCrossProviderCollision = (code?: string) =>
  code === "auth/account-exists-with-different-credential" ||
  code === "auth/credential-already-in-use";

export default function Index() {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const shift = useRef(new Animated.Value(0)).current;
  const cardRef = useRef<View>(null);
  const passwordRef = useRef<PasswordInputHandle>(null);
  const kbHeightRef = useRef(0);
  const keyboardVisibleRef = useRef(false);      // <-- lock while keyboard is up

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const [emailFocused, setEmailFocused] = useState(false);
  const [pwFocused, setPwFocused] = useState(false);

  useEffect(() => {
    initNotifications();
  }, []);

  useEffect(() => {
    track("welcome_view");
  }, []);

  const recomputeShift = (kbHeight: number, duration?: number) => {
    const winH = Dimensions.get("window").height;
    const keyboardTop = winH - kbHeight;

    if (cardRef.current && "measureInWindow" in cardRef.current) {
      // @ts-ignore measureInWindow exists at runtime
      cardRef.current.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        const bottom = y + h;
        const needed = Math.max(0, bottom - keyboardTop + BOTTOM_GAP);
        Animated.timing(shift, {
          toValue: -needed,
          duration: duration ?? 160,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
      });
    }
  };

  useEffect(() => {
    // Android: the padding KeyboardAvoidingView shrinks the ScrollView and the screen scrolls,
    // so the iOS translate-the-card trick is not needed. Worse, it fought that and could push
    // the focused field out of view entirely.
    if (Platform.OS === "android") return;

    const onShow = (e: any) => {
      const kb = e?.endCoordinates?.height ?? 0;
      kbHeightRef.current = kb;

      // If the keyboard is already visible, DO NOTHING (prevents bob on field switch)
      if (keyboardVisibleRef.current) return;

      keyboardVisibleRef.current = true;
      // First appearance only: animate to the correct offset
      recomputeShift(kb, e?.duration);
    };

    // While keyboard is up, iOS may emit tiny frame changes; ignore them entirely
    const onChangeFrame = (e: any) => {
      kbHeightRef.current = e?.endCoordinates?.height ?? 0;
      // intentionally no recompute while visible
    };

    const onHide = (e: any) => {
      keyboardVisibleRef.current = false;
      kbHeightRef.current = 0;
      Animated.timing(shift, {
        toValue: 0,
        duration: e?.duration ?? 160,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    };

    const subs = [
      Platform.OS === "ios"
        ? Keyboard.addListener("keyboardWillShow", onShow)
        : Keyboard.addListener("keyboardDidShow", onShow),
      Platform.OS === "ios"
        ? Keyboard.addListener("keyboardWillChangeFrame", onChangeFrame)
        : Keyboard.addListener("keyboardDidChangeFrame", onChangeFrame),
      Platform.OS === "ios"
        ? Keyboard.addListener("keyboardWillHide", onHide)
        : Keyboard.addListener("keyboardDidHide", onHide),
    ];

    return () => subs.forEach((s) => s.remove());
  }, [recomputeShift, shift]);

  // ONE form for both: a known email signs in, a new one creates the account. Sign-in is tried
  // first. A failed sign-in won't say whether the account exists, so before creating one the address
  // is shown back for a yes: a typo used to create a second, empty account on the spot, with no way
  // to correct the address afterwards. If that email does have an account (so it was the password
  // that was wrong), the create attempt is what says so plainly.
  const confirmCreate = (mail: string) =>
    new Promise<boolean>((resolve) => {
      Alert.alert(
        "Create a new account?",
        `No account matches ${mail} with that password. Check the address, or create a new account with it.`,
        [
          { text: "Go back", style: "cancel", onPress: () => resolve(false) },
          { text: "Create account", onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      );
    });

  const handleContinue = async () => {
    setError(null);
    const mail = email.trim();
    if (!mail || !password) {
      setError("Email and password are required.");
      return;
    }
    if (password.trim().length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    try {
      Keyboard.dismiss();
      setSubmitting(true);
      let signedIn = false;
      try {
        await signInWithEmailAndPassword(auth, mail, password);
        track("login", { method: "password" });
        signedIn = true;
      } catch (e: any) {
        const code = String(e?.code || "");
        const noMatch =
          code.includes("auth/invalid-credential") ||
          code.includes("auth/user-not-found") ||
          code.includes("auth/wrong-password");
        if (!noMatch) throw e;
      }
      if (!signedIn) {
        setSubmitting(false);
        if (!(await confirmCreate(mail))) return;
        setSubmitting(true);
        const cred = await createUserWithEmailAndPassword(auth, mail, password);
        // Fire-and-forget: the in-app banner offers a resend if this fails.
        sendInitialVerification(cred.user).catch(() => {});
        await setDoc(doc(db, "users", cred.user.uid), {
          uid: cred.user.uid,
          email: mail,
          // No username fields here: one may already have been assigned in the background
          // (lib/autoUsername), and writing null over it left users/{uid} disagreeing with Profiles.
          bonusPosts: 3,
          createdAt: serverTimestamp(),
          ...(await signupMeta("password")),
        }, { merge: true }); // merge: keep the daily stamp / invite attribution if they landed first
        track("sign_up", { method: "password" });
      }
      await syncPushTokenIfGranted();
    } catch (e: any) {
      const code = String(e?.code || "");
      let msg = "That didn't work. Please try again.";
      if (code.includes("auth/email-already-in-use") || code.includes("auth/invalid-credential") || code.includes("auth/wrong-password"))
        msg = "There's already an account with this email, and that password doesn't match it. If you signed up with Google or Apple, use that button.";
      if (code.includes("auth/invalid-email")) msg = "That email address looks invalid.";
      if (code.includes("auth/weak-password")) msg = "Password must be at least 6 characters.";
      if (code.includes("auth/too-many-requests")) msg = "Too many attempts. Try again later.";
      if (code.includes("auth/network-request-failed")) msg = "Network error. Check your connection and try again.";
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const anyLoading = submitting || googleLoading || appleLoading;

  const handleGoogleSignIn = async () => {
    setError(null);
    try {
      Keyboard.dismiss();
      setGoogleLoading(true);
      await signInWithGoogle();
      // No navigation here: the Gate (app/_layout) routes every sign-in, and it is what carries a
      // post or profile link tapped while signed out. Replacing here raced it and dropped the link.
    } catch (e: any) {
      if (e?.code === statusCodes.SIGN_IN_CANCELLED) return;
      // The browser's versions of "cancelled" (closing the Google window is not an error).
      if (e?.code === "auth/popup-closed-by-user" || e?.code === "auth/cancelled-popup-request") return;
      if (e?.code === "auth/popup-blocked") {
        setError("Your browser blocked the Google window. Allow pop-ups for this site, then try again.");
        return;
      }
      if (isCrossProviderCollision(e?.code)) {
        setError(CROSS_PROVIDER_COLLISION_MSG);
        return;
      }
      // Keep the code visible: "failed (DEVELOPER_ERROR)" vs a bare "failed" is the
      // difference between a fixable config report and a shrug.
      const code = e?.code != null ? String(e.code) : "";
      setError(code ? `Google sign-in failed (${code}). Please try again.` : "Google sign-in failed. Please try again.");
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleAppleSignIn = async () => {
    setError(null);
    try {
      Keyboard.dismiss();
      setAppleLoading(true);
      // No "Hidden Email Detected" alert here anymore: it greeted brand-new Hide My Email users
      // (most of whom have no other account) with account-linking advice before they saw the app.
      // Linking lives in Advanced Settings, and a real collision has its own message below.
      await signInWithApple();
      // The Gate routes it (see Google above).
    } catch (e: any) {
      if (e?.code === "ERR_REQUEST_CANCELED") return;
      if (isCrossProviderCollision(e?.code)) {
        setError(CROSS_PROVIDER_COLLISION_MSG);
        return;
      }
      setError("Apple sign-in failed. Please try again.");
    } finally {
      setAppleLoading(false);
    }
  };

  // Blobs + header + card, shared by the platform wrappers in the return below.
  const formContent = (
    <>
              {/* decorative soft circles */}
              <View style={[styles.blobA, { backgroundColor: isDark ? "#1E2A4A" : "#e2ebff" }]} />
              <View style={[styles.blobB, { backgroundColor: isDark ? "#1A2744" : "#d7e4ff" }]} />

              {/* header / logo */}
              <View style={styles.header}>
                <Image
                  source={require("../assets/images/adaptive-icon.png")}
                  style={styles.logo}
                  resizeMode="contain"
                />
                <Text style={[styles.title, { color: colors.text }]}>Free to hang?{"\n"}Light your beacon.</Text>
                {/* Says outright that this one page is for both: nobody has to hunt for "sign up". */}
                <Text style={[styles.subtitle, { color: colors.subtle }]}>Sign up or log in</Text>
              </View>

              {/* card */}
              <View ref={cardRef} style={[styles.card, { backgroundColor: colors.card }]}>
                <View style={styles.ssoRow}>
                  <Pressable
                    onPress={handleGoogleSignIn}
                    disabled={anyLoading}
                    style={({ pressed }) => [
                      styles.googleBtn,
                      { borderColor: colors.border, backgroundColor: colors.inputBg },
                      pressed && { opacity: 0.85 },
                      anyLoading && { opacity: 0.7 },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Continue with Google"
                  >
                    {googleLoading ? (
                      <ActivityIndicator color={colors.text} />
                    ) : (
                      <View style={styles.ssoBtnInner}>
                        <GoogleLogo size={22} />
                        <Text style={[styles.googleBtnText, { color: colors.text }]}>Google</Text>
                      </View>
                    )}
                  </Pressable>

                  {/* Apple Sign-In is iOS-only (expo-apple-authentication has no Android
                      implementation); on Android the button did nothing, so don't show it. */}
                  {Platform.OS === "ios" && (
                    <Pressable
                      onPress={handleAppleSignIn}
                      disabled={anyLoading}
                      style={({ pressed }) => [
                        styles.appleBtn,
                        { backgroundColor: isDark ? "#FFFFFF" : "#000" },
                        pressed && { opacity: 0.85 },
                        anyLoading && { opacity: 0.7 },
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Continue with Apple"
                    >
                      {appleLoading ? (
                        <ActivityIndicator color={isDark ? "#000" : "#FFF"} />
                      ) : (
                        <View style={styles.ssoBtnInner}>
                          <Ionicons name="logo-apple" size={22} color={isDark ? "#000" : "#FFF"} />
                          <Text style={[styles.appleBtnText, { color: isDark ? "#000" : "#FFF" }]}>Apple</Text>
                        </View>
                      )}
                    </Pressable>
                  )}
                </View>

                {/* One page for new and returning people: Apple / Google in one tap, or an email. */}
                <View style={styles.dividerRow}>
                  <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
                  <Text style={[styles.dividerText, { color: colors.subtle }]}>or use your email</Text>
                  <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
                </View>

                <Text style={[styles.newHint, { color: colors.text }]}>
                  New here? Enter your email and pick a password: that creates your account. Been here before? Same form.
                </Text>

                {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}

                <View style={styles.inputGroup}>
                  <Text style={[styles.label, { color: colors.text }]}>Email</Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        borderColor: emailFocused ? colors.primary : colors.border,
                        backgroundColor: colors.inputBg,
                        color: colors.text,
                      },
                    ]}
                    placeholder="you@example.com"
                    placeholderTextColor={colors.subtle}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="email-address"
                    textContentType="emailAddress"
                    autoComplete="email"
                    value={email}
                    editable={!anyLoading}
                    onChangeText={setEmail}
                    onFocus={() => { setEmailFocused(true); /* no recompute on focus */ }}
                    onBlur={() => setEmailFocused(false)}
                    returnKeyType="next"
                    blurOnSubmit={false}
                    onSubmitEditing={() => passwordRef.current?.focus()}
                  />
                </View>

                <View style={styles.inputGroup}>
                  <Text style={[styles.label, { color: colors.text }]}>Password</Text>
                  <View
                    style={[
                      styles.input,
                      styles.inputRow,
                      {
                        borderColor: pwFocused ? colors.primary : colors.border,
                        backgroundColor: colors.inputBg,
                      },
                    ]}
                  >
                    <PasswordInput
                      ref={passwordRef}
                      style={{ color: colors.text }}
                      placeholder="••••••••"
                      placeholderTextColor={colors.subtle}
                      value={password}
                      editable={!anyLoading}
                      onChangeText={setPassword}
                      onFocus={() => { setPwFocused(true); /* no recompute on focus */ }}
                      onBlur={() => setPwFocused(false)}
                      returnKeyType="go"
                      onSubmitEditing={handleContinue}
                      toggleColor={colors.primary}
                    />
                  </View>
                </View>

                <Pressable
                  onPress={handleContinue}
                  disabled={anyLoading}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    { backgroundColor: colors.primary },
                    pressed && { opacity: 0.9 },
                    anyLoading && { opacity: 0.7 },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Sign up or log in with email"
                >
                  {submitting ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Sign up or log in</Text>
                  )}
                </Pressable>

                <View style={{ alignItems: "center", marginTop: 10 }}>
                  <Link href="/forgot-password" style={[styles.link, { color: colors.primary }]}>
                    Forgot password?
                  </Link>
                </View>
                {/* Terms / Privacy notice */}
                <View style={styles.termsRow}>
                  <Text style={[styles.termsText, { color: colors.subtle }]}>By continuing you agree to our </Text>
                  <Link href="/legal/terms" style={[styles.link, { color: colors.primary }]}>Terms</Link>
                  <Text style={[styles.termsText, { color: colors.subtle }]}> and </Text>
                  <Link href="/legal/privacy" style={[styles.link, { color: colors.primary }]}>Privacy Policy</Link>
                  <Text style={[styles.termsText, { color: colors.subtle }]}>.</Text>
                </View>
              </View>
    </>
  );

  return (
    <>
      <Stack.Screen
        options={{
          headerBackVisible: false,
          gestureEnabled: false,
          animation: "fade",
        }}
      />

      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.bg }}
        // Android is edge-to-edge, so adjustResize no longer shrinks the window: pad for the
        // keyboard here and the ScrollView below keeps the focused field in view. iOS uses the
        // translate-the-card animation instead.
        behavior={Platform.OS === "android" ? "padding" : undefined}
      >
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />
        <SafeAreaView style={{ flex: 1 }}>
          {/* Native only: on web a click into a field bubbles up here and the dismiss blurs it, so typing died. */}
          <TouchableWithoutFeedback onPress={Platform.OS === "web" ? undefined : Keyboard.dismiss} accessible={false}>
            {Platform.OS === "android" ? (
              // Android: scrollable, so the card can never hang under the system nav bar,
              // and the padding KeyboardAvoidingView + ScrollView keeps the focused input visible.
              // The iOS translate-the-card animation stays iOS-only.
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={[
                  styles.containerAndroid,
                  { paddingTop: insets.top + TOP_OFFSET, paddingBottom: 24 + insets.bottom },
                ]}
              >
                {formContent}
              </ScrollView>
            ) : (
              <Animated.View
                style={[
                  styles.container,
                  { paddingTop: insets.top + TOP_OFFSET, transform: [{ translateY: shift }] },
                ]}
              >
                {formContent}
              </Animated.View>
            )}
          </TouchableWithoutFeedback>
          {anyLoading && (
            <View style={[styles.blocker, { backgroundColor: isDark ? "rgba(15,17,23,0.98)" : "rgba(255,255,255,0.98)" }]} pointerEvents="auto">
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={{ marginTop: 8, color: colors.subtle }}>
                {googleLoading ? "Signing in with Google…" : appleLoading ? "Signing in with Apple…" : "Signing you in…"}
              </Text>
            </View>
          )}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 20 },
  // Android scroll-content variant of `container` (flex doesn't apply to scroll content).
  containerAndroid: { flexGrow: 1, paddingHorizontal: 20 },
  header: { alignItems: "center", marginBottom: 18 },
  logo: { width: 84, height: 84, marginBottom: 12 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: "800", textAlign: "center" },
  subtitle: { marginTop: 8, fontSize: 16, fontWeight: "700", textAlign: "center" },

  card: {
    borderRadius: 16,
    padding: 18,
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 2,
  },

  inputGroup: { marginBottom: 14 },
  label: { fontWeight: "600", marginBottom: 8 },
  input: {
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 10 },


  primaryBtn: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 4,
  },
  primaryBtnText: { color: "#fff", fontWeight: "800", fontSize: 16 },

  topRow: { flexDirection: "row", gap: 6, justifyContent: "center", marginBottom: 14 },

  termsRow: {
    marginTop: 10,
    marginBottom: 6,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
  },
  termsText: { fontSize: 12 },

  link: { fontWeight: "700" },

  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 16,
    marginBottom: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  dividerText: {
    marginHorizontal: 12,
    fontSize: 14,
    fontWeight: "600",
  },

  ssoRow: {
    flexDirection: "row",
    gap: 10,
  },
  googleBtn: {
    flex: 1,
    borderWidth: 1,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  appleBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  ssoBtnInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  googleBtnText: {
    fontSize: 16,
    fontWeight: "700",
  },
  appleBtnText: {
    fontSize: 16,
    fontWeight: "700",
  },

  error: {
    textAlign: "center",
    marginBottom: 12,
    fontWeight: "600",
  },

  // Soft decorative blobs
  blobA: {
    position: "absolute",
    width: 220,
    height: 220,
    borderRadius: 999,
    top: -60,
    right: -40,
  },
  blobB: {
    position: "absolute",
    width: 160,
    height: 160,
    borderRadius: 999,
    bottom: -40,
    left: -30,
  },
  newHint: { textAlign: "center", fontSize: 14, lineHeight: 20, marginBottom: 14 },
  blocker: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
});
