/**
 * Deterministic visual wall placement, independent of React Native / Filament.
 * This is a preview planner, not physical installation or verified wiring.
 */
import type {ApplianceCatalog, ApplianceDefinition, ApplianceInventory, ApplianceInstance, Vec3} from '../appliances/applianceCatalogCore';

export type Quaternion = readonly [number, number, number, number];
export type Box = Readonly<{min: Vec3; max: Vec3}>;
type Vec2 = readonly [number, number];
export type Triangle2 = readonly [Vec2, Vec2, Vec2];
export type WallFace = Readonly<{
  nodeName: string;
  axis: 0 | 2;
  plane: number;
  triangles: readonly Triangle2[];
}>;
export type PlacementFloor = Readonly<{
  id: string;
  ordinal: number;
  groupNodeName: string;
  floorSurfaceY: number;
  ceilingY: number;
}>;
export type PlacementCandidate = Readonly<{
  id: string;
  floorId: string;
  zoneId: string;
  wallNodeName: string;
  position: Vec3;
  wallSurfacePosition: Vec3;
  wallNormal: Vec3;
  rotation: Quaternion;
  sourcePathId: string;
  occupancy: string;
  electricalConnectionId: string | null;
  mountSurface: string;
}>;
export type BuildingPlacementContext = Readonly<{
  modelId: string;
  metersPerModelUnit: number;
  scaleStatus: 'visual_demo_unverified';
  frontDirection?: Vec3;
  floors: readonly PlacementFloor[];
  points: readonly PlacementCandidate[];
  walls: readonly WallFace[];
  solidBounds: readonly (Box & {nodeName:string})[];
}>;
export type ProposedPlacement = Readonly<{
  instanceId: string;
  applianceId: string;
  floorId: string;
  floorOrdinal: number;
  floorGroupNodeName: string;
  candidatePointId: string;
  wallNodeName: string;
  sourcePathId: string;
  translation: Vec3;
  rotation: Quaternion;
  scale: number;
  clearanceBounds: Box;
  mountStandOffMeters: number;
  clearedTerminalGeometry: readonly string[];
  heightFraction: number;
  status: 'visual_preview_only';
  electricalConnectionId: null;
}>;
export type PlacementPlan = Readonly<{
  schemaVersion: 1;
  buildingModelId: string;
  scaleStatus: 'visual_demo_unverified';
  metersPerModelUnit: number;
  placements: readonly ProposedPlacement[];
  unplaced: readonly {instanceId:string; applianceId:string; reason:string}[];
}>;

const EPS=1e-7;
const finite=(v:number)=>typeof v==='number'&&Number.isFinite(v);
function finiteVec(v:readonly number[],length:number){return v.length===length&&v.every(finite);}
function insideTriangle(p:Vec2,t:Triangle2){
  const cross=(a:Vec2,b:Vec2,c:Vec2)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const area=cross(t[0],t[1],t[2]);
  if(Math.abs(area)<=1e-14)return false;
  const [a,b,c]=[cross(t[0],t[1],p),cross(t[1],t[2],p),cross(t[2],t[0],p)].map(x=>x/area);
  return a>=-1e-6&&b>=-1e-6&&c>=-1e-6;
}
function overlap(a:Box,b:Box){
  return [0,1,2].every(i=>Math.min(a.max[i],b.max[i])-Math.max(a.min[i],b.min[i])>EPS);
}
function isCardinalWall(n:Vec3){
  return (Math.abs(n[0])===1&&n[1]===0&&n[2]===0)||(n[0]===0&&n[1]===0&&Math.abs(n[2])===1);
}
function yawRotation(n:Vec3):Quaternion{
  const angle=Math.atan2(n[0],n[2]);
  return [0,Math.sin(angle/2),0,Math.cos(angle/2)];
}
type CandidateEvaluation={placement:ProposedPlacement; rank:number; frontRank:number};
function evaluate(
  context:BuildingPlacementContext, item:ApplianceInstance, asset:ApplianceDefinition, point:PlacementCandidate,
):CandidateEvaluation|null{
  if(point.mountSurface!==asset.mounting.surface||point.occupancy!=='unassigned'||point.electricalConnectionId!==null) return null;
  if(item.floorId!==null&&item.floorId!==point.floorId) return null;
  const floor=context.floors.find(f=>f.id===point.floorId);
  if(!floor||!finiteVec(point.wallSurfacePosition,3)||!finiteVec(point.position,3)||!isCardinalWall(point.wallNormal))return null;
  const p=point.wallSurfacePosition,n=point.wallNormal, floorHeight=floor.ceilingY-floor.floorSurfaceY;
  if(!finite(floorHeight)||floorHeight<=0)return null;
  const ratio=(p[1]-floor.floorSurfaceY)/floorHeight;
  const range=asset.mounting.heightFraction;
  if(ratio<range.min||ratio>range.max)return null;
  const scale=1/context.metersPerModelUnit;
  const d=asset.dimensionsMeters,c=asset.mounting.visualClearanceMeters;
  const halfWidth=(d.width/2+c.side)*scale, low=p[1]-(d.height/2+c.bottom)*scale,high=p[1]+(d.height/2+c.top)*scale;
  if(low<floor.floorSurfaceY-EPS||high>floor.ceilingY+EPS) return null;
  const axis:0|2=n[0]!==0?0:2, tangent=axis===0?2:0;
  const face=context.walls.find(w=>w.nodeName===point.wallNodeName&&w.axis===axis&&Math.abs(w.plane-p[axis])<EPS);
  if(!face||face.triangles.length===0)return null;
  // Sample the complete clearance footprint on the coplanar wall surface,
  // including edges/corners; reject if any sample falls in a gap.
  for(let x=0;x<=8;x++)for(let y=0;y<=8;y++){
    const sample:Vec2=[p[tangent]-halfWidth+2*halfWidth*x/8,low+(high-low)*y/8];
    if(!face.triangles.some(t=>insideTriangle(sample,t)))return null;
  }
  // Some CAD endpoints have a small solid marker protruding from the wall.
  // Keep that geometry, and allow a bounded visual standoff only for a tiny
  // solid whose bounds contain this exact line endpoint. Never ignore a wall
  // or large object, and always recheck all solids against the moved footprint.
  const baseGap=0.002*scale,depth=d.depth*scale;
  const atGap=(gap:number):{translation:Vec3;box:Box}=>{
    const translation:Vec3=[p[0]+gap*n[0],p[1],p[2]+gap*n[2]];
    const min=[...translation] as [number,number,number],max=[...translation] as [number,number,number];
    min[tangent]-=halfWidth;max[tangent]+=halfWidth;min[1]=low;max[1]=high;
    if(n[axis]>0)max[axis]+=depth;else min[axis]-=depth;
    return {translation,box:{min,max}};
  };
  let gap=baseGap;
  const clearedTerminalGeometry:string[]=[];
  for(const s of context.solidBounds){
    if(s.nodeName===point.wallNodeName||!overlap(atGap(baseGap).box,s))continue;
    const tiny=[0,1,2].every(i=>(s.max[i]-s.min[i])/scale<=0.13);
    const endpointInside=[0,1,2].every(i=>point.position[i]>=s.min[i]-EPS&&point.position[i]<=s.max[i]+EPS);
    if(!tiny||!endpointInside)return null;
    const protrusion=n[axis]>0?s.max[axis]-p[axis]:p[axis]-s.min[axis];
    gap=Math.max(gap,protrusion+baseGap);
    clearedTerminalGeometry.push(s.nodeName);
  }
  if(gap/scale>0.10)return null;
  const {translation,box}=atGap(gap);
  if(context.solidBounds.some(s=>s.nodeName!==point.wallNodeName&&overlap(box,s)))return null;
  const placement:ProposedPlacement={
    instanceId:item.instanceId,applianceId:item.applianceId,floorId:floor.id,floorOrdinal:floor.ordinal,
    floorGroupNodeName:floor.groupNodeName,candidatePointId:point.id,wallNodeName:point.wallNodeName,
    sourcePathId:point.sourcePathId,translation,rotation:yawRotation(n),scale,clearanceBounds:box,
    mountStandOffMeters:gap/scale,clearedTerminalGeometry,
    heightFraction:ratio,status:'visual_preview_only',electricalConnectionId:null,
  };
  // Height is primary; if a front direction is known, prefer equally
  // suitable walls facing it. IDs break remaining ties deterministically.
  const front=context.frontDirection;
  const frontRank=front&&finiteVec(front,3)?-(n[0]*front[0]+n[2]*front[2]):0;
  return {placement,rank:Math.round(Math.abs(ratio-range.preferred)*1e4)/1e4,frontRank};
}

