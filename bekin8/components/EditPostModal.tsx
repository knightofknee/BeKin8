// components/EditPostModal.tsx
// Editing my own post, the same on every screen (Feed, Search, profile). Cancel / Save sit in the
// header so they stay above the keyboard. A list post has no link field (its link is the list
// itself) and may have no words, like when it was posted. Cancel with changes asks first.
import React, { useEffect, useState } from 'react';
import { Alert, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { deleteField, doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase.config';
import { useTheme } from '../providers/ThemeProvider';
import { parseListLink } from '../lib/outsideLinks';
import { press, tap } from '../utils/haptics';

export type EditablePost = { id: string; title?: string | null; content?: string | null; url?: string | null };

type Props = {
  post: EditablePost | null;
  onClose: () => void;
  /** What was saved, for the screen to update its own copy. */
  onSaved: (id: string, next: { title: string; content: string; url: string | undefined }) => void;
};

export default function EditPostModal({ post, onClose, onSaved }: Props) {
  const { colors } = useTheme();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [url, setUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [kb, setKb] = useState(false);

  useEffect(() => {
    if (!post) return;
    setTitle(post.title || '');
    setContent(post.content || '');
    setUrl(post.url || '');
  }, [post]);

  useEffect(() => {
    const a = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKb(true));
    const b = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(false));
    return () => { a.remove(); b.remove(); };
  }, []);

  const isList = !!parseListLink(post?.url);
  const changed =
    !!post &&
    (title.trim() !== (post.title || '').trim() ||
      content.trim() !== (post.content || '').trim() ||
      (!isList && url.trim() !== (post.url || '').trim()));

  const close = () => {
    Keyboard.dismiss();
    if (!changed) { onClose(); return; }
    Alert.alert('Discard your changes?', undefined, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onClose },
    ]);
  };

  const save = async () => {
    press();
    if (!post || saving) return;
    if (!changed) { onClose(); return; }
    const nextContent = content.trim();
    if (!nextContent && !isList) { Alert.alert('Write something first'); return; }
    const nextUrl = isList ? (post.url || '') : url.trim();
    setSaving(true);
    try {
      const updates: Record<string, unknown> = { content: nextContent, title: title.trim() };
      // Written as `link`, like create-post, with the old `url` cleared: the web page reads `link`.
      if (!isList) { updates.link = nextUrl || null; updates.url = deleteField(); }
      await updateDoc(doc(db, 'Posts', post.id), updates);
      onSaved(post.id, { title: title.trim(), content: nextContent, url: nextUrl || undefined });
      onClose();
    } catch (e: any) {
      Alert.alert("That didn't save", e?.message ?? 'Try again.');
    } finally {
      setSaving(false);
    }
  };

  const input = [st.input, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }];
  return (
    <Modal visible={!!post} animationType="slide" transparent onRequestClose={close}>
      <KeyboardAvoidingView style={[st.backdrop, { backgroundColor: colors.backdrop }]} behavior="padding">
        <View style={[st.card, { backgroundColor: colors.card }]}>
          <View style={st.header}>
            <Pressable onPress={() => { tap(); close(); }} hitSlop={8} style={st.side} accessibilityRole="button">
              <Text style={[st.cancel, { color: colors.subtle }]}>Cancel</Text>
            </Pressable>
            <Text style={[st.title, { color: colors.text }]}>Edit Post</Text>
            <Pressable onPress={save} disabled={saving} hitSlop={8} style={[st.side, { alignItems: 'flex-end' }]} accessibilityRole="button">
              <Text style={[st.save, { color: colors.primary }, saving && { opacity: 0.6 }]}>{saving ? 'Saving…' : 'Save'}</Text>
            </Pressable>
          </View>
          <TextInput style={input} placeholder="Title" placeholderTextColor={colors.subtle} value={title} onChangeText={setTitle} maxLength={150} />
          <TextInput
            style={[input, { minHeight: 120, maxHeight: 260, textAlignVertical: 'top' }]}
            placeholder={isList ? 'Content (optional)' : "What's on your mind?"}
            placeholderTextColor={colors.subtle}
            value={content}
            onChangeText={setContent}
            multiline
            maxLength={10000}
          />
          {isList ? null : (
            <TextInput
              style={input}
              placeholder="Link (optional)"
              placeholderTextColor={colors.subtle}
              value={url}
              onChangeText={setUrl}
              autoCapitalize="none"
              keyboardType="url"
              maxLength={500}
            />
          )}
          {kb ? (
            <Pressable onPress={() => { tap(); Keyboard.dismiss(); }} hitSlop={12} style={st.kb} accessibilityRole="button" accessibilityLabel="Dismiss keyboard">
              <MaterialCommunityIcons name="keyboard-close-outline" size={26} color={colors.subtle} />
            </Pressable>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', padding: 20 },
  card: { borderRadius: 16, padding: 20, maxHeight: '80%' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  side: { minWidth: 60, minHeight: 44, justifyContent: 'center' },
  cancel: { fontWeight: '700', fontSize: 16 },
  save: { fontWeight: '800', fontSize: 16 },
  title: { fontSize: 18, fontWeight: '700', textAlign: 'center' },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, marginBottom: 12 },
  kb: { alignSelf: 'flex-end', marginTop: 10 },
});
