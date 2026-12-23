/** Shared, platform-neutral appliance catalogue and inventory contract.
 * Coordinates and clearances are visualization metadata, not installation advice.
 * No device placement, circuit assignment, or electrical state is implied.
 */
export type Vec3 = readonly [number, number, number];
export type DimensionsMeters = Readonly<{width: number; height: number; depth: number}>;
export type ApplianceDefinition = Readonly<{
  id: string;
  label: string;
  displayName: string;
  category: string;
  modelId: string;
  modelPackFile: string;
  geometrySha256: string;
  rootNodeName: string;
  dimensionsMeters: DimensionsMeters;
  dimensionStatus: 'demo_scale_unverified' | 'verified';
  localBoundsMeters: Readonly<{min: Vec3; max: Vec3}>;
  coordinateFrame: Readonly<{upAxis: '+Y'; frontAxis: '+Z'; origin: 'wall_back_center'}>;
  mounting: Readonly<{
    surface: 'wall';
    heightFraction: Readonly<{min: number; preferred: number; max: number}>;
    visualClearanceMeters: Readonly<{side: number; top: number; bottom: number}>;
    requiresClearanceCheck: true;
  }>;
  electrical: Readonly<{connectionStatus: 'unassigned'; flowEnabled: false}>;
}>;
export type ApplianceCatalog = Readonly<{
  schemaVersion: 1;
  catalogId: string;
  units: 'm';
  appliances: readonly ApplianceDefinition[];
}>;
export type ApplianceInstance = Readonly<{
  instanceId: string;
  applianceId: string;
  floorId: string | null;
}>;
export type ApplianceInventory = Readonly<{
  schemaVersion: 1;
  buildingModelId: string;
  appliances: readonly ApplianceInstance[];
}>;

