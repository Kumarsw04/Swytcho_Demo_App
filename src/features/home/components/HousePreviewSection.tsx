import React, {useEffect, useState} from 'react';
import {useIsFocused} from '@react-navigation/native';
import {
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import NativeHouseRenderer from './NativeHouseRenderer';
import type {HouseObjectSelection} from './NativeHouseRenderer';
import {
  getModelPackUrl,
  type TestUserId,
} from '../data/modelPackRegistry';

type CameraMode = 'front' | 'top';

const TEST_USERS: TestUserId[] = [
  'user1',
  'user2',
  'user3',
  'user4',
  'user5',
  'user6',
];

/**
 * Six-user ModelPack viewer using the universal native floor renderer.
 * - The native view stays mounted when the selected user changes.
 * - Native floor taps update selectedFloor via onFloorSelected.
 * - Android Back closes an open floor instead of exiting the application.
 */
export default function HousePreviewSection() {
  const isFocused = useIsFocused();
  const [activeUser, setActiveUser] = useState<TestUserId>('user1');
  const [mode, setMode] = useState<CameraMode>('front');
  const [selectedFloor, setSelectedFloor] = useState(-1);
  const [selectedObject, setSelectedObject] =
    useState<HouseObjectSelection | null>(null);

  // React Navigation may keep Home mounted while another tab is active.
  // Unmount the native SurfaceView on blur and create a fresh ModelViewer on focus.
  // Reset selection to avoid passing a stale floor index into the new viewer.
  useEffect(() => {
    if (!isFocused) {
      setSelectedFloor(-1);
      setSelectedObject(null);
    }
  }, [isFocused]);

  const isFloorOpen = selectedFloor >= 0;
  const selectedModelPackUrl = getModelPackUrl(activeUser);
  const modelFileName = selectedModelPackUrl.split('/').pop() ?? '';

  const closeFloor = () => {
    setSelectedFloor(-1);
    setSelectedObject(null);
  };

  // Only consume Android Back while a floor is open.
  // The changed prop tells Kotlin to restore the building.
  useEffect(() => {
    if (!isFloorOpen) {
      return;
    }

    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        setSelectedFloor(-1);
        setSelectedObject(null);
        return true;
      },
    );

    return () => subscription.remove();
  }, [isFloorOpen]);

  const changeUser = (user: TestUserId) => {
    if (user === activeUser) {
      return;
    }

    // Clear the previous building's interaction state before switching.
    setSelectedFloor(-1);
    setSelectedObject(null);
    setMode('front');
    setActiveUser(user);
  };

  const handleFloorSelected = (floor: number) => {
    setSelectedFloor(floor);
    setSelectedObject(null);
  };

  const handleObjectSelected = (selection: HouseObjectSelection) => {
    if (selection.assetKey || selection.nodeName) {
      setSelectedObject(selection);
    } else {
      setSelectedObject(null);
    }
  };

  return (
    <View style={styles.section}>
      {/* TEST USER SELECTOR */}
      <Text style={styles.selectorTitle}>SELECT TEST USER</Text>

      <View style={styles.userSelector}>
        {TEST_USERS.map(user => (
          <Pressable
            key={user}
            accessibilityRole="button"
            accessibilityLabel={`Load building for ${user}`}
            accessibilityState={{selected: activeUser === user}}
            onPress={() => changeUser(user)}
            style={[
              styles.userButton,
              activeUser === user && styles.activeUserButton,
            ]}>
            <Text style={styles.userButtonText}>{user.toUpperCase()}</Text>
          </Pressable>
        ))}
      </View>

      {/* CURRENT USER AND MODEL */}
      <View style={styles.modelInfo}>
        <Text style={styles.activeUserText}>Active user: {activeUser}</Text>
        <Text style={styles.modelNameText}>Model: {modelFileName}</Text>
      </View>

      {/* BUILDING HEADER */}
      <View style={styles.headingRow}>
        <View style={styles.headingText}>
          <Text style={styles.heading}>Your building</Text>
          <Text style={styles.subtitle}>Explore your 3D building</Text>
        </View>

        <View style={styles.actions}>
          {(['front', 'top'] as CameraMode[]).map(value => (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityLabel={`${value} camera view`}
              accessibilityState={{
                selected: mode === value,
                disabled: isFloorOpen,
              }}
              disabled={isFloorOpen}
              onPress={() => setMode(value)}
              style={[
                styles.action,
                mode === value && styles.activeAction,
                isFloorOpen && styles.disabledAction,
              ]}>
              <Text style={styles.actionText}>
                {value === 'front' ? 'Front' : 'Top'}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* GOOGLE FILAMENT NATIVE VIEW - DO NOT REMOUNT ON USER SWITCH */}
      <View style={styles.viewerShell}>
        {isFocused ? (
          <NativeHouseRenderer
            modelPath={selectedModelPackUrl}
            style={styles.viewer}
            cameraMode={mode}
            selectedFloor={selectedFloor}
            onFloorSelected={handleFloorSelected}
            onObjectSelected={handleObjectSelected}
          />
        ) : null}
      </View>

      {/* Close floor outside SurfaceView to avoid overlay composition problems. */}
      {isFloorOpen ? (
        <View style={styles.floorOpenRow}>
          <Text style={styles.floorOpenText}>
            Floor {selectedFloor} selected
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close floor and show whole building"
            onPress={closeFloor}
            style={styles.closeFloorButton}>
            <Text style={styles.closeFloorText}>Back to building</Text>
          </Pressable>
        </View>
      ) : null}

      {/* OBJECT / FLOOR SELECTION LABEL */}
      <Text style={styles.currentViewLabel}>
        {isFloorOpen
          ? `FLOOR ${selectedFloor} · OPEN`
          : selectedObject
            ? `${selectedObject.nodeName || selectedObject.assetKey} · SELECTED`
            : 'TAP A FLOOR OR EQUIPMENT ON THE BUILDING'}
      </Text>

      {/* OBJECT INFORMATION */}
      <View style={styles.infoCard}>
        <View style={styles.infoHeader}>
          <Text style={styles.infoTitle}>
            {isFloorOpen
              ? `Floor ${selectedFloor}`
              : selectedObject?.nodeName ||
                selectedObject?.assetKey ||
                'Whole Building'}
          </Text>
          <View style={styles.statusPill}>
            <Text style={styles.statusText}>MODEL TEST</Text>
          </View>
        </View>

        {selectedObject && !isFloorOpen ? (
          <>
            {selectedObject.assetKey ? (
              <Text style={styles.dataHint}>
                Asset key: {selectedObject.assetKey}
              </Text>
            ) : null}

            {selectedObject.nodeName ? (
              <Text style={styles.dataHint}>
                Mesh name: {selectedObject.nodeName}
              </Text>
            ) : null}

            {selectedObject.category ? (
              <Text style={styles.dataHint}>
                Category: {selectedObject.category}
              </Text>
            ) : null}

            <Text style={styles.infoText}>
              This information comes from the native model-selection event.
              Electrical associations are not yet verified.
            </Text>
          </>
        ) : (
          <Text style={styles.infoText}>
            {isFloorOpen
              ? 'Drag to inspect the selected floor. Press Android Back or Back to building to restore the full house.'
              : 'Select a floor or equipment in the 3D building to inspect its model information.'}
          </Text>
        )}

        <Text style={styles.disclaimer}>
          Live electricity readings and device associations will be enabled
          after verified backend integration.
        </Text>
      </View>

      {/* INSTRUCTIONS */}
      <Text style={styles.hint}>
        {isFloorOpen
          ? 'Drag to rotate · Pinch to zoom · Back closes floor'
          : 'Drag to rotate · Pinch to zoom · Tap a floor or equipment'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: 12,
    marginBottom: 12,
  },
  selectorTitle: {
    color: '#98B9A6',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.85,
    marginBottom: 10,
  },
  userSelector: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  userButton: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 9,
    backgroundColor: '#254136',
    borderWidth: 1,
    borderColor: '#36564A',
  },
  activeUserButton: {
    backgroundColor: '#347C57',
    borderColor: '#75DE9C',
  },
  userButtonText: {
    color: '#F0FFF7',
    fontSize: 11,
    fontWeight: '700',
  },
  modelInfo: {
    backgroundColor: '#142A24',
    borderWidth: 1,
    borderColor: '#2C5140',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
    gap: 5,
  },
  activeUserText: {
    color: '#A9E7BC',
    fontSize: 12,
    fontWeight: '700',
  },
  modelNameText: {
    color: '#8CA698',
    fontSize: 11,
  },
  headingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  headingText: {
    flex: 1,
  },
  heading: {
    color: '#D8F3E4',
    fontSize: 16,
    fontWeight: '700',
  },
  subtitle: {
    color: '#91A99B',
    fontSize: 11,
    marginTop: 3,
  },
  actions: {
    flexDirection: 'row',
    gap: 6,
  },
  action: {
    backgroundColor: '#254136',
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  activeAction: {
    backgroundColor: '#347C57',
  },
  disabledAction: {
    opacity: 0.45,
  },
  actionText: {
    color: '#F0FFF7',
    fontSize: 12,
    fontWeight: '700',
  },
  viewerShell: {
    height: 320,
    backgroundColor: '#405059',
    borderRadius: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  viewer: {
    flex: 1,
  },
  floorOpenRow: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  floorOpenText: {
    color: '#A9E7BC',
    fontSize: 12,
    fontWeight: '700',
  },
  closeFloorButton: {
    backgroundColor: '#347C57',
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  closeFloorText: {
    color: '#F0FFF7',
    fontSize: 12,
    fontWeight: '700',
  },
  currentViewLabel: {
    marginTop: 9,
    color: '#A9E7BC',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.65,
  },
  infoCard: {
    backgroundColor: '#142A24',
    borderColor: '#2C5140',
    borderWidth: 1,
    borderRadius: 12,
    marginTop: 12,
    padding: 13,
  },
  infoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  infoTitle: {
    flex: 1,
    color: '#E7FFF0',
    fontSize: 15,
    fontWeight: '700',
  },
  statusPill: {
    backgroundColor: '#375D4C',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  statusText: {
    color: '#D6F8E4',
    fontSize: 9,
    fontWeight: '800',
  },
  infoText: {
    color: '#AFCDB9',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 9,
  },
  dataHint: {
    color: '#8CA698',
    fontSize: 11,
    marginTop: 8,
  },
  disclaimer: {
    color: '#8DA99C',
    fontSize: 10,
    lineHeight: 15,
    marginTop: 12,
  },
  hint: {
    color: '#839D92',
    fontSize: 11,
    marginTop: 11,
  },
});
