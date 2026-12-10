import {
  ElectricalNetwork,
  ElectricalSnapshot,
  ElectricalState,
} from './electricalNetwork';

/** Create a state from one of the ModelPack's declared simulation presets. */
export function stateFromPreset(network: ElectricalNetwork, presetId: string): ElectricalState {
  const preset = network.simulationPresets.find(p => p.id === presetId);
  if (!preset) throw new Error(`Unknown simulation preset: ${presetId}`);
  return {
    availableSources: new Set(preset.availableSources),
    closedSwitches: new Set(preset.closedSwitches),
  };
}

/** Return a new immutable-in-practice state, leaving the previous state untouched. */
export function setSourceAvailable(state: ElectricalState, sourceId: string, available: boolean): ElectricalState {
  const sources = new Set(state.availableSources);
  if (available) sources.add(sourceId); else sources.delete(sourceId);
  return {availableSources: sources, closedSwitches: new Set(state.closedSwitches)};
}

export function setSwitchClosed(state: ElectricalState, switchId: string, closed: boolean): ElectricalState {
  const switches = new Set(state.closedSwitches);
  if (closed) switches.add(switchId); else switches.delete(switchId);
  return {availableSources: new Set(state.availableSources), closedSwitches: switches};
}

/** Floors modeled as electrical load-group nodes, e.g. ground/first in House 2. */
export function energizedFloorIds(network: ElectricalNetwork, snapshot: ElectricalSnapshot): ReadonlySet<string> {
  return new Set(
    network.nodes
      .filter(n => n.floorId && snapshot.energizedNodeIds.has(n.id))
      .map(n => n.floorId as string),
  );
}
