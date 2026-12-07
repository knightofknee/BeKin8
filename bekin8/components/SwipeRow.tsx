// components/SwipeRow.tsx
// A list row you drag sideways: right to like, left to hide (Search). The row follows the finger
// and shows what letting go will do; past the threshold it slides away and the action fires,
// short of it the row springs back. Taps and vertical scrolling pass straight through, because
// the drag is only claimed once the finger has clearly moved sideways.
import React, { useRef } from 'react';
import { Animated, PanResponder, Platform, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

/** What one direction does. `run` gets `reset`, which puts the row back where it was. */
export type SwipeAction = {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  color: string;
  run: (reset: () => void) => void;
};

type Props = {
  children: React.ReactNode;
  /** Swiping right. Omit to disable that direction. */
  right?: SwipeAction;
  /** Swiping left. Omit to disable that direction. */
  left?: SwipeAction;
  style?: StyleProp<ViewStyle>;
};

const THRESHOLD = 72;
// The list's native scroll takes a touch that has moved about 10pt, and once it does this row never
// hears about it again. So a sideways drag is claimed well before that.
const CLAIM = 5;
const native = Platform.OS !== 'web';

export default function SwipeRow({ children, right, left, style }: Props) {
  const onLike = right?.run;
  const onHide = left?.run;
  const { width } = useWindowDimensions();
  const x = useRef(new Animated.Value(0)).current;
  // The responder is made once; it reads the latest props through this.
  const live = useRef({ onLike, onHide, width });
  live.current = { onLike, onHide, width };

  const back = () => Animated.spring(x, { toValue: 0, useNativeDriver: native, bounciness: 4 }).start();

  // Where the finger went down. The responder's own dx restarts at zero when the drag is claimed,
  // which loses the first stretch of a quick flick, so distance is measured from here instead.
  const start = useRef({ x: 0, y: 0 });
  const pan = useRef(
    PanResponder.create({
      // Capture phase only to note the touch-down point; the card inside still gets the tap.
      onStartShouldSetPanResponderCapture: (e) => {
        start.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
        return false;
      },
      // Capture here too: the card's own pressable holds the touch, and asking it nicely is slower.
      onMoveShouldSetPanResponderCapture: (e) => {
        const dx = e.nativeEvent.pageX - start.current.x;
        const dy = e.nativeEvent.pageY - start.current.y;
        if (Math.abs(dx) < CLAIM || Math.abs(dx) < Math.abs(dy) * 1.2) return false;
        // Claimed even when this direction does nothing, or the drag would land as a tap on the card.
        return true;
      },
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderMove: (e) => {
        const { onLike: like, onHide: hide } = live.current;
        const dx = e.nativeEvent.pageX - start.current.x;
        // A direction with no action only gives a little, so it reads as "nothing here".
        x.setValue((dx > 0 ? like : hide) ? dx : dx * 0.12);
      },
      onPanResponderRelease: (e, g) => {
        const { onLike: like, onHide: hide, width: w } = live.current;
        const dx = e.nativeEvent.pageX - start.current.x;
        const far = Math.abs(dx) > THRESHOLD || (Math.abs(g.vx) > 0.4 && Math.abs(dx) > 30);
        const fn = dx > 0 ? like : hide;
        if (!far || !fn) { back(); return; }
        Animated.timing(x, { toValue: dx > 0 ? w : -w, duration: 160, useNativeDriver: native }).start(() => fn(back));
      },
      onPanResponderTerminate: back,
    })
  ).current;

  return (
    <View style={style}>
      <Animated.View
        style={[styles.under, styles.underLike, { backgroundColor: right?.color }, { opacity: x.interpolate({ inputRange: [0, 24, THRESHOLD], outputRange: [0, 0.6, 1], extrapolate: 'clamp' }) }]}
        pointerEvents="none"
      >
        <Ionicons name={right?.icon ?? 'heart'} size={22} color="#fff" />
        <Text style={styles.underTxt}>{right?.label}</Text>
      </Animated.View>
      <Animated.View
        style={[styles.under, styles.underHide, { backgroundColor: left?.color }, { opacity: x.interpolate({ inputRange: [-THRESHOLD, -24, 0], outputRange: [1, 0.5, 0], extrapolate: 'clamp' }) }]}
        pointerEvents="none"
      >
        <Text style={styles.underTxt}>{left?.label}</Text>
        <Ionicons name={left?.icon ?? 'eye-off'} size={22} color="#fff" />
      </Animated.View>
      <Animated.View style={{ transform: [{ translateX: x }] }} {...pan.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  under: { ...StyleSheet.absoluteFillObject, borderRadius: 8, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20 },
  underLike: { justifyContent: 'flex-start' },
  underHide: { justifyContent: 'flex-end' },
  underTxt: { color: '#fff', fontSize: 16, fontWeight: '800' },
});
