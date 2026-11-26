
export type BuildingConfig = {
  id: string;
  name: string;

  dimensions: {
    width: number;       // metres
    depth: number;       // metres
    floorHeight: number; // metres
  };

  floors: number;

  appearance: {
    wallColor: string;
    roofColor: string;
    windowColor: string;
    roofType: 'flat' | 'sloped';
  };

  windows: {
    frontPerFloor: number;
    sidePerFloor: number;
  };
};

export const SWYTCHO_DEMO_BUILDING: BuildingConfig = {
  id: 'swytcho-building-001',
  name: 'SWYTCHO G+3 House',

  dimensions: {
    width: 12,
    depth: 10,
    floorHeight: 3.2,
  },

  floors: 4,

  appearance: {
    wallColor: '#D8E4D8',
    roofColor: '#406C55',
    windowColor: '#428C99',
    roofType: 'flat',
  },

  windows: {
    frontPerFloor: 3,
    sidePerFloor: 2,
  },
};