function object(v: unknown, context: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    throw new Error(context + ' must be an object');
  }
  return v as Record<string, unknown>;
}
function array(v: unknown, context: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(context + ' must be an array');
  return v;
}
function text(v: unknown, context: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(context + ' must be nonempty');
  return v;
}
function safeId(v: unknown, context: string): string {
  const id = text(v, context);
  if (!/^[a-z0-9][a-z0-9_-]{0,95}$/.test(id)) throw new Error('Invalid ' + context);
  return id;
}
function number(v: unknown, context: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('Invalid ' + context);
  return v;
}
function vector(v: unknown, context: string): Vec3 {
  const values = array(v, context);
  if (values.length !== 3) throw new Error('Invalid ' + context + ' vector length');
  return [number(values[0], context), number(values[1], context), number(values[2], context)];
}
function unique(values: readonly string[], context: string): void {
  if (new Set(values).size !== values.length) throw new Error('Duplicate ' + context);
}
function approximately(a: number, b: number): boolean {
  return Math.abs(a-b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
}

export function parseApplianceCatalog(input: unknown): ApplianceCatalog {
  const c = object(input, 'catalog');
  if (c.schemaVersion !== 1 || c.units !== 'm') throw new Error('Unsupported catalogue schema or units');
  const appliances = array(c.appliances, 'appliances').map((raw): ApplianceDefinition => {
    const a = object(raw, 'appliance');
    const id = safeId(a.id, 'appliance ID');
    const modelId = safeId(a.modelId, 'model ID');
    const modelPackFile = text(a.modelPackFile, 'ModelPack filename');
    if (modelId !== 'appliance_' + id || modelPackFile !== id + '.modelpack') {
      throw new Error('ModelPack identity mismatch: ' + id);
    }
    const checksum = text(a.geometrySha256, 'geometry checksum');
    if (!/^[a-f0-9]{64}$/.test(checksum)) throw new Error('Invalid checksum');
    const d = object(a.dimensionsMeters, 'dimensions');
    const dimensionsMeters = {width:number(d.width, 'width'),height:number(d.height, 'height'),depth:number(d.depth, 'depth')};
    if (Object.values(dimensionsMeters).some(x=>x<=0)) throw new Error('Dimensions must be positive');
    const status = a.dimensionStatus;
    if (status !== 'demo_scale_unverified' && status !== 'verified') throw new Error('Invalid dimension status');
    const bounds = object(a.localBoundsMeters, 'bounds');
    const min = vector(bounds.min, 'min bounds'), max = vector(bounds.max, 'max bounds');
    const {width,height,depth} = dimensionsMeters;
    const expectedMin = [-width/2,-height/2,0], expectedMax = [width/2,height/2,depth];
    if (!min.every((x,i)=>approximately(x,expectedMin[i])) || !max.every((x,i)=>approximately(x,expectedMax[i]))) {
      throw new Error('Bounds do not match rear-centred wall mount: ' + id);
    }
    const frame = object(a.coordinateFrame, 'coordinate frame');
    if(frame.upAxis !== '+Y' || frame.frontAxis !== '+Z' || frame.origin !== 'wall_back_center' || a.rootNodeName !== 'appliance_mount_root') {
      throw new Error('Unsupported mounting frame: ' + id);
    }
    const mount = object(a.mounting, 'mounting');
    if(mount.surface !== 'wall' || mount.requiresClearanceCheck !== true) throw new Error('Unsupported mount or missing clearance requirement');
    const h = object(mount.heightFraction, 'height range');
    const heightFraction = {min:number(h.min,'min height'),preferred:number(h.preferred,'preferred height'),max:number(h.max,'max height')};
    if(heightFraction.min<0 || heightFraction.max>1 || heightFraction.min>heightFraction.preferred || heightFraction.preferred>heightFraction.max) {
      throw new Error('Invalid relative mounting height range');
    }
    const v = object(mount.visualClearanceMeters, 'visual clearance');
    const visualClearanceMeters = {side:number(v.side,'side clearance'),top:number(v.top,'top clearance'),bottom:number(v.bottom,'bottom clearance')};
    if(Object.values(visualClearanceMeters).some(x=>x<0)) throw new Error('Negative visual clearance');
    const e = object(a.electrical, 'electrical');
    if(e.connectionStatus !== 'unassigned' || e.flowEnabled !== false) throw new Error('Catalogue must not assign electrical state');
    return {
      id,label:text(a.label,'label'),displayName:text(a.displayName,'name'),category:safeId(a.category,'category'),
      modelId,modelPackFile,geometrySha256:checksum,rootNodeName:'appliance_mount_root',
      dimensionsMeters,dimensionStatus:status,localBoundsMeters:{min,max},
      coordinateFrame:{upAxis:'+Y',frontAxis:'+Z',origin:'wall_back_center'},
      mounting:{surface:'wall',heightFraction,visualClearanceMeters,requiresClearanceCheck:true},
      electrical:{connectionStatus:'unassigned',flowEnabled:false},
    };
  });
  if (appliances.length === 0) throw new Error('Empty appliance catalogue');
  unique(appliances.map(a=>a.id),'appliance IDs');
  unique(appliances.map(a=>a.modelId),'model IDs');
  unique(appliances.map(a=>a.modelPackFile),'asset files');
  return {schemaVersion:1,catalogId:safeId(c.catalogId,'catalogue ID'),units:'m',appliances};
}

export function findAppliance(catalog: ApplianceCatalog, id: string): ApplianceDefinition {
  const appliance = catalog.appliances.find(a=>a.id===id);
  if (!appliance) throw new Error('Unknown appliance ID: ' + id);
  return appliance;
}

/** Validate user-provided inventory; null floorId means not assigned yet. */
export function parseApplianceInventory(
  input: unknown,
  catalog: ApplianceCatalog,
  expectedBuildingModelId?: string,
  validFloorIds?: readonly string[],
): ApplianceInventory {
  const inventory = object(input,'inventory');
  if(inventory.schemaVersion!==1) throw new Error('Unsupported inventory schema');
  const buildingModelId = safeId(inventory.buildingModelId,'building model ID');
  if(expectedBuildingModelId!==undefined&&buildingModelId!==expectedBuildingModelId) throw new Error('Wrong inventory building');
  const appliances = array(inventory.appliances,'inventory appliances').map((raw): ApplianceInstance=>{
    const a = object(raw,'inventory appliance');
    const instanceId = safeId(a.instanceId,'instance ID');
    const applianceId = safeId(a.applianceId,'appliance ID');
    findAppliance(catalog,applianceId);
    const floorId = a.floorId===null ? null : safeId(a.floorId,'floor ID');
    if (floorId!==null && validFloorIds!==undefined && !validFloorIds.includes(floorId)) throw new Error('Unknown inventory floor: '+floorId);
    // Do not accept preassigned anchors or electrical state before placement.
    if ('placementPointId' in a || 'electricalConnectionId' in a || 'energized' in a) throw new Error('Placement/circuit state does not belong in inventory');
    return {instanceId,applianceId,floorId};
  });
  unique(appliances.map(a=>a.instanceId),'instance IDs');
  return {schemaVersion:1,buildingModelId,appliances};
}
