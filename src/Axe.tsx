import React from 'react';
import { StyleSheet, View } from 'react-native';
import { colors as c } from './theme';

// A small axe, drawn with plain views so it can change color: grey until the piece is
// dog-eared, then the app icon's orange blade and green handle.
export default function Axe({ on, size = 15 }: { on: boolean; size?: number }) {
  const u = size / 14;
  return (
    <View style={[s.box, { width: size, height: size }]}>
      <View style={{ width: 2 * u, height: 14 * u, borderRadius: u, backgroundColor: on ? c.green : c.faint }} />
      {/* The blade: a wedge, wide at the cutting edge and narrow where it meets the handle. */}
      <View style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 9 * u, borderLeftWidth: 7 * u,
        borderTopWidth: 2.5 * u, borderBottomWidth: 2.5 * u, borderTopColor: 'transparent', borderBottomColor: 'transparent',
        borderLeftColor: on ? c.orange : c.muted }} />
    </View>
  );
}

const s = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '30deg' }] },
});
