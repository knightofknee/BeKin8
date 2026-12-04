// components/FloatField.tsx
// The floating-label text field of the New Post composer (app/create-post.tsx). It lives here so
// the tour's working complaint demo (components/tutorial/TourDemos) types into the very same field.
import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

// ─── Floating-label field ───────────────────────────────────────────────────
export type FloatFieldProps = TextInputProps & {
  label: string;
  value: string;
  fieldStyle?: object;
  themeColors?: { primary: string; subtle: string; text: string; border: string; inputBg: string };
};

export default function FloatField({ label, value, fieldStyle, themeColors, ...rest }: FloatFieldProps) {
  const [focused, setFocused] = useState(false);
  const anim = useRef(new Animated.Value(value ? 1 : 0)).current;
  const PRIMARY = themeColors?.primary ?? '#2F6FED';
  const SUBTLE = themeColors?.subtle ?? '#9CA3AF';
  const TEXT = themeColors?.text ?? '#111827';
  const BORDER = themeColors?.border ?? '#D1D5DB';
  const INPUT_BG = themeColors?.inputBg ?? '#FAFAFA';

  const floated = focused || !!value;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: floated ? 1 : 0,
      duration: 160,
      useNativeDriver: false,
    }).start();
  }, [floated]);

  const labelTop  = anim.interpolate({ inputRange: [0, 1], outputRange: [14, 6] });
  const labelSize = anim.interpolate({ inputRange: [0, 1], outputRange: [16, 11] });
  const labelColor = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [SUBTLE, focused ? PRIMARY : SUBTLE],
  });
  const borderColor = focused ? PRIMARY : BORDER;

  return (
    <View style={[styles.floatWrap, { borderColor, backgroundColor: INPUT_BG }, fieldStyle]}>
      <Animated.Text
        style={[styles.floatLabel, { top: labelTop, fontSize: labelSize, color: labelColor }]}
        numberOfLines={1}
      >
        {label}
      </Animated.Text>
      <TextInput
        {...rest}
        value={value}
        style={[styles.floatInput, { color: TEXT }, rest.multiline && styles.floatInputMulti]}
        placeholderTextColor="transparent"
        onFocus={(e) => { setFocused(true); rest.onFocus?.(e); }}
        onBlur={(e)  => { setFocused(false); rest.onBlur?.(e); }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  floatWrap: {
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingTop: 22,
    paddingBottom: 10,
    position: 'relative',
  },
  floatLabel: {
    position: 'absolute',
    left: 14,
    fontWeight: '500',
  },
  floatInput: {
    fontSize: 16,
    padding: 0,
    margin: 0,
  },
  floatInputMulti: {
    minHeight: 96,
    textAlignVertical: 'top',
  },
});
