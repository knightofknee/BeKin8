// components/tutorial/PulseRing.tsx
// A soft pulsing ring drawn around a REAL control to point at it without blocking anything: it
// takes no touches and sits on top of whatever it is placed over. Used for the "?" help button
// after a first early exit from the tour, and for the "test" chip in Beacon options on the tour's
// last step. Give it a positioned parent; `inset` is how far it stands off the control (negative
// = outside it).
import React, { useEffect, useRef } from "react";
import { Animated, StyleSheet, type StyleProp, type ViewStyle } from "react-native";

type Props = {
  color: string;
  inset?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
};

export default function PulseRing({ color, inset = -5, radius = 999, style }: Props) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 650, useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: 650, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ring,
        { top: inset, left: inset, right: inset, bottom: inset, borderRadius: radius, borderColor: color },
        { opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) }] },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  ring: { position: "absolute", borderWidth: 2.5 },
});
