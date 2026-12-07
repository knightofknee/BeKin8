// components/VisibilityMenuRows.tsx
// The "who sees this post" rows inside a post's ⋯ menu, on my own posts everywhere a post shows
// (feed, profile, Search). The current level is checked; tapping another one switches to it.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { effectiveVisibility, visibilityOptions, type PostVisibility } from '../lib/postVisibility';

type Props = {
  current: PostVisibility;
  isPublicAuthor: boolean;
  onPick: (v: PostVisibility) => void;
  textColor: string;
  subtleColor: string;
  accentColor: string;
  /** What the rows are about; a post's by default. */
  heading?: string;
};

export default function VisibilityMenuRows({ current, isPublicAuthor, onPick, textColor, subtleColor, accentColor, heading = 'Who sees this post' }: Props) {
  const now = effectiveVisibility(current, isPublicAuthor);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={heading}>
      <Text style={[styles.heading, { color: subtleColor }]}>{heading}</Text>
      {visibilityOptions(isPublicAuthor).map((o) => {
        const on = o.key === now;
        return (
          <Pressable
            key={o.key}
            style={styles.row}
            // Guard on the STORED value: a 'public' post on a non-public profile shows as Friends
            // only, and tapping Friends only must still store 'friends'.
            onPress={() => { if (o.key !== current) onPick(o.key); }}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
          >
            <Ionicons name={o.icon} size={18} color={on ? accentColor : subtleColor} />
            <Text style={[styles.label, { color: textColor }, on && { fontWeight: '700' }]}>{o.label}</Text>
            {on ? <Ionicons name="checkmark" size={18} color={accentColor} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { fontSize: 13, fontWeight: '800', paddingTop: 12, paddingBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  label: { flex: 1, fontSize: 16 },
});
