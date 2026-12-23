import PhaseOneTest from './PhaseOneTest';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useIsFocused} from '@react-navigation/native';
import {
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import NativeHouseRenderer from './NativeHouseRenderer';
import type {HomeInventory} from '../../three-d-engine/core/universal/homeEngine';
import UniversalHomeViewer, {type HomeViewerProps} from './UniversalHomeViewer';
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
  findAppliance,
  parseApplianceCatalog,
  parseApplianceInventory,
} from '../../three-d-engine/core/appliances/applianceCatalogCore';
import type {PlacementPlan} from '../../three-d-engine/core/placement/appliancePlacementCore';
import type {ApplianceInstance} from '../../three-d-engine/core/appliances/applianceCatalogCore';
import {
  createRuntimePlacementRequest,
  MAX_RUNTIME_APPLIANCES,
} from '../../three-d-engine/core/placement/runtimePlacementCore';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const RUNTIME_CONTEXT = require('../data/flatRuntimeContext.json') as Parameters<typeof createRuntimePlacementRequest>[1];
const RUNTIME_FLOORS = RUNTIME_CONTEXT.context.floors;


// The catalogue is independent of React Native, buildings and test users.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const APPLIANCE_CATALOG = parseApplianceCatalog(require('../../three-d-engine/core/appliances/applianceCatalog.json'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const FLAT_INVENTORY = parseApplianceInventory(require('../data/flatDemoInventory.json'), APPLIANCE_CATALOG, 'house_007', ['ground', 'first', 'second']);

// The supplied variant and its plan are prepared together by the offline composer.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const FLAT_PLACEMENT_PLAN = require('../data/flatDemoPlacementPlan.json') as PlacementPlan & {variantModelId: string};

type CameraMode = 'front' | 'top';
type PreviewId = `appliance:${string}`;
type TestModelId = TestUserId | PreviewId;
const isPreview = (id: TestModelId): id is PreviewId => id.startsWith('appliance:');
function previewAppliance(id: PreviewId) {
  return findAppliance(APPLIANCE_CATALOG, id.slice('appliance:'.length));
}

function getSelectedModelPath(id: TestModelId): string {
  return isPreview(id)
    ? `asset:v20-appliances/${previewAppliance(id).modelPackFile}`
    : getModelPackUrl(id);
}

function getModelLabel(id: TestModelId): string {
  if (id === 'user7') return 'FLAT DEMO';
  if (id === 'user8') return 'PLACED DEMO';
  if (id === 'user9') return 'CUSTOM DEMO';
  if (isPreview(id)) return previewAppliance(id).label;
  return id.toUpperCase();
}

// Display names are for the test screen only. Simulation presets are read
// dynamically from whichever ModelPack supplies electrical_network.json.
const PRESET_LABELS: Readonly<Record<string, string>> = {
  normal: 'Grid ON',
  grid_off: 'Grid OFF',
  ground_off: 'Ground OFF',
  first_off: 'First OFF',
};

// The test registry has fixed model IDs. This mapping belongs to the
// test harness, not the shared engine; it rejects delayed events from a model
// that is no longer selected. A production registry should expose modelId.
const EXPECTED_MODEL_IDS: Readonly<Record<TestUserId, string>> = {
  user1: 'house_001',
  user2: 'house_002',
  user3: 'house_003',
  user4: 'house_004',
  user5: 'house_005',
  user6: 'house_006',
  user7: 'house_007',
  user8: FLAT_PLACEMENT_PLAN.variantModelId,
  user9: 'house_007_runtime_0',
  user10: 'house_007',
};
function getExpectedModelId(id: TestModelId): string {
  return isPreview(id) ? previewAppliance(id).modelId : EXPECTED_MODEL_IDS[id];
}

type LoadedElectricalNetwork = Readonly<{
  user: TestModelId;
  network: ElectricalNetwork;
}>;

const TEST_USERS: TestModelId[] = [
  'user1',
  'user2',
  'user3',
  'user4',
  'user5',
  'user6',
];
if (Platform.OS === 'android') {
  TEST_USERS.push('user7', 'user8', 'user9', ...APPLIANCE_CATALOG.appliances.map(a => `appliance:${a.id}` as const));
}

