// Offline SIMULATION data for Puri, Odisha. These are not real utility assets.
// Keep data and electrical logic separate from the drawing components.

export type AssetKind =
  | 'substation' | 'feeder' | 'transformer' | 'building'
  | 'house' | 'pump' | 'ev' | 'dg' | 'solar' | 'appliance';

export type ManualState = 'normal' | 'fault' | 'off';
export type OperationalStatus = 'energized' | 'fault' | 'off' | 'noPower';
export type ManualStates = Record<string, ManualState>;

export type GridAsset = {
  id: string;
  label: string;
  kind: AssetKind;
  parentId?: string;
  x: number;
  y: number;
  loadKw: number; // Simulated consumption when powered
  generationKw?: number; // Simulated generation when powered (not added to load)
};

export const GRID_WIDTH = 1080;
export const GRID_HEIGHT = 850;

export const GRID_ASSETS: GridAsset[] = [
  {id:'supply', label:'Puri Supply', kind:'substation', x:540, y:65, loadKw:0},
  {id:'f01', label:'Feeder F-01', kind:'feeder', parentId:'supply', x:540, y:172, loadKw:0},
  {id:'t01', label:'Transformer T-01', kind:'transformer', parentId:'f01', x:270, y:289, loadKw:0},
  {id:'t02', label:'Transformer T-02', kind:'transformer', parentId:'f01', x:808, y:289, loadKw:0},
  {id:'buildingA', label:'Building A', kind:'building', parentId:'t01', x:140, y:412, loadKw:0},
  {id:'buildingB', label:'Building B', kind:'building', parentId:'t01', x:405, y:412, loadKw:0},
  {id:'pump', label:'Pump P-01', kind:'pump', parentId:'t02', x:660, y:412, loadKw:3.2},
  {id:'ev', label:'EV Station', kind:'ev', parentId:'t02', x:934, y:412, loadKw:7.4},
  {id:'h101', label:'House P-101', kind:'house', parentId:'buildingA', x:140, y:542, loadKw:0.15},
  {id:'h102', label:'House P-102', kind:'house', parentId:'buildingB', x:342, y:542, loadKw:0.10},
  {id:'solar', label:'Solar S-01', kind:'solar', parentId:'buildingB', x:495, y:542, loadKw:0, generationKw:2.1},
  {id:'dg', label:'DG Backup', kind:'dg', parentId:'t02', x:724, y:542, loadKw:0, generationKw:0},
  {id:'ev01', label:'EV Charger 1', kind:'appliance', parentId:'ev', x:944, y:542, loadKw:0},
  {id:'ac', label:'AC Unit', kind:'appliance', parentId:'h101', x:70, y:677, loadKw:1.8},
  {id:'lights', label:'Lighting', kind:'appliance', parentId:'h101', x:210, y:677, loadKw:0.3},
  {id:'washer', label:'Washer', kind:'appliance', parentId:'h102', x:333, y:677, loadKw:0.8},
  {id:'geyser', label:'Geyser', kind:'appliance', parentId:'h102', x:473, y:677, loadKw:2.0},
];

export const ASSET_BY_ID: Record<string, GridAsset> = Object.fromEntries(
  GRID_ASSETS.map(asset => [asset.id, asset]),
);

export const INITIAL_EXPANDED = new Set([
  'supply','f01','t01','t02','buildingA','buildingB','ev','h101','h102',
]);

export function childrenOf(id: string): GridAsset[] {
  return GRID_ASSETS.filter(item => item.parentId === id);
}

export function descendantsOf(id: string): GridAsset[] {
  const collected: GridAsset[] = [];
  const visit = (parentId: string) => {
    for (const child of childrenOf(parentId)) {
      collected.push(child);
      visit(child.id);
    }
  };
  visit(id);
  return collected;
}

export function effectiveStatus(id: string, overrides: ManualStates): OperationalStatus {
  // Own fault or intentional shutdown has priority. An upstream fault/shutdown
  // makes healthy downstream assets show NO POWER without marking them faulty.
  const own = overrides[id];
  if (own === 'fault') return 'fault';
  if (own === 'off') return 'off';
  let parentId = ASSET_BY_ID[id]?.parentId;
  while (parentId) {
    if (overrides[parentId] === 'fault' || overrides[parentId] === 'off') return 'noPower';
    parentId = ASSET_BY_ID[parentId]?.parentId;
  }
  return 'energized';
}

export function downstreamLoadKw(id: string, overrides: ManualStates): number {
  // Downstream load is demand, NOT a physical load-flow calculation.
  return [ASSET_BY_ID[id], ...descendantsOf(id)]
    .filter((asset): asset is GridAsset => Boolean(asset))
    .filter(asset => effectiveStatus(asset.id, overrides) === 'energized')
    .reduce((total, asset) => total + asset.loadKw, 0);
}

export function visibleAssets(expanded: ReadonlySet<string>): GridAsset[] {
  return GRID_ASSETS.filter(asset => {
    let currentParent = asset.parentId;
    while (currentParent) {
      if (!expanded.has(currentParent)) return false;
      currentParent = ASSET_BY_ID[currentParent]?.parentId;
    }
    return true;
  });
}
