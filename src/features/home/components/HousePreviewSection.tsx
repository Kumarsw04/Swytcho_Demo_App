import React, {useEffect, useMemo, useState} from 'react';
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

// Temporary House 2 fixture for bridge verification. In production, load the
// electrical_network.json supplied by the selected ModelPack instead.
import house2ElectricalJson from '../../three-d-engine/core/electrical/fixtures/house_002_electrical_network.json';
import {
  parseElectricalNetwork,
  evaluateElectricalNetwork,
} from '../../three-d-engine/core/electrical/electricalNetwork';
import {stateFromPreset} from '../../three-d-engine/core/electrical/powerState';
import {
  createFlowStatePayload,
  serializeFlowState,
} from '../../three-d-engine/bridge/flowStatePayload';

type CameraMode = 'front' | 'top';

type FlowPresetId = 'normal' | 'grid_off' | 'ground_off' | 'first_off';
const FLOW_PRESETS: ReadonlyArray<{id: FlowPresetId; label: string}> = [
  {id: 'normal', label: 'Grid ON'},
  {id: 'grid_off', label: 'Grid OFF'},
  {id: 'ground_off', label: 'Ground OFF'},
  {id: 'first_off', label: 'First OFF'},
];

const HOUSE2_NETWORK = parseElectricalNetwork(house2ElectricalJson, 'house_002');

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
  const [flowPreset, setFlowPreset] = useState<FlowPresetId>('normal');

  // Only House 2 has a verified test electrical graph today. Derive the
  // native payload from shared TypeScript; never calculate it in the UI.
  const house2Flow = useMemo(() => {
    if (activeUser !== 'user2') return null;
    const state = stateFromPreset(HOUSE2_NETWORK, flowPreset);
    const snapshot = evaluateElectricalNetwork(HOUSE2_NETWORK, state);
    return {
      json: serializeFlowState(createFlowStatePayload(HOUSE2_NETWORK, snapshot)),
      activeConnections: snapshot.energizedConnectionIds.size,
    };
  }, [activeUser, flowPreset]);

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
    setFlowPreset('normal');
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

      {/* House 2 only: temporary controls for the shared electrical bridge. */}
      {activeUser === 'user2' && house2Flow ? (
        <View style={styles.flowDemo}>
          <Text style={styles.flowDemoTitle}>HOUSE 2 · ELECTRICAL SIMULATION</Text>
          <View style={styles.flowPresetRow}>
            {FLOW_PRESETS.map(preset => (
              <Pressable
                key={preset.id}
                accessibilityRole="button"
                accessibilityLabel={preset.label}
                accessibilityState={{selected: flowPreset === preset.id}}
                onPress={() => setFlowPreset(preset.id)}
                style={[
                  styles.flowPresetButton,
                  flowPreset === preset.id && styles.flowPresetSelected,
                ]}>
                <Text style={styles.flowPresetText}>{preset.label}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.flowDemoStatus}>
            {house2Flow.activeConnections} / {HOUSE2_NETWORK.connections.length} connections energized · simulation only
          </Text>
        </View>
      ) : null}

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
            flowStateJson={house2Flow?.json}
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
  flowDemo: {
    marginBottom: 12,
    padding: 12,
    backgroundColor: '#142A24',
    borderWidth: 1,
    borderColor: '#2C5140',
    borderRadius: 10,
  },
  flowDemoTitle: {
    color: '#A9E7BC',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 9,
  },
  flowPresetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  flowPresetButton: {
    backgroundColor: '#254136',
    borderColor: '#36564A',
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  flowPresetSelected: {
    backgroundColor: '#347C57',
    borderColor: '#75DE9C',
  },
  flowPresetText: {
    color: '#F0FFF7',
    fontSize: 11,
    fontWeight: '700',
  },
  flowDemoStatus: {
    color: '#AFCDB9',
    fontSize: 11,
    marginTop: 9,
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