/**
 * ModelPack test viewer using the universal native floor renderer.
 * - The native view stays mounted when the selected user changes.
 * - Native floor taps update selectedFloor via onFloorSelected.
 * - Android Back closes an open floor instead of exiting the application.
 */
export default function HousePreviewSection({home}: {home?: HomeViewerProps} = {}) {
  const focused = useIsFocused();
  if (home) return focused ? <UniversalHomeViewer {...home}/> : null;
  return <PhaseOneTest/>;
}
function DemoSelector() {
  const isFocused = useIsFocused();
  const [demoInventory, setDemoInventory] = useState<HomeInventory>();
  // Only the MY HOME test button opts into this fixture. An intentionally
  // empty inventory stays empty until the tester requests the sample again.
  const sample = FLAT_INVENTORY.buildingModelId === EXPECTED_MODEL_IDS.user10
    ? FLAT_INVENTORY
    : undefined;
  const [setup, setSetup] = useState(false);
  const [activeUser, setActiveUser] = useState<TestModelId>('user1');
  const [mode, setMode] = useState<CameraMode>('front');
  const [selectedFloor, setSelectedFloor] = useState(-1);
  const [cameraResetKey, setCameraResetKey] = useState(0);
  const [selectedObject, setSelectedObject] =
    useState<HouseObjectSelection | null>(null);
  const [flowPreset, setFlowPreset] = useState<string>('normal');
  const [loadedModelId, setLoadedModelId] = useState<string | null>(null);
  const [loadedElectrical, setLoadedElectrical] =
    useState<LoadedElectricalNetwork | null>(null);

  const isRuntimeDemo = activeUser === 'user9';
  const nextInstance = useRef(0);
  const [draft, setDraft] = useState<ApplianceInstance[]>([]);
  const [draftFloor, setDraftFloor] = useState<string | null>('ground');
  const [committed, setCommitted] = useState<{revision: number; appliances: ApplianceInstance[]}>({
    revision: 0, appliances: [],
  });
  const [gridOn, setGridOn] = useState(true);
  const [applianceOn, setApplianceOn] = useState<ReadonlySet<string>>(new Set<string>());
  const runtime = useMemo(() => createRuntimePlacementRequest(
    getModelPackUrl('user9'),
    RUNTIME_CONTEXT,
    APPLIANCE_CATALOG,
    parseApplianceInventory({
      schemaVersion: 1, buildingModelId: RUNTIME_CONTEXT.context.modelId,
      appliances: committed.appliances,
    }, APPLIANCE_CATALOG, RUNTIME_CONTEXT.context.modelId, RUNTIME_FLOORS.map(f => f.id)),
    committed.revision,
  ), [committed]);
  const runtimeLoaded = isRuntimeDemo && loadedModelId === runtime.modelId;
  const draftChanged = JSON.stringify(draft) !== JSON.stringify(committed.appliances);
  const addAppliance = (applianceId: string) => {
    if (draft.length >= MAX_RUNTIME_APPLIANCES) return;
    const instanceId = 'input_' + (++nextInstance.current);
    setDraft(previous => previous.length < MAX_RUNTIME_APPLIANCES
      ? [...previous, {instanceId, applianceId, floorId: draftFloor}] : previous);
  };
  const applyInventory = () => {
    if (!draftChanged) return;
    setLoadedModelId(null);
    setLoadedElectrical(null);
    setSelectedFloor(-1);
    setSelectedObject(null);
    setMode('front');
    setCameraResetKey(previous => (previous + 1) % 2147483647);
    const previouslyApplied = new Set(committed.appliances.map(item => item.instanceId));
    setApplianceOn(previous => new Set(draft.filter(item =>
      !previouslyApplied.has(item.instanceId) || previous.has(item.instanceId),
    ).map(item => item.instanceId)));
    setCommitted(previous => ({revision: previous.revision + 1, appliances: [...draft]}));
  };
  const toggleAppliance = (instanceId: string) => {
    setApplianceOn(previous => {
      const next = new Set(previous);
      if (next.has(instanceId)) next.delete(instanceId);
      else next.add(instanceId);
      return next;
    });
  };

  // Never reuse a previous user's electrical network during a model switch.
  const electricalNetwork =
    loadedElectrical?.user === activeUser ? loadedElectrical.network : null;
  const availablePresets = electricalNetwork?.simulationPresets ?? [];
  const selectedPresetId =
    availablePresets.find(preset => preset.id === flowPreset)?.id ??
    availablePresets[0]?.id;

  // The shared engine evaluates the loaded ModelPack's graph, not a fixture.
  const electricalFlow = useMemo(() => {
    if (!isFocused || !electricalNetwork) return null;
    if (!isRuntimeDemo && !selectedPresetId) return null;
    const state = isRuntimeDemo ? {
      availableSources: new Set(gridOn
        ? electricalNetwork.nodes.filter(n => n.kind === 'supply').map(n => n.id) : []),
      closedSwitches: new Set(electricalNetwork.connections.flatMap(c =>
        c.switchId && applianceOn.has(c.switchId) ? [c.switchId] : [])),
    } : stateFromPreset(electricalNetwork, selectedPresetId!);
    const snapshot = evaluateElectricalNetwork(electricalNetwork, state);
    return {
      json: serializeFlowState(
        createFlowStatePayload(electricalNetwork, snapshot),
      ),
      activeConnections: snapshot.energizedConnectionIds.size,
    };
  }, [isFocused, electricalNetwork, selectedPresetId, isRuntimeDemo, gridOn, applianceOn]);

  const handleModelPackLoaded = ({
    modelId,
    electricalNetworkJson,
  }: HouseModelPackLoaded) => {
    // Model events are asynchronous; ignore results from a previous selection.
    if (modelId !== (isRuntimeDemo ? runtime.modelId : getExpectedModelId(activeUser))) {
      console.warn('[SWYTCHO_ENGINE] Ignoring stale ModelPack event:', modelId);
      return;
    }

    setLoadedModelId(modelId);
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
      setLoadedModelId(null);
      setLoadedElectrical(null);
    }
  }, [isFocused]);

  const isFloorOpen = selectedFloor >= 0;
  const selectedModelPackUrl = isRuntimeDemo ? runtime.modelPath : getSelectedModelPath(activeUser);
  const geometryOnly = isPreview(activeUser);
  const appliancePreview = isPreview(activeUser) ? previewAppliance(activeUser) : null;
  const isFlatDemo = activeUser === 'user7';
  const flatLoaded = isFlatDemo && loadedModelId === 'house_007';
  const isPlacementDemo = activeUser === 'user8';
  const placementLoaded = isPlacementDemo && loadedModelId === FLAT_PLACEMENT_PLAN.variantModelId;
  const modelFileName = (isRuntimeDemo ? getModelPackUrl('user9') : selectedModelPackUrl).split('?')[0].split('/').pop() ?? '';

  const closeFloor = useCallback(() => {
    setSelectedFloor(-1);
    setSelectedObject(null);
    setMode('front');
    // Also reset if an overview equipment is selected (floor is already -1).
    setCameraResetKey(previous => (previous + 1) % 2147483647);
  }, []);

  // Consume Android Back only while inspecting a floor or equipment.
  const canReturnToBuilding = isFloorOpen || selectedObject !== null;
  useEffect(() => {
    if (setup || !isFocused || !canReturnToBuilding) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeFloor();
      return true;
    });
    return () => subscription.remove();
  }, [setup, isFocused, canReturnToBuilding, closeFloor]);

  const changeUser = (user: TestModelId) => {
    setSetup(false);
    if (!setup && user === activeUser) {
      return;
    }

    // Clear the previous building's interaction state before switching.
    setSelectedFloor(-1);
    setSelectedObject(null);
    setMode('front');
    setFlowPreset('normal');
    setLoadedModelId(null);
    setLoadedElectrical(null);
    setActiveUser(user);
  };

  const handleFloorSelected = (floor: number) => {
    setSelectedFloor(floor);
    setSelectedObject(null);
    if (floor < 0) setMode('front');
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
        <Pressable accessibilityRole="button" accessibilityState={{selected:setup}}
          style={[styles.userButton, setup && styles.activeUserButton]} onPress={()=>{
            if(setup)return;
            setSelectedObject(null);setSelectedFloor(-1);setLoadedElectrical(null);setLoadedModelId(null);
            setSetup(true);
          }}>
          <Text style={styles.userButtonText}>MY HOME</Text>
        </Pressable>
        {TEST_USERS.map(user => (
          <Pressable
            key={user}
            accessibilityRole="button"
            accessibilityLabel={`Load ${getModelLabel(user)}`}
            accessibilityState={{selected: !setup && activeUser === user}}
            onPress={() => changeUser(user)}
            style={[
              styles.userButton,
              !setup && activeUser === user && styles.activeUserButton,
            ]}>
            <Text style={styles.userButtonText}>{getModelLabel(user)}</Text>
          </Pressable>
        ))}
      </View>

      {setup ? (isFocused ? (
        <UniversalHomeViewer
          modelId={EXPECTED_MODEL_IDS.user10}
          modelUrl={getModelPackUrl('user10')}
          inventory={demoInventory ?? sample}
          onInventoryChange={setDemoInventory}
          onLoadSample={sample ? () => setDemoInventory(sample) : undefined}
        />
      ) : null) : <>
      {/* CURRENT USER AND MODEL */}
      <View style={styles.modelInfo}>
        <Text style={styles.activeUserText}>Active user: {activeUser}</Text>
        <Text style={styles.modelNameText}>Model: {modelFileName}</Text>
        {isRuntimeDemo ? (
          <Text style={styles.modelNameText}>
            {runtimeLoaded ? 'Runtime inventory loaded' : 'Loading runtime inventory…'} · {runtimeLoaded ? runtime.plan.placements.length : 0} installed
          </Text>
        ) : isPlacementDemo ? (
          <>
            <Text style={styles.modelNameText}>
              {placementLoaded ? 'Composed placement preview loaded' : 'Waiting for composed ModelPack'}
            </Text>
            {placementLoaded ? (
              <>
                <Text style={styles.modelNameText}>
                  {FLAT_PLACEMENT_PLAN.placements.length} placed · {FLAT_PLACEMENT_PLAN.unplaced.length} unplaced · demo scale
                </Text>
                {FLAT_PLACEMENT_PLAN.placements.map(p => (
                  <Text key={p.instanceId} style={styles.modelNameText}>
                    {findAppliance(APPLIANCE_CATALOG, p.applianceId).displayName} · {p.floorId} · Visual only
                  </Text>
                ))}
                <Text style={styles.modelNameText}>Electrical connections not activated</Text>
              </>
            ) : null}
          </>
        ) : isFlatDemo ? (
          <Text style={styles.modelNameText}>
            {flatLoaded
              ? 'Supabase ModelPack loaded · placement and electrical circuits not activated'
              : 'Waiting for Supabase ModelPack · previous model may still be visible'}
          </Text>
        ) : appliancePreview ? (
          <>
            <Text style={styles.modelNameText}>
              {loadedModelId === appliancePreview.modelId ? 'Catalogue asset loaded' : 'Loading catalogue asset'} · {appliancePreview.displayName}
            </Text>
            <Text style={styles.modelNameText}>
              {appliancePreview.dimensionsMeters.width.toFixed(2)} × {appliancePreview.dimensionsMeters.height.toFixed(2)} × {appliancePreview.dimensionsMeters.depth.toFixed(2)} m · {appliancePreview.dimensionStatus === 'verified' ? 'Verified size' : 'Demo size'}
            </Text>
            <Text style={styles.modelNameText}>Wall mount · placement not enabled</Text>
          </>
        ) : null}
        {isFlatDemo ? (
          <>
            <Text style={[styles.activeUserText, {marginTop: 8}]}>Sample appliance inventory</Text>
            {FLAT_INVENTORY.appliances.map(instance => (
              <Text key={instance.instanceId} style={styles.modelNameText}>
                {findAppliance(APPLIANCE_CATALOG, instance.applianceId).displayName} · {instance.floorId ?? 'Auto floor'} · Not placed
              </Text>
            ))}
          </>
        ) : null}
      </View>

      {isRuntimeDemo ? (
        <View style={styles.flowDemo}>
          <Text style={styles.flowDemoTitle}>YOUR APPLIANCES</Text>
          <Text style={styles.modelNameText}>Choose a floor and add appliances.</Text>
          <View style={styles.flowPresetRow}>
            {[null, ...RUNTIME_FLOORS.map(f => f.id)].map(floor => (
              <Pressable key={floor ?? 'auto'} accessibilityRole="button"
                accessibilityState={{selected: floor === draftFloor}}
                onPress={() => setDraftFloor(floor)}
                style={[styles.flowPresetButton, floor === draftFloor && styles.flowPresetSelected]}>
                <Text style={styles.flowPresetText}>{floor?.toUpperCase() ?? 'AUTO'}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.flowPresetRow}>
            {APPLIANCE_CATALOG.appliances.map(a => (
              <Pressable key={a.id} accessibilityRole="button" disabled={draft.length >= MAX_RUNTIME_APPLIANCES}
                onPress={() => addAppliance(a.id)} style={styles.flowPresetButton}>
                <Text style={styles.flowPresetText}>+ {a.label}</Text>
              </Pressable>
            ))}
          </View>
          {draft.map(item => (
            <View key={item.instanceId} style={styles.runtimeRow}>
              <Text style={[styles.modelNameText, {flex: 1}]}>
                {findAppliance(APPLIANCE_CATALOG, item.applianceId).label} · {item.floorId ?? 'AUTO'}
              </Text>
              <Pressable accessibilityRole="button"
                onPress={() => setDraft(previous => previous.filter(a => a.instanceId !== item.instanceId))}
                style={styles.flowPresetButton}>
                <Text style={styles.flowPresetText}>Remove</Text>
              </Pressable>
            </View>
          ))}
          <Pressable accessibilityRole="button" accessibilityState={{disabled: !draftChanged}}
            disabled={!draftChanged} onPress={applyInventory}
            style={[styles.flowPresetButton, draftChanged && styles.flowPresetSelected, {marginTop: 8}]}>
            <Text style={styles.flowPresetText}>{draftChanged ? 'APPLY INVENTORY' : 'Inventory applied'} · {draft.length}/{MAX_RUNTIME_APPLIANCES}</Text>
          </Pressable>
          {runtimeLoaded ? (
            <>
              <Text style={[styles.flowDemoTitle, {marginTop: 12}]}>SIMULATED BRANCH FLOW</Text>
              <Text style={styles.modelNameText}>Inferred CAD paths · not verified mains wiring</Text>
              <Pressable accessibilityRole="button" onPress={() => setGridOn(previous => !previous)}
                style={[styles.flowPresetButton, gridOn && styles.flowPresetSelected]}>
                <Text style={styles.flowPresetText}>Demo supply {gridOn ? 'ON' : 'OFF'}</Text>
              </Pressable>
              {runtime.plan.placements.map(p => (
                <View key={p.instanceId} style={styles.runtimeRow}>
                  <Text style={[styles.modelNameText, {flex: 1}]}>
                    {findAppliance(APPLIANCE_CATALOG, p.applianceId).label} · {p.floorId}
                  </Text>
                  <Pressable accessibilityRole="button" onPress={() => {
                    setSelectedObject(null);
                    setSelectedFloor(p.floorOrdinal);
                  }} style={styles.flowPresetButton}>
                    <Text style={styles.flowPresetText}>View floor</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={() => toggleAppliance(p.instanceId)}
                    style={[styles.flowPresetButton, applianceOn.has(p.instanceId) && styles.flowPresetSelected]}>
                    <Text style={styles.flowPresetText}>{applianceOn.has(p.instanceId) ? 'ON' : 'OFF'}</Text>
                  </Pressable>
                </View>
              ))}
              {runtime.plan.unplaced.map(p => (
                <Text key={p.instanceId} style={styles.modelNameText}>
                  {findAppliance(APPLIANCE_CATALOG, p.applianceId).label} · no suitable point: {p.reason}
                </Text>
              ))}
              <Text style={styles.flowDemoStatus}>
                {electricalNetwork ? `${electricalFlow?.activeConnections ?? 0}/${runtime.plan.placements.length} simulated branches active` : 'Simulated branch graph unavailable'}
              </Text>
            </>
          ) : null}
        </View>
      ) : null}

      {/* Show declared simulation presets for ANY ModelPack containing a graph. */}
      {electricalNetwork && !isRuntimeDemo ? (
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
                  accessibilityState={{selected: selectedPresetId === preset.id}}
                  onPress={() => setFlowPreset(preset.id)}
                  style={[
                    styles.flowPresetButton,
                    selectedPresetId === preset.id && styles.flowPresetSelected,
                  ]}>
                  <Text style={styles.flowPresetText}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.flowDemoStatus}>
            {electricalFlow
              ? `${electricalFlow.activeConnections} / ${electricalNetwork.connections.length} connections energized · simulation only`
              : 'Electrical network loaded · no simulation presets declared'}
          </Text>
        </View>
      ) : null}

      {/* BUILDING HEADER */}
      <View style={styles.headingRow}>
        <View style={styles.headingText}>
          <Text style={styles.heading}>{appliancePreview?.displayName ?? 'Your building'}</Text>
          <Text style={styles.subtitle}>{appliancePreview ? 'Reusable appliance preview' : 'Explore your 3D building'}</Text>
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
              onPress={() => value === 'front' ? closeFloor() : setMode(value)}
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
            cameraResetKey={cameraResetKey}
            onFloorSelected={handleFloorSelected}
            onObjectSelected={handleObjectSelected}
            onModelPackLoaded={handleModelPackLoaded}
          />
        ) : null}
      </View>

      {/* Reset the native camera without remounting the viewer. */}
      {canReturnToBuilding ? (
        <View style={styles.floorOpenRow}>
          <Text style={styles.floorOpenText}>
            {isFloorOpen ? `Floor ${selectedFloor} selected` : 'Equipment selected'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Return to original building view"
            onPress={closeFloor}
            style={styles.closeFloorButton}>
            <Text style={styles.closeFloorText}>Back to building</Text>
          </Pressable>
        </View>
      ) : null}

      {/* OBJECT / FLOOR SELECTION LABEL */}
      <Text style={styles.currentViewLabel}>
        {geometryOnly
          ? 'CATALOGUE PREVIEW · ROTATE AND ZOOM'
          : isFloorOpen
          ? `FLOOR ${selectedFloor} · OPEN`
          : selectedObject
            ? `${selectedObject.nodeName || selectedObject.assetKey} · SELECTED`
            : isFlatDemo || isPlacementDemo || isRuntimeDemo
              ? 'SELECT A FLOOR ON THE BUILDING'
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
                appliancePreview?.displayName ||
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
              : geometryOnly
                ? 'Preview the standardized appliance. Its wall-mount frame and size are defined in the catalogue.'
                : isPlacementDemo
                  ? 'Select Ground or First to inspect the automatically composed appliance preview. No live electrical connections are assigned.'
                  : isFlatDemo
                    ? 'The sample inventory is loaded from JSON. Select a floor to inspect the building; appliance placement and electrical flow are not enabled yet.'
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
          : geometryOnly
            ? 'Drag to rotate · Pinch to zoom'
            : isFlatDemo || isPlacementDemo
              ? 'Drag to rotate · Pinch to zoom · Select a floor'
              : 'Drag to rotate · Pinch to zoom · Tap a floor or equipment'}
      </Text>
      </>}
    </View>
  );
}

const styles = StyleSheet.create({
  runtimeRow: {flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4},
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
