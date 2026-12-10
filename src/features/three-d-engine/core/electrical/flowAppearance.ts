import {ElectricalNetwork, ElectricalSnapshot} from './electricalNetwork';

/** State-only GPU rendering instructions. Sent on power-state changes, NOT per frame. */
export type CableRenderState = Readonly<{
  connectionId: string;
  energized: boolean;
  colorHex: string;
  pulseSpeed: number;
}>;

export function buildCableRenderStates(
  network: ElectricalNetwork,
  snapshot: ElectricalSnapshot,
): readonly CableRenderState[] {
  const onColor = network.renderStyle.energizedColor ?? '#32E1C0';
  const offColor = network.renderStyle.deenergizedColor ?? '#637579';
  const normalSpeed = network.renderStyle.pulseSpeedSceneUnitsPerSecond ?? 2.5;
  return network.connections.map(connection => {
    const energized = snapshot.energizedConnectionIds.has(connection.id);
    return {
      connectionId: connection.id,
      energized,
      colorHex: energized ? onColor : offColor,
      pulseSpeed: energized ? normalSpeed : 0,
    };
  });
}
