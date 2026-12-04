// components/SetupComplete.tsx
// The end of setup: the first real light with a friend to see it. The tour is already gone, the
// beacon is the picture, and this only says "complete" over it: confetti and one small line that
// fades by itself. Touch-transparent, so nothing waits on it.
import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import ConfettiBurst from './ConfettiBurst';

export default function SetupComplete({ burstKey, label }: { burstKey: number; label: string }) {
  const o = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!burstKey) return;
    o.setValue(0);
    const run = Animated.sequence([
      Animated.delay(250), // the fire catches first
      Animated.spring(o, { toValue: 1, friction: 6, tension: 90, useNativeDriver: true }),
      Animated.delay(2400),
      Animated.timing(o, { toValue: 0, duration: 500, useNativeDriver: true }),
    ]);
    run.start();
    return () => run.stop();
  }, [burstKey, o]);
  if (!burstKey) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <ConfettiBurst burstKey={burstKey} />
      <View style={st.wrap}>
        <Animated.View
          style={[st.pill, { opacity: o, transform: [{ scale: o.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }] }]}
          accessibilityLiveRegion="polite"
        >
          <Text style={st.txt}>{label}</Text>
        </Animated.View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  // Centered with flex (no percentage insets), sitting a little above the middle so the fire stays clear.
  wrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', paddingBottom: 150 },
  pill: { backgroundColor: 'rgba(14,18,28,0.88)', borderColor: '#FFB25C', borderWidth: 1, borderRadius: 999, paddingHorizontal: 22, paddingVertical: 12 },
  txt: { color: '#fff', fontSize: 20, fontWeight: '800' },
});
