import React, {useEffect, useMemo, useRef, useState} from 'react';
import {useIsFocused} from '@react-navigation/native';
import {
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import NativeHouseRenderer from './NativeHouseRenderer';
import type {HouseModelPackLoaded, HouseObjectSelection} from './NativeHouseRenderer';
import {
  getModelPackUrl,
  type TestUserId,
} from '../data/modelPackRegistry';

import {
  parseElectricalNetwork,
  evaluateElectricalNetwork,
  type ElectricalNetwork,
} from '../../three-d-engine/core/electrical/electricalNetwork';
import {stateFromPreset} from '../../three-d-engine/core/electrical/powerState';
import {
  createFlowStatePayload,
  serializeFlowState,
} from '../../three-d-engine/bridge/flowStatePayload';

import {
  applyElectricalUpdate,
  disconnectElectricalSync,
  startElectricalSync,
  type ElectricalSyncSession,
} from '../../three-d-engine/bridge/electricalStateSync';

type CameraMode = 'front' | 'top';
type ExternalTest = Readonly<{session: ElectricalSyncSession; result: string}>;


// Display names are for the test screen only. Simulation presets are read
// dynamically from whichever ModelPack supplies electrical_network.json.
const PRESET_LABELS: Readonly<Record<string, string>> = {
  normal: 'Grid ON',
  grid_off: 'Grid OFF',
  ground_off: 'Ground OFF',
  first_off: 'First OFF',
};

// The six-user TEST registry has fixed model IDs. This mapping belongs to the
// test harness, not the shared engine; it rejects delayed events from a model
// that is no longer selected. A production registry should expose modelId.
const EXPECTED_MODEL_IDS: Readonly<Record<TestUserId, string>> = {
  user1: 'house_001',
  user2: 'house_002',
  user3: 'house_003',
  user4: 'house_004',
  user5: 'house_005',
  user6: 'house_006',
};

type LoadedElectricalNetwork = Readonly<{
  user: TestUserId;
  network: ElectricalNetwork;
}>;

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
  const [flowPreset, setFlowPreset] = useState<string>('normal');
  const [loadedElectrical, setLoadedElectrical] =
    useState<LoadedElectricalNetwork | null>(null);
  const [externalTest, setExternalTest] = useState<ExternalTest | null>(null);
  const streamCounter = useRef(0);

  // Never reuse a previous user's electrical network during a model switch.
  const electricalNetwork =
    loadedElectrical?.user === activeUser ? loadedElectrical.network : null;
  const activeExternal = externalTest?.session.network === electricalNetwork ? externalTest : null;
  const availablePresets = electricalNetwork?.simulationPresets ?? [];
  const selectedPresetId =
    availablePresets.find(preset => preset.id === flowPreset)?.id ??
    availablePresets[0]?.id;

  // The shared engine evaluates the loaded ModelPack's graph, not a fixture.
  const electricalFlow = useMemo(() => {
    if (!isFocused || !electricalNetwork) return null;
    if (activeExternal) return activeExternal.session;
    if (!selectedPresetId) return null;
    const state = stateFromPreset(electricalNetwork, selectedPresetId);
    const snapshot = evaluateElectricalNetwork(electricalNetwork, state);
    return {
      json: serializeFlowState(
        createFlowStatePayload(electricalNetwork, snapshot),
      ),
      activeConnections: snapshot.energizedConnectionIds.size,
    };
  }, [isFocused, electricalNetwork, selectedPresetId, activeExternal]);

  const handleModelPackLoaded = ({
    modelId,
    electricalNetworkJson,
  }: HouseModelPackLoaded) => {
    // Model events are asynchronous; ignore results from a previous selection.
    if (modelId !== EXPECTED_MODEL_IDS[activeUser]) {
      console.warn('[SWYTCHO_ENGINE] Ignoring stale ModelPack event:', modelId);
      return;
    }

    if (!electricalNetworkJson.trim()) {
      setLoadedElectrical(null);
      console.log('[SWYTCHO_ENGINE] ModelPack loaded:', modelId, 'network absent');
      return;
    }

    try {
      const network = parseElectricalNetwork(
        JSON.parse(electricalNetworkJson),
        modelId,
      );
      setExternalTest(null);
      setLoadedElectrical({user: activeUser, network});
      console.log(
        '[SWYTCHO_ENGINE] ModelPack loaded:',
        modelId,
        'connections:',
        network.connections.length,
        'presets:',
        network.simulationPresets.length,
      );
    } catch (error) {
      setLoadedElectrical(null);
      console.warn('[SWYTCHO_ENGINE] Invalid electrical network:', modelId, error);
    }
  };

  // React Navigation may keep Home mounted while another tab is active.
  // Unmount the native SurfaceView on blur and create a fresh ModelViewer on focus.
  // Reset selection to avoid passing a stale floor index into the new viewer.
  useEffect(() => {
    if (!isFocused) {
      setSelectedFloor(-1);
      setSelectedObject(null);
      setExternalTest(null);
      setLoadedElectrical(null);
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
    setExternalTest(null);
    setLoadedElectrical(null);
    setActiveUser(user);
  };

  // This is a local transport simulator, NOT a connection to live meters.
  const startExternalTest = () => {
    if (!electricalNetwork) return;
    const streamId = 'local-test-' + (++streamCounter.current);
    setExternalTest({session: startElectricalSync(electricalNetwork, streamId), result: 'awaiting snapshot'});
  };
  const sendExternalTest = (kind: 'preset' | 'off' | 'replay' | 'wrong-model' | 'wrong-stream' | 'invalid', presetId?: string) => {
    if (!electricalNetwork) return;
    setExternalTest(previous => {
      if (!previous || previous.session.network !== electricalNetwork) return previous;
      const session = previous.session;
      const preset = electricalNetwork.simulationPresets.find(p => p.id === presetId) ?? electricalNetwork.simulationPresets[0];
      const result = applyElectricalUpdate(session, {
        schemaVersion: 1,
        modelId: kind === 'wrong-model' ? electricalNetwork.modelId + ':wrong' : electricalNetwork.modelId,
        streamId: kind === 'wrong-stream' ? session.streamId + ':old' : session.streamId,
        revision: kind === 'replay' ? session.revision : session.revision + 1,
        availableSources: kind === 'invalid' ? [':unknown-source'] : kind === 'off' ? [] : preset?.availableSources ?? [],
        closedSwitches: kind === 'off' ? [] : preset?.closedSwitches ?? [],
      });
      return {session: result.session, result: result.reason};
    });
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

      {/* Show declared simulation presets for ANY ModelPack containing a graph. */}
      {electricalNetwork ? (
        <View style={styles.flowDemo}>
          <Text style={styles.flowDemoTitle}>
            {electricalNetwork.modelId.toUpperCase()} · ELECTRICAL SIMULATION
          </Text>
          <View style={styles.flowPresetRow}>
            {availablePresets.map(preset => {
              const label = PRESET_LABELS[preset.id] ??
                preset.id.replace(/_/g, ' ').toUpperCase();
              return (
                <Pressable
                  key={preset.id}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{selected: !activeExternal && selectedPresetId === preset.id}}
                  onPress={() => {
                    if (activeExternal) sendExternalTest('preset', preset.id);
                    else setFlowPreset(preset.id);
                  }}
                  style={[
                    styles.flowPresetButton,
                    !activeExternal && selectedPresetId === preset.id && styles.flowPresetSelected,
                  ]}>
                  <Text style={styles.flowPresetText}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.flowPresetRow}>
            <Pressable accessibilityRole="button" onPress={startExternalTest} style={styles.flowPresetButton}>
              <Text style={styles.flowPresetText}>NEW TEST STREAM</Text>
            </Pressable>
            {activeExternal ? (
              <Pressable accessibilityRole="button" onPress={() => setExternalTest(null)} style={styles.flowPresetButton}>
                <Text style={styles.flowPresetText}>EXIT STREAM TEST</Text>
              </Pressable>
            ) : null}
          </View>
          {activeExternal ? (
            <>
              <Text style={styles.flowDemoStatus}>
                {`LOCAL STREAM TEST · ${activeExternal.session.status} · revision ${activeExternal.session.revision} · ${activeExternal.result}`}
              </Text>
              <View style={styles.flowPresetRow}>
                {(['off', 'replay', 'wrong-model', 'wrong-stream', 'invalid'] as const).map(kind => (
                  <Pressable key={kind} accessibilityRole="button" onPress={() => sendExternalTest(kind)} style={styles.flowPresetButton}>
                    <Text style={styles.flowPresetText}>{kind.toUpperCase()}</Text>
                  </Pressable>
                ))}
                <Pressable accessibilityRole="button" onPress={() => setExternalTest(previous => previous && ({session: disconnectElectricalSync(previous.session), result: 'transport disconnected'}))} style={styles.flowPresetButton}>
                  <Text style={styles.flowPresetText}>DISCONNECT</Text>
                </Pressable>
              </View>
              <Text style={styles.flowDemoStatus}>Tap a preset above to send a new full snapshot. Disconnected/awaiting means supply unknown.</Text>
            </>
          ) : null}
          <Text style={styles.flowDemoStatus}>
            {electricalFlow
              ? `${electricalFlow.activeConnections} / ${electricalNetwork.connections.length} connections energized · ${activeExternal ? 'local snapshot test' : 'simulation only'}`
              : 'Electrical network loaded · no simulation presets declared'}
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
            flowStateJson={electricalFlow?.json}
            style={styles.viewer}
            cameraMode={mode}
            selectedFloor={selectedFloor}
            onFloorSelected={handleFloorSelected}
            onObjectSelected={handleObjectSelected}
            onModelPackLoaded={handleModelPackLoaded}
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

        {selectedObject && selectedObject.category !== 'floor' ? (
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

            {selectedObject.floor >= 0 ? (
              <Text style={styles.dataHint}>
                Floor ordinal: {selectedObject.floor}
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
