import React, {useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState} from 'react';
import type {StyleProp, ViewStyle} from 'react-native';
import NativeBuilding from '../../../specs/SWYTCHONativeHouseNativeComponent';
import {parseElectricalNetwork} from './electricalNetwork';
import {describeBuilding, resolvePower, type Building, type BuildingInfo, type Equipment, type MeterState, type Power} from './power';
export {describeBuilding, resolvePower} from './power';
export {parseElectricalNetwork} from './electricalNetwork';
export type {BuildingInfo, Building, Floor, Control, Equipment, MeterState, Power} from './power';

export type BuildingViewerHandle = {
  /** Return to the authored camera and show the whole building. */
  reset(): void;
  /** Top view is available from the overview. */
  top(): boolean;
  openFloor(id: string): boolean;
  /** These methods affect local simulation only. */
  toggleMeter(id: string): boolean;
  allOff(): void;
};
export type BuildingViewerProps = {
  ref?: React.Ref<BuildingViewerHandle>;
  source: string;
  height?: number;
  style?: StyleProp<ViewStyle>;
  /** Omit for a local simulation. Supply immutable full snapshots for live data. */
  meterState?: MeterState;
  onReady?: (info: BuildingInfo) => void;
  onFloorChange?: (floorId: string | null) => void;
  onEquipmentPress?: (equipment: Equipment) => void;
  onMeterPress?: (id: string, currentlyActive: boolean) => void;
  onPowerChange?: (power: Power) => void;
  onError?: (reason: string) => void;
};

// A different ModelPack URL starts a new native scene and local simulation.
export function BuildingViewer(props: BuildingViewerProps) {
  return <Session key={props.source} {...props} />;
}
export {BuildingViewer as ModelPackRenderer};
export default BuildingViewer;

function Session({
  ref, source, style, height = 340, meterState, onReady, onFloorChange,
  onEquipmentPress, onMeterPress, onPowerChange, onError,
}: BuildingViewerProps) {
  const [building, setBuilding] = useState<Building | null>(null);
  const [floor, setFloor] = useState(-1);
  const [mode, setMode] = useState<'front' | 'top'>('front');
  const [resetKey, setResetKey] = useState(0);
  const [sim, setSim] = useState<string[]>([]);
  const local = meterState === undefined;
  useEffect(() => { setSim([]); }, [local]);
  const power = useMemo(() => building ? resolvePower(building, meterState ?? {
    modelId: building.modelId, activeMeterIds: sim,
  }, local, floor) : null, [building, meterState, sim, local, floor]);
  const notify = useRef(onPowerChange);
  useEffect(() => { notify.current = onPowerChange; }, [onPowerChange]);
  useEffect(() => { if (power) notify.current?.(power); }, [power]);
  const reset = useCallback(() => {
    setFloor(-1);
    setMode('front');
    setResetKey(k => (k + 1) % 2147483647);
    onFloorChange?.(null);
  }, [onFloorChange]);
  const select = (ordinal: number) => {
    const next = building?.floors.find(f => f.ordinal === ordinal);
    if (ordinal >= 0 && !next) return false;
    setFloor(next?.ordinal ?? -1);
    if (!next) setMode('front');
    onFloorChange?.(next?.id ?? null);
    return true;
  };
  const toggle = (id: string) => {
    if (!local || !building?.meters.some(m => m.id === id)) return false;
    setSim(previous => previous.includes(id) ? previous.filter(x => x !== id) : [...previous, id]);
    return true;
  };
  useImperativeHandle(ref, () => ({
    reset,
    top() {
      if (floor >= 0) return false;
      setMode('top');
      return true;
    },
    openFloor(id: string) {
      const level = building?.floors.find(f => f.id === id);
      return !!level && select(level.ordinal);
    },
    toggleMeter: toggle,
    allOff() { if (local) setSim([]); },
  }));
  function load(id: string, data: string) {
    let next: Building;
    try {
      const raw = JSON.parse(data);
      if (raw.loadError) throw new Error(raw.loadError);
      next = describeBuilding(id, raw.buildingView,
        raw.schemaVersion === undefined ? undefined : parseElectricalNetwork(raw, id));
    } catch (error) {
      setBuilding(null);
      setSim([]);
      onError?.(String(error));
      return;
    }
    setBuilding(next);
    onReady?.({modelId: id, floors: next.floors, meters: next.meters,
      equipment: next.equipment, warnings: next.warnings});
  }
  return (
    <NativeBuilding
      style={[{height}, style]}
      cameraMode={mode}
      selectedFloor={floor}
      cameraResetKey={resetKey}
      modelPath={source}
      flowStateJson={power?.payload ?? ''}
      onModelPackLoaded={({nativeEvent: e}) => load(e.modelId, e.electricalNetworkJson)}
      onFloorSelected={({nativeEvent: e}) => { select(e.floor); }}
      onObjectSelected={({nativeEvent: e}) => {
        const item = building?.equipment.find(o => o.assetKey === e.assetKey);
        if (!item) return;
        onEquipmentPress?.(item);
        const meter = item.meterId;
        if (!meter || !building) return;
        const active = meterState
          ? meterState.modelId === building.modelId && meterState.activeMeterIds.includes(meter)
          : sim.includes(meter);
        toggle(meter);
        onMeterPress?.(meter, active);
      }}
    />
  );
}
