import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import NativeHouseRenderer from './NativeHouseRenderer';

type CameraMode = 'front' | 'top';

/** Isolated experimental section. Keep existing Home cards unchanged. */
export default function HousePreviewSection() {
  const [mode, setMode] = useState<CameraMode>('front');

  return (
    <View style={styles.section}>
      <View style={styles.headingRow}>
        <Text style={styles.heading}>Your building</Text>
        <View style={styles.actions}>
          {(['front', 'top'] as CameraMode[]).map(value => (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityLabel={`${value} camera view`}
              onPress={() => setMode(value)}
              style={[styles.action, mode === value && styles.activeAction]}>
              <Text style={styles.actionText}>{value === 'front' ? 'Front' : 'Top'}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <View style={styles.viewerShell}>
        <NativeHouseRenderer style={styles.viewer} cameraMode={mode} />
      </View>
      <Text style={styles.hint}>Drag to rotate • Swipe up to see the roof • Pinch to zoom</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {marginTop: 12, marginBottom: 12},
  headingRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10},
  heading: {color: '#D8F3E4', fontSize: 16, fontWeight: '700'},
  actions: {flexDirection: 'row', gap: 6},
  action: {backgroundColor: '#254136', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8},
  activeAction: {backgroundColor: '#347C57'},
  actionText: {color: '#F0FFF7', fontSize: 12, fontWeight: '700'},
  viewerShell: {height: 320, backgroundColor: '#405059', overflow: 'hidden'},
  viewer: {flex: 1},
  hint: {color: '#839D92', fontSize: 11, marginTop: 8},
});