export function planAppliancePlacement(
  context:BuildingPlacementContext,catalog:ApplianceCatalog,inventory:ApplianceInventory,
):PlacementPlan{
  if(context.modelId!==inventory.buildingModelId)throw new Error('Placement inventory building mismatch');
  if(!finite(context.metersPerModelUnit)||context.metersPerModelUnit<=0||context.scaleStatus!=='visual_demo_unverified')throw new Error('Explicit demo scale required');
  if(new Set(context.points.map(p=>p.id)).size!==context.points.length)throw new Error('Duplicate candidate IDs');
  if(new Set(context.floors.map(f=>f.id)).size!==context.floors.length)throw new Error('Duplicate floor IDs');
  if(new Set(inventory.appliances.map(a=>a.instanceId)).size!==inventory.appliances.length)throw new Error('Duplicate inventory IDs');
  const order=(a:string,b:string)=>a<b?-1:a>b?1:0;
  const choices=inventory.appliances.map(item=>{
    const asset=catalog.appliances.find(a=>a.id===item.applianceId);
    if(!asset)throw new Error('Unknown catalogue appliance: '+item.applianceId);
    const feasible=context.points.map(p=>evaluate(context,item,asset,p)).filter((x):x is CandidateEvaluation=>x!==null);
    feasible.sort((a,b)=>a.rank-b.rank||a.frontRank-b.frontRank||order(a.placement.candidatePointId,b.placement.candidatePointId));
    return {item,feasible};
  }).sort((a,b)=>a.feasible.length-b.feasible.length||order(a.item.instanceId,b.item.instanceId));
  const placements:ProposedPlacement[]=[],unplaced:{instanceId:string;applianceId:string;reason:string}[]=[];
  const occupied=new Set<string>();
  // Most constrained appliances first. Never reuse a point or overlap a previous visual footprint.
  for(const {item,feasible} of choices){
    const choice=feasible.find(x=>!occupied.has(x.placement.candidatePointId)&&!placements.some(p=>overlap(p.clearanceBounds,x.placement.clearanceBounds)));
    if(choice){placements.push(choice.placement);occupied.add(choice.placement.candidatePointId);}
    else unplaced.push({instanceId:item.instanceId,applianceId:item.applianceId,reason:feasible.length===0?'no_floor_height_wall_or_clearance_match':'all_feasible_points_occupied_or_overlapping'});
  }
  return {schemaVersion:1,buildingModelId:context.modelId,scaleStatus:context.scaleStatus,metersPerModelUnit:context.metersPerModelUnit,placements,unplaced};
}
