
import type {BuildingConfig} from './buildingConfig';

export type Vector3 = [number, number, number];

export type BuildingPartType =
  | 'wall'
  | 'floor'
  | 'window'
  | 'roof';

export type BuildingPart = {
  id: string;
  type: BuildingPartType;

  // All parts reuse the same unit-box geometry.
  geometry: 'unitBox';

  position: Vector3;
  scale: Vector3;
  rotation: Vector3;

  color: string;
  floorIndex?: number;
};

export type BuildingGeometry = {
  buildingId: string;
  parts: BuildingPart[];
};

const WALL_THICKNESS = 0.16;
const SLAB_THICKNESS = 0.2;
const WINDOW_HEIGHT = 1.1;
const WINDOW_OFFSET = 0.02;

export function generateBuildingGeometry(
  config: BuildingConfig,
): BuildingGeometry {
  const {width, depth, floorHeight} =
    config.dimensions;

  const {floors, appearance, windows} = config;

  const values = [
    width,
    depth,
    floorHeight,
    floors,
    windows.frontPerFloor,
    windows.sidePerFloor,
  ];

  if (
    values.some(value => !Number.isFinite(value)) ||
    width <= 0 ||
    depth <= 0 ||
    floorHeight <= 0 ||
    !Number.isInteger(floors) ||
    floors < 1 ||
    floors > 100 ||
    !Number.isInteger(windows.frontPerFloor) ||
    !Number.isInteger(windows.sidePerFloor) ||
    windows.frontPerFloor < 0 ||
    windows.sidePerFloor < 0 ||
    windows.frontPerFloor > 50 ||
    windows.sidePerFloor > 50
  ) {
    throw new Error('Invalid building configuration');
  }

  const parts: BuildingPart[] = [];

  function addPart(
    id: string,
    type: BuildingPartType,
    position: Vector3,
    scale: Vector3,
    color: string,
    floorIndex?: number,
    rotation: Vector3 = [0, 0, 0],
  ) {
    parts.push({
      id,
      type,
      geometry: 'unitBox',
      position,
      scale,
      rotation,
      color,
      floorIndex,
    });
  }

  // Generate each storey.
  for (let floor = 0; floor < floors; floor++) {
    const baseY = floor * floorHeight;
    const centerY = baseY + floorHeight / 2;

    // Floor slab.
    addPart(
      `floor-${floor}-slab`,
      'floor',
      [0, baseY, 0],
      [width, SLAB_THICKNESS, depth],
      appearance.wallColor,
      floor,
    );

    // Front and back walls.
    for (const side of ['front', 'back'] as const) {
      const z =
        side === 'front' ? depth / 2 : -depth / 2;

      addPart(
        `floor-${floor}-${side}-wall`,
        'wall',
        [0, centerY, z],
        [width, floorHeight, WALL_THICKNESS],
        appearance.wallColor,
        floor,
      );
    }

    // Left and right walls.
    for (const side of ['left', 'right'] as const) {
      const x =
        side === 'right' ? width / 2 : -width / 2;

      addPart(
        `floor-${floor}-${side}-wall`,
        'wall',
        [x, centerY, 0],
        [WALL_THICKNESS, floorHeight, depth],
        appearance.wallColor,
        floor,
      );
    }

    // Front windows.
    const frontCount = windows.frontPerFloor;
    const frontWindowWidth = Math.min(
      1.2,
      (width / (frontCount + 1)) * 0.55,
    );

    for (let i = 0; i < frontCount; i++) {
      const x =
        -width / 2 +
        ((i + 1) * width) / (frontCount + 1);

      addPart(
        `floor-${floor}-front-window-${i}`,
        'window',
        [
          x,
          baseY + floorHeight * 0.55,
          depth / 2 +
            WALL_THICKNESS / 2 +
            WINDOW_OFFSET,
        ],
        [frontWindowWidth, WINDOW_HEIGHT, 0.025],
        appearance.windowColor,
        floor,
      );
    }

    // Right-side windows.
    const sideCount = windows.sidePerFloor;
    const sideWindowWidth = Math.min(
      1.2,
      (depth / (sideCount + 1)) * 0.55,
    );

    for (let i = 0; i < sideCount; i++) {
      const z =
        -depth / 2 +
        ((i + 1) * depth) / (sideCount + 1);

      addPart(
        `floor-${floor}-side-window-${i}`,
        'window',
        [
          width / 2 +
            WALL_THICKNESS / 2 +
            WINDOW_OFFSET,
          baseY + floorHeight * 0.55,
          z,
        ],
        [0.025, WINDOW_HEIGHT, sideWindowWidth],
        appearance.windowColor,
        floor,
      );
    }
  }

  // Generate roof.
  const roofY = floors * floorHeight;

  if (appearance.roofType === 'flat') {
    addPart(
      'roof-flat',
      'roof',
      [0, roofY, 0],
      [width + 0.3, 0.24, depth + 0.3],
      appearance.roofColor,
    );
  } else {
    const angle = Math.PI / 6;
    const rise = (width / 2) * Math.tan(angle);
    const panelWidth = (width / 2) / Math.cos(angle);

    // Ridge runs parallel to the Z axis.
    addPart(
      'roof-left',
      'roof',
      [-width / 4, roofY + rise / 2, 0],
      [panelWidth, 0.16, depth + 0.4],
      appearance.roofColor,
      undefined,
      [0, 0, angle],
    );

    addPart(
      'roof-right',
      'roof',
      [width / 4, roofY + rise / 2, 0],
      [panelWidth, 0.16, depth + 0.4],
      appearance.roofColor,
      undefined,
      [0, 0, -angle],
    );
  }

  return {
    buildingId: config.id,
    parts,
  };
}
