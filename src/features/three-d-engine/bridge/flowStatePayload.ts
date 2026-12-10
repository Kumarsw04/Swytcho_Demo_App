
import {
  buildCableRenderStates,
} from '../core/electrical/flowAppearance';

import type {
  ElectricalNetwork,
  ElectricalSnapshot,
} from '../core/electrical/electricalNetwork';

export type FlowStatePayload = Readonly<{
  schemaVersion: 1;
  modelId: string;
  cables: ReadonlyArray<{
    connectionId: string;
    energized: boolean;
    colorHex: string;
    pulseSpeed: number;
  }>;
}>;

/**
 * Converts shared electrical calculations into
 * platform-independent rendering instructions.
 *
 * Called when electrical state changes,
 * not on every animation frame.
 */
export function createFlowStatePayload(
  network: ElectricalNetwork,
  snapshot: ElectricalSnapshot,
): FlowStatePayload {
  return {
    schemaVersion: 1,
    modelId: network.modelId,
    cables: buildCableRenderStates(network, snapshot),
  };
}

/**
 * Temporary JSON transport for React Native Codegen.
 * Both native renderers will understand this format.
 */
export function serializeFlowState(
  payload: FlowStatePayload,
): string {
  return JSON.stringify(payload);
}
