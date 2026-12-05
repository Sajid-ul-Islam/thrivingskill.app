import React, { useEffect, useRef } from 'react';
import { Animated, View, StyleSheet, ViewStyle, StyleProp, Easing } from 'react-native';
import { useReducedMotion } from '../../hooks/useReducedMotion';

export interface StaggeredFadeInProps {
  index: number;
  children: React.ReactNode;
  delayStep?: number;
  maxDelay?: number;
  distance?: number;
  duration?: number;
  style?: StyleProp<ViewStyle>;
}

const MAX_ANIMATED_INDEX = 6;

/**
 * Choreographed staggered entrance for above-the-fold list/grid items.
 * Shares a single app-wide reduced-motion listener and skips animation allocation
 * for off-screen recycled cards (index > 6) to keep 60fps scrolling overhead minimal.
 */
export const StaggeredFadeIn: React.FC<StaggeredFadeInProps> = ({
  index,
  children,
  delayStep = 35,
  maxDelay = 260,
  distance = 16,
  duration = 240,
  style,
}) => {
  const reduceMotion = useReducedMotion();
  const shouldAnimate = index <= MAX_ANIMATED_INDEX;

  const opacityAnim = useRef(new Animated.Value(shouldAnimate ? 0 : 1)).current;
  const translateYAnim = useRef(new Animated.Value(shouldAnimate ? distance : 0)).current;
  const hasAnimatedRef = useRef(!shouldAnimate);

  useEffect(() => {
    if (!shouldAnimate || hasAnimatedRef.current) {
      return;
    }
    hasAnimatedRef.current = true;
    const delay = Math.min(index * delayStep, maxDelay);

    if (reduceMotion) {
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: Math.min(duration, 140),
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
      return;
    }

    Animated.parallel([
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateYAnim, {
        toValue: 0,
        duration: duration + 40,
        delay,
        easing: Easing.bezier(0.16, 1, 0.3, 1),
        useNativeDriver: true,
      }),
    ]).start();
  }, [
    shouldAnimate,
    index,
    delayStep,
    maxDelay,
    duration,
    reduceMotion,
    opacityAnim,
    translateYAnim,
  ]);

  if (!shouldAnimate) {
    return <View style={[styles.container, style]}>{children}</View>;
  }

  return (
    <Animated.View
      style={[
        styles.container,
        style,
        {
          opacity: opacityAnim,
          transform: reduceMotion ? [] : [{ translateY: translateYAnim }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    // Keeps layout intrinsic to child
  },
});
