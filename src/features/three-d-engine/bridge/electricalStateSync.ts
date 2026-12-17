import {
  evaluateElectricalNetwork,
  type ElectricalNetwork,
} from '../core/electrical/electricalNetwork';
import {createFlowStatePayload, serializeFlowState} from './flowStatePayload';

/** Full topology snapshot, not a delta or measured-current report. */
export type ElectricalStateUpdate = Readonly<{
  schemaVersion: 1;
  modelId: string;
  streamId: string;
  revision: number;
  availableSources: readonly string[];
  closedSwitches: readonly string[];
}>;

export type ElectricalSyncSession = Readonly<{
  network: ElectricalNetwork;
  streamId: string;
  revision: number;
  status: 'awaiting' | 'synchronized' | 'disconnected';
  json: string;
  activeConnections: number;
}>;

export type SyncResult = Readonly<{
  session: ElectricalSyncSession;
  accepted: boolean;
  reason: 'accepted' | 'invalid' | 'wrong-model' | 'wrong-stream' | 'stale' | 'disconnected';
}>;

function render(network: ElectricalNetwork, sources: readonly string[], switches: readonly string[]) {
  const snapshot = evaluateElectricalNetwork(network, {
    availableSources: new Set(sources),
    closedSwitches: new Set(switches),
  });
  return {
    json: serializeFlowState(createFlowStatePayload(network, snapshot)),
    activeConnections: snapshot.energizedConnectionIds.size,
  };
}

/** A new unique stream ID is required for each subscription/reconnection. */
export function startElectricalSync(network: ElectricalNetwork, streamId: string): ElectricalSyncSession {
  if (typeof streamId !== 'string' || !streamId.trim()) throw new Error('Invalid streamId');
  return {
    network, streamId, revision: -1, status: 'awaiting',
    ...render(network, [], []),
  };
}

function isIdArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(id => typeof id === 'string' && id.trim().length > 0) &&
    new Set(value).size === value.length;
}

/** Atomic, immutable application of a complete validated snapshot. */
export function applyElectricalUpdate(session: ElectricalSyncSession, input: unknown): SyncResult {
  const reject = (reason: SyncResult['reason']): SyncResult => ({session, accepted: false, reason});
  if (session.status === 'disconnected') return reject('disconnected');
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return reject('invalid');
  const value = input as Record<string, unknown>;
  if (value.schemaVersion !== 1 || typeof value.revision !== 'number' ||
      !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      !isIdArray(value.availableSources) || !isIdArray(value.closedSwitches)) return reject('invalid');
  if (value.modelId !== session.network.modelId) return reject('wrong-model');
  if (value.streamId !== session.streamId) return reject('wrong-stream');
  if (value.revision <= session.revision) return reject('stale');
  try {
    const next = render(session.network, value.availableSources, value.closedSwitches);
    return {accepted: true, reason: 'accepted', session: {
      ...session, ...next, revision: value.revision, status: 'synchronized',
    }};
  } catch {
    return reject('invalid');
  }
}

/** The host calls this on transport loss, timeout or unsubscribe. Unknown is not an outage. */
export function disconnectElectricalSync(session: ElectricalSyncSession): ElectricalSyncSession {
  return {...session, status: 'disconnected', ...render(session.network, [], [])};
}
