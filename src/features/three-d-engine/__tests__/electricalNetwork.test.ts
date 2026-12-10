import {
  evaluateElectricalNetwork,
  getConnectionRoute,
  parseElectricalNetwork,
} from '../core/electrical/electricalNetwork';
import {energizedFloorIds, setSourceAvailable, setSwitchClosed, stateFromPreset} from '../core/electrical/powerState';
import {buildCableRenderStates} from '../core/electrical/flowAppearance';

// Extracted unchanged from the actual house_002_visible_wires.modelpack.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fixture: unknown = require('./fixtures/house_002_electrical_network.json');
const network = parseElectricalNetwork(fixture, 'house_002');

describe('House 2: cross-platform electrical network', () => {
  it('parses the actual schema and paths', () => {
    expect(network.anchors).toHaveLength(11);
    expect(network.connections).toHaveLength(10);
    expect(getConnectionRoute(network, 'ground_floor_branch')).toHaveLength(2);
  });

  test.each([
    ['normal', 6, ['ground', 'first']],
    ['grid_off', 0, []],
    ['ground_off', 5, ['first']],
    ['first_off', 5, ['ground']],
  ])('%s: expected energized connections and floors', (presetId, count, floors) => {
    const state = stateFromPreset(network, presetId as string);
    const snapshot = evaluateElectricalNetwork(network, state);
    const preset = network.simulationPresets.find(p => p.id === presetId)!;
    expect(snapshot.energizedConnectionIds.size).toBe(count);
    expect([...snapshot.energizedConnectionIds].sort()).toEqual([...preset.expectedEnergizedEdges!].sort());
    expect([...energizedFloorIds(network, snapshot)].sort()).toEqual([...floors as string[]].sort());
    const render = buildCableRenderStates(network, snapshot);
    expect(render.filter(c => c.energized)).toHaveLength(count as number);
    expect(render.filter(c => !c.energized).every(c => c.pulseSpeed === 0)).toBe(true);
  });

  it('switching off one floor leaves the other floor supplied', () => {
    const original = stateFromPreset(network, 'normal');
    const updated = setSwitchClosed(original, 'breaker_ground', false);
    expect(original.closedSwitches.has('breaker_ground')).toBe(true);
    const snapshot = evaluateElectricalNetwork(network, updated);
    expect(snapshot.energizedConnectionIds.has('ground_floor_branch')).toBe(false);
    expect(snapshot.energizedConnectionIds.has('first_floor_branch')).toBe(true);
  });

  it('grid loss stops every grid-fed pulse when no alternate source is enabled', () => {
    const updated = setSourceAvailable(stateFromPreset(network, 'normal'), 'grid', false);
    const render = buildCableRenderStates(network, evaluateElectricalNetwork(network, updated));
    expect(render.every(r => !r.energized && r.pulseSpeed === 0)).toBe(true);
  });

  it('alternate solar source does not backfeed the grid in the directed demo graph', () => {
    const state = {availableSources: new Set(['solar']), closedSwitches: new Set(['solar_inverter', 'breaker_ground'])};
    const snapshot = evaluateElectricalNetwork(network, state);
    expect(snapshot.energizedConnectionIds.has('solar_feed')).toBe(true);
    expect(snapshot.energizedConnectionIds.has('ground_floor_branch')).toBe(true);
    expect(snapshot.energizedConnectionIds.has('grid_to_meter')).toBe(false);
  });

  it('rejects a mismatched ModelPack', () => {
    expect(() => parseElectricalNetwork(fixture, 'house_001')).toThrow(/Model mismatch/);
  });
});
