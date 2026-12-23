/**
 * SWYTCHO shared electrical-network core (schema v1).
 * Platform-independent: no React Native, Android, iOS, or Filament imports.
 *
 * IMPORTANT: "energized" means graph-reachable from an available source under
 * the declared switch settings. It does NOT imply measured current or verified
 * physical wiring. Only use this graph for simulation or confirmed topology.
 */
export type Point3 = readonly [number, number, number];

export type ElectricalAnchor = Readonly<{
  id: string;
  gltfNodeName: string;
  position: Point3;
}>;
export type ElectricalNode = Readonly<{
  id: string;
  kind: string;
  anchor: string;
  floorId?: string;
}>;
export type ElectricalConnection = Readonly<{
  id: string;
  from: string;
  to: string;
  anchorPath: readonly string[];
  switchId?: string;
  sourceId?: string;
}>;
export type ElectricalPreset = Readonly<{
  id: string;
  availableSources: readonly string[];
  closedSwitches: readonly string[];
  expectedEnergizedEdges?: readonly string[];
}>;
export type ElectricalRenderStyle = Readonly<{
  energizedColor?: string;
  deenergizedColor?: string;
  pulseSpeedSceneUnitsPerSecond?: number;
}>;
export type ElectricalNetwork = Readonly<{
  modelId: string;
  anchors: readonly ElectricalAnchor[];
  nodes: readonly ElectricalNode[];
  connections: readonly ElectricalConnection[];
  simulationPresets: readonly ElectricalPreset[];
  renderStyle: ElectricalRenderStyle;
}>;
export type ElectricalState = Readonly<{
  availableSources: ReadonlySet<string>;
  closedSwitches: ReadonlySet<string>;
}>;
export type ElectricalSnapshot = Readonly<{
  energizedNodeIds: ReadonlySet<string>;
  energizedConnectionIds: ReadonlySet<string>;
}>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function record(v: unknown, context: string): Record<string, unknown> {
  if (!isRecord(v)) throw new Error(`${context} must be an object`);
  return v;
}
function array(v: unknown, context: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`${context} must be an array`);
  return v;
}
function nonempty(v: unknown, context: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${context} must be a nonempty string`);
  return v;
}
function stringArray(v: unknown, context: string): string[] {
  return array(v, context).map((x, i) => nonempty(x, `${context}[${i}]`));
}
function optionalString(v: unknown, context: string): string | undefined {
  return v === undefined || v === null || v === '' ? undefined : nonempty(v, context);
}
function ensureUnique(ids: readonly string[], context: string): void {
  if (new Set(ids).size !== ids.length) throw new Error(`Duplicate ${context}`);
}

/** Validate and normalize an already-decoded electrical_network.json. */
export function parseElectricalNetwork(input: unknown, expectedModelId?: string): ElectricalNetwork {
  const root = record(input, 'electrical_network');
  if (root.schemaVersion !== 1) throw new Error('Unsupported electrical schemaVersion');
  const modelId = nonempty(root.modelId, 'modelId');
  if (expectedModelId !== undefined && modelId !== expectedModelId) {
    throw new Error(`Model mismatch: expected ${expectedModelId}, got ${modelId}`);
  }

  const anchors: ElectricalAnchor[] = array(root.anchors, 'anchors').map((raw, i) => {
    const a = record(raw, `anchors[${i}]`);
    const coords = array(a.position, `anchors[${i}].position`);
    if (coords.length !== 3 || !coords.every(v => typeof v === 'number' && Number.isFinite(v))) {
      throw new Error(`Invalid 3D position on anchors[${i}]`);
    }
    return {
      id: nonempty(a.id, `anchors[${i}].id`),
      gltfNodeName: nonempty(a.gltfNodeName, `anchors[${i}].gltfNodeName`),
      position: [coords[0] as number, coords[1] as number, coords[2] as number],
    };
  });
  ensureUnique(anchors.map(x => x.id), 'anchor IDs');
  const anchorIds = new Set(anchors.map(x => x.id));

  const nodes: ElectricalNode[] = array(root.nodes, 'nodes').map((raw, i) => {
    const n = record(raw, `nodes[${i}]`);
    const id = nonempty(n.id, `nodes[${i}].id`);
    const anchor = nonempty(n.anchor, `nodes[${i}].anchor`);
    if (!anchorIds.has(anchor)) throw new Error(`Node ${id} references missing anchor ${anchor}`);
    return {
      id,
      kind: nonempty(n.kind, `nodes[${i}].kind`),
      anchor,
      floorId: optionalString(n.floorId, `nodes[${i}].floorId`),
    };
  });
  ensureUnique(nodes.map(x => x.id), 'node IDs');
  const nodeById = new Map(nodes.map(n => [n.id, n]));
  const sourceNodeIds = new Set(nodes.filter(n => n.kind === 'supply' || n.kind === 'alternate_source').map(n => n.id));

  const connections: ElectricalConnection[] = array(root.connections, 'connections').map((raw, i) => {
    const c = record(raw, `connections[${i}]`);
    const id = nonempty(c.id, `connections[${i}].id`);
    const from = nonempty(c.from, `${id}.from`);
    const to = nonempty(c.to, `${id}.to`);
    if (!nodeById.has(from) || !nodeById.has(to)) throw new Error(`${id} refers to an unknown node`);
    const anchorPath = stringArray(c.anchorPath, `${id}.anchorPath`);
    if (anchorPath.length < 2 || !anchorPath.every(a => anchorIds.has(a))) {
      throw new Error(`${id} has an invalid anchorPath`);
    }
    if (anchorPath[0] !== nodeById.get(from)?.anchor || anchorPath[anchorPath.length - 1] !== nodeById.get(to)?.anchor) {
      throw new Error(`${id} anchorPath endpoints do not match its nodes`);
    }
    const sourceId = optionalString(c.sourceId, `${id}.sourceId`);
    if (sourceId && !sourceNodeIds.has(sourceId)) throw new Error(`${id} has an unknown sourceId`);
    return {id, from, to, anchorPath, switchId: optionalString(c.switchId, `${id}.switchId`), sourceId};
  });
  ensureUnique(connections.map(x => x.id), 'connection IDs');
  const edgeIds = new Set(connections.map(c => c.id));
  const switchIds = new Set(connections.flatMap(c => c.switchId ? [c.switchId] : []));

  const simulationPresets: ElectricalPreset[] = (root.simulationPresets === undefined ? [] : array(root.simulationPresets, 'simulationPresets'))
    .map((raw, i) => {
      const p = record(raw, `simulationPresets[${i}]`);
      const id = nonempty(p.id, `simulationPresets[${i}].id`);
      const availableSources = stringArray(p.availableSources, `${id}.availableSources`);
      const closedSwitches = stringArray(p.closedSwitches, `${id}.closedSwitches`);
      const expectedEnergizedEdges = p.expectedEnergizedEdges === undefined ? undefined : stringArray(p.expectedEnergizedEdges, `${id}.expectedEnergizedEdges`);
      if (!availableSources.every(s => sourceNodeIds.has(s))) throw new Error(`${id} references an unknown source`);
      if (!closedSwitches.every(s => switchIds.has(s))) throw new Error(`${id} references an unknown switch`);
      if (expectedEnergizedEdges && !expectedEnergizedEdges.every(e => edgeIds.has(e))) throw new Error(`${id} references an unknown expected edge`);
      return {id, availableSources, closedSwitches, expectedEnergizedEdges};
    });
  ensureUnique(simulationPresets.map(p => p.id), 'preset IDs');

  const rawStyle = root.renderStyle === undefined ? {} : record(root.renderStyle, 'renderStyle');
  const renderStyle: ElectricalRenderStyle = {
    energizedColor: optionalString(rawStyle.energizedColor, 'renderStyle.energizedColor'),
    deenergizedColor: optionalString(rawStyle.deenergizedColor, 'renderStyle.deenergizedColor'),
    pulseSpeedSceneUnitsPerSecond:
      typeof rawStyle.pulseSpeedSceneUnitsPerSecond === 'number' &&
      Number.isFinite(rawStyle.pulseSpeedSceneUnitsPerSecond) &&
      rawStyle.pulseSpeedSceneUnitsPerSecond >= 0
        ? rawStyle.pulseSpeedSceneUnitsPerSecond
        : undefined,
  };
  return {modelId, anchors, nodes, connections, simulationPresets, renderStyle};
}

/** Directed, source-and-switch-aware reachability. A simulation of supply, not current. */
export function evaluateElectricalNetwork(network: ElectricalNetwork, state: ElectricalState): ElectricalSnapshot {
  const nodeIds = new Set(network.nodes.map(n => n.id));
  const sourceIds = new Set(network.nodes.filter(n => n.kind === 'supply' || n.kind === 'alternate_source').map(n => n.id));
  const switchIds = new Set(network.connections.flatMap(c => c.switchId ? [c.switchId] : []));
  for (const id of state.availableSources) {
    if (!sourceIds.has(id)) throw new Error(`Unknown source: ${id}`);
  }
  for (const id of state.closedSwitches) {
    if (!switchIds.has(id)) throw new Error(`Unknown switch: ${id}`);
  }
  const outgoing = new Map<string, ElectricalConnection[]>();
  for (const edge of network.connections) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) throw new Error(`Unknown node in ${edge.id}`);
    const bucket = outgoing.get(edge.from) ?? [];
    bucket.push(edge);
    outgoing.set(edge.from, bucket);
  }
  const reached = new Set(state.availableSources);
  const energized = new Set<string>();
  const queue = [...state.availableSources];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    for (const edge of outgoing.get(current) ?? []) {
      if (edge.switchId && !state.closedSwitches.has(edge.switchId)) continue;
      if (edge.sourceId && !state.availableSources.has(edge.sourceId)) continue;
      energized.add(edge.id);
      if (!reached.has(edge.to)) {
        reached.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return {energizedNodeIds: reached, energizedConnectionIds: energized};
}

export function getConnectionRoute(network: ElectricalNetwork, connectionId: string): readonly Point3[] {
  const connection = network.connections.find(c => c.id === connectionId);
  if (!connection) throw new Error(`Unknown connection: ${connectionId}`);
  const anchors = new Map(network.anchors.map(a => [a.id, a.position]));
  return connection.anchorPath.map(id => {
    const p = anchors.get(id);
    if (!p) throw new Error(`Missing anchor: ${id}`);
    return p;
  });
}
