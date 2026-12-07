// components/PostMenu.tsx
// A post's ⋯ menu, the same on every screen that shows posts (Feed, Search, profiles), so an option
// never exists in one place and not another (Brian, 2026-12-06: "spread the options"). A screen
// passes what applies; the rows always come in this order:
//   (screen's own rows on top, e.g. Search's Unlike / Unhide)
//   Share                                   every post but an "Only me" one
//   mine:   Edit, Pin, Comments, Who sees this post (never on a complaint), Delete
//   theirs: Silence comment notifications, Report, Block
//   Cancel
import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { selection, tap } from '../utils/haptics';
import VisibilityMenuRows from './VisibilityMenuRows';
import type { PostVisibility } from '../lib/postVisibility';

type Row = { label: string; onPress: () => void; danger?: boolean };

type Props = {
  visible: boolean;
  onClose: () => void;
  mine: boolean;
  /** Rows only this screen has, drawn first. */
  top?: Row[];
  onShare?: () => void;
  onEdit?: () => void;
  pin?: { label: string; onPress: () => void };
  comments?: { label: string; onPress: () => void };
  visibility?: { current: PostVisibility; isPublicAuthor: boolean; onPick: (v: PostVisibility) => void };
  onDelete?: () => void;
  silence?: { label: string; onPress: () => void };
  onReport?: () => void;
  onBlock?: () => void;
};

export default function PostMenu(p: Props) {
  const { colors } = useTheme();
  const row = (r: Row, key: string) => (
    <Pressable
      key={key}
      style={({ pressed }) => [st.row, pressed && { opacity: 0.6 }]}
      onPress={() => { selection(); p.onClose(); r.onPress(); }}
      accessibilityRole="button"
    >
      <Text style={[st.text, { color: r.danger ? colors.danger : colors.text }]}>{r.label}</Text>
    </Pressable>
  );
  const rows: React.ReactNode[] = [];
  (p.top ?? []).forEach((r, i) => rows.push(row(r, `top${i}`)));
  if (p.onShare) rows.push(row({ label: 'Share', onPress: p.onShare }, 'share'));
  if (p.mine) {
    if (p.onEdit) rows.push(row({ label: 'Edit post', onPress: p.onEdit }, 'edit'));
    if (p.pin) rows.push(row(p.pin, 'pin'));
    if (p.comments) rows.push(row(p.comments, 'comments'));
    if (p.visibility) {
      const v = p.visibility;
      rows.push(
        <VisibilityMenuRows
          key="vis"
          current={v.current}
          isPublicAuthor={v.isPublicAuthor}
          onPick={(next) => { selection(); p.onClose(); v.onPick(next); }}
          textColor={colors.text}
          subtleColor={colors.subtle}
          accentColor={colors.primary}
        />
      );
    }
    if (p.onDelete) rows.push(row({ label: 'Delete post', onPress: p.onDelete, danger: true }, 'delete'));
  } else {
    if (p.silence) rows.push(row(p.silence, 'silence'));
    if (p.onReport) rows.push(row({ label: 'Report', onPress: p.onReport }, 'report'));
    if (p.onBlock) rows.push(row({ label: 'Block user', onPress: p.onBlock, danger: true }, 'block'));
  }

  return (
    <Modal visible={p.visible} animationType="fade" transparent onRequestClose={p.onClose}>
      <Pressable style={[st.backdrop, { backgroundColor: colors.backdrop }]} onPress={p.onClose}>
        <Pressable style={[st.sheet, { backgroundColor: colors.card }]} onPress={(e) => e.stopPropagation()}>
          {rows}
          <View style={[st.cancelWrap, { borderTopColor: colors.border }]}>
            <Pressable style={st.row} onPress={() => { tap(); p.onClose(); }} accessibilityRole="button">
              <Text style={[st.text, { color: colors.text }]}>Cancel</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  row: { paddingVertical: 14, minHeight: 48, justifyContent: 'center' },
  cancelWrap: { borderTopWidth: StyleSheet.hairlineWidth },
  text: { fontSize: 16 },
});
