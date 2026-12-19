import React, { useEffect, useLayoutEffect, useState } from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import Reanimated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { BannerAd, BannerAdSize } from 'react-native-google-mobile-ads';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AD_UNITS } from '../../config/ads';
import { CURVES, DURATION, EXIT_DURATION, motionDuration } from '../../config/motion';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';

const MIN_BANNER_WIDTH = 320;
const BOTTOM_GAP = 8;

export default function AdBannerImpl({ visible = true, reserveSpace = false, onSpaceChange }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const reduceMotion = useReducedMotionPreference();
  const [hasFailed, setHasFailed] = useState(false);
  const [hasAd, setHasAd] = useState(false);
  const [bannerHeight, setBannerHeight] = useState(60);
  const [placementHeight, setPlacementHeight] = useState(insets.top + 60 + BOTTOM_GAP);
  const [occupiesTop, setOccupiesTop] = useState(false);
  const [concealed, setConcealed] = useState(!visible);
  const bannerWidth = Math.floor(width - insets.left - insets.right);
  const handleSizeChange = ({ height }) => setBannerHeight(Math.max(60, Math.ceil(height)));
  const canRender = Boolean(AD_UNITS.BANNER && !hasFailed && bannerWidth >= MIN_BANNER_WIDTH);
  // The slot opens only once an ad has loaded, so the content never moves aside for an empty box.
  const open = canRender && hasAd && (visible || reserveSpace);
  const expansion = useSharedValue(0);
  const opacity = useSharedValue(visible ? 1 : 0);

  if (open && !occupiesTop) setOccupiesTop(true);
  if (visible && concealed) setConcealed(false);

  // The content takes over the top inset in the same frame the slot lets it go, at the slot's collapsed height.
  useLayoutEffect(() => {
    onSpaceChange?.(occupiesTop);
  }, [occupiesTop, onSpaceChange]);
  useLayoutEffect(() => () => onSpaceChange?.(false), [onSpaceChange]);

  useEffect(() => {
    const duration = motionDuration(open ? DURATION.slow : EXIT_DURATION.slow, reduceMotion);
    expansion.value = withTiming(open ? 1 : 0, { duration, easing: Easing.bezier(...CURVES.standard) }, (finished) => {
      if (finished && !open) runOnJS(setOccupiesTop)(false);
    });
  }, [expansion, open, reduceMotion]);

  useEffect(() => {
    const duration = motionDuration(visible ? DURATION.base : EXIT_DURATION.base, reduceMotion);
    opacity.value = withTiming(visible ? 1 : 0, { duration, easing: Easing.bezier(...CURVES.standard) }, (finished) => {
      if (finished && !visible) runOnJS(setConcealed)(true);
    });
  }, [opacity, visible, reduceMotion]);

  const topInset = insets.top;
  const slotStyle = useAnimatedStyle(() => ({
    height: occupiesTop ? topInset + expansion.value * Math.max(0, placementHeight - topInset) : 0,
  }));
  const bannerStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  if (!canRender && !occupiesTop) {
    return null;
  }

  return (
    <Reanimated.View
      pointerEvents={visible ? 'box-none' : 'none'}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      style={[styles.slot, slotStyle]}
    >
      <View
        onLayout={(event) => setPlacementHeight(Math.ceil(event.nativeEvent.layout.height))}
        style={[
          styles.placement,
          {
            paddingTop: insets.top,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <View style={[styles.container, { width: bannerWidth, minHeight: bannerHeight }]}>
          {/* Hide the native view, retaining its instance and measured space while an overlay is open. */}
          <Reanimated.View collapsable={false} style={[bannerStyle, concealed && styles.hidden]}>
            <BannerAd
              unitId={AD_UNITS.BANNER}
              size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
              width={bannerWidth}
              onAdLoaded={(size) => {
                handleSizeChange(size);
                setHasAd(true);
              }}
              onSizeChange={handleSizeChange}
              requestOptions={{
                // PlanIt does not use schedule/account data for ad personalization.
                requestNonPersonalizedAdsOnly: true,
              }}
              onAdFailedToLoad={(error) => {
                // Close the slot and then remove the native ad with it so refresh cannot reuse released space.
                setHasFailed(true);
                if (__DEV__) {
                  console.warn('AdMob banner failed to load:', error);
                }
              }}
            />
          </Reanimated.View>
        </View>
      </View>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  hidden: { display: 'none' },
  slot: {
    width: '100%',
    flexShrink: 0,
    overflow: 'hidden',
  },
  // In flow and never shrunk, so the slot only clips it while opening or closing.
  placement: {
    width: '100%',
    flexShrink: 0,
    paddingBottom: BOTTOM_GAP,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(127,127,127,0.32)',
  },
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 60,
    flexShrink: 0,
  },
});
