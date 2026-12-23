/** Shared V23 contract. No React Native, model registry, device or category switches. */
import type {ElectricalNetwork, ElectricalSnapshot} from '../electrical/electricalNetwork';
import type {Box} from '../placement/appliancePlacementCore';

type Floor = {id:string; label:string; ordinal:number};
type Space = {id:string; name:string; floorId:string; kind:'area'|'room'};
type Asset = {id:string; category:string; label:string; displayName:string; geometrySha256:string};
type Slot = {id:string; pointId:string; applianceId:string; roomId:string; floorId:string;
  priority:number; bounds:Box; connectionId:string|null};
export type HomeProfile = {
  version:1; modelId:string; floors:Floor[]; rooms:Space[]; assets:Asset[]; slots:Slot[];
  topology:'inferred_cad'|'authored';
};
export type HomeAppliance = {
  instanceId:string; applianceId:string; floorId?:string|null;
  roomId?:string|null; roomName?:string|null; enabled?:boolean;
};
export type HomeInventory = {
  schemaVersion:1; buildingModelId:string; appliances:readonly HomeAppliance[];
  // Mapping an unnamed spatial section is an explicit user decision.
  roomNames?:Readonly<Record<string,string>>;
};
export type HomePlan = {
  installed:{item:HomeAppliance; slot:Slot; roomName:string; floor:Floor; asset:Asset}[];
  unplaced:{item:HomeAppliance; reason:string}[];
};
function ensure(ok:unknown, reason:string):asserts ok {
  if(!ok)throw new Error(reason);
}
const text=(s:unknown):s is string=>typeof s==='string'&&s.length<=200&&!!s.trim();
const normalized=(s:string)=>s.trim().replace(/\s+/g,' ').toLowerCase();
function unique(list:readonly {id:string}[]){
  ensure(Array.isArray(list)&&list.every(x=>text(x?.id))&&new Set(list.map(x=>x.id)).size===list.length,
    'Missing or repeated identifiers in the model profile');
}
export function readHomeProfile(input:unknown, network:ElectricalNetwork):HomeProfile {
  const p=input as HomeProfile;
  ensure(p?.version===1&&p.modelId===network.modelId&&['authored','inferred_cad'].includes(p.topology),
    'Unsupported profile or wrong building');
  unique(p.floors);unique(p.rooms);unique(p.assets);unique(p.slots);
  ensure(p.floors.length&&p.floors.every((f,i)=>f.ordinal===i&&text(f.label)), 'Invalid floors');
  ensure(p.rooms.every(r=>text(r.name)&&(r.kind==='room'||r.kind==='area')&&p.floors.some(f=>f.id===r.floorId)),'Invalid rooms');
  ensure(p.assets.every(a=>text(a.category)&&text(a.label)&&text(a.displayName)&&/^[a-f0-9]{64}$/.test(a.geometrySha256)),'Invalid catalogue');
  const edges=new Map(network.connections.map(c=>[c.id,c]));
  const occupiedSwitches=new Map<string,string>();
  for(const s of p.slots){
    const box=s.bounds;
    ensure(text(s.pointId)&&p.rooms.some(r=>r.id===s.roomId&&r.floorId===s.floorId)&&p.assets.some(a=>a.id===s.applianceId)
      &&Number.isFinite(s.priority)&&box?.min?.length===3&&box.max?.length===3&&
      box.min.every((v,k)=>Number.isFinite(v)&&Number.isFinite(box.max[k])&&v<box.max[k]),'Invalid mount '+s.id);
    if(s.connectionId===null)continue;
    const edge=edges.get(s.connectionId);
    ensure(edge?.switchId,'Missing controllable terminal '+s.connectionId);
    const load=network.nodes.find(n=>n.id===edge.to);
    ensure(load&&(!load.floorId||load.floorId===s.floorId),'Wrong terminal floor');
    const old=occupiedSwitches.get(edge.switchId);
    ensure(!old||old===s.pointId,'Several points share a terminal switch');
    occupiedSwitches.set(edge.switchId,s.pointId);
  }
  return p;
}
export function roomLabel(room:Space, inventory:HomeInventory):string{
  const name=inventory.roomNames?.[room.id];
  return room.kind==='area'&&text(name)?name.trim():room.name;
}
function conflict(a:Slot,b:Slot){
  return a.pointId===b.pointId||[0,1,2].every(i=>
    Math.min(a.bounds.max[i],b.bounds.max[i])-Math.max(a.bounds.min[i],b.bounds.min[i])>1e-7);
}
export function planHome(p:HomeProfile, input:HomeInventory):HomePlan {
  ensure(input?.schemaVersion===1&&input.buildingModelId===p.modelId&&Array.isArray(input.appliances),
    'Onboarding and selected building do not match');
  const seen=new Set<string>();
  const plan:HomePlan={installed:[],unplaced:[]};
  const choices=input.appliances.map((item:HomeAppliance)=>{
    ensure(text(item?.instanceId)&&!seen.has(item.instanceId)&&text(item.applianceId)&&
      (item.enabled===undefined||typeof item.enabled==='boolean')&&
      [item.floorId,item.roomId,item.roomName].every(v=>v==null||text(v)),'Invalid or duplicate appliance instance');
    seen.add(item.instanceId);
    const asset=p.assets.find(a=>a.id===item.applianceId);
    const matching=p.rooms.filter(room=>
      (item.floorId==null||item.floorId===room.floorId)&&
      (item.roomId==null||item.roomId===room.id)&&
      (item.roomName==null||normalized(roomLabel(room,input))===normalized(item.roomName)));
    const reason=!asset?'Appliance unavailable in this model':!matching.length?'No matching room or floor':
      item.roomName&&matching.length>1?'Choose a floor or a unique room ID':'';
    const ids=new Set(matching.map(r=>r.id));
    const slots=reason?[]:p.slots.filter(s=>s.applianceId===item.applianceId&&ids.has(s.roomId))
      .sort((a,b)=>Number(a.connectionId===null)-Number(b.connectionId===null)||a.priority-b.priority||(a.id<b.id?-1:1));
    return {item,asset,reason,slots};
  });
  // Specific requests take precedence. Ties are independent of onboarding order.
  choices.sort((a,b)=>a.slots.length-b.slots.length||(a.item.instanceId<b.item.instanceId?-1:1));
  for(const {item,asset,slots,reason} of choices){
    const slot=slots.find(s=>!plan.installed.some(i=>conflict(i.slot,s)));
    if(!slot||!asset){
      plan.unplaced.push({item,reason:reason||(slots.length?'No free mount with clearance':'No compatible mount in this space')});
      continue;
    }
    const room=p.rooms.find(r=>r.id===slot.roomId)!;
    plan.installed.push({item,slot,roomName:roomLabel(room,input),asset,floor:p.floors.find(f=>f.id===slot.floorId)!});
  }
  return plan;
}
// The existing graph evaluator computes supply reachability. Keep only edges that
// lead to a currently enabled load, including shared feeders exactly once.
export function homePower(network:ElectricalNetwork,plan:HomePlan,supply:boolean,
  enabled:ReadonlySet<string>,evaluate:(n:ElectricalNetwork,s:{availableSources:Set<string>;closedSwitches:Set<string>})=>ElectricalSnapshot){
  const byId=new Map(network.connections.map(c=>[c.id,c]));
  const requested=new Set<string>(),closedSwitches=new Set<string>();
  const normal=network.simulationPresets.find(p=>p.id==='normal');
  if(normal)for(const s of normal.closedSwitches)closedSwitches.add(s);
  for(const {item,slot} of plan.installed){
    if(!slot.connectionId||!enabled.has(item.instanceId))continue;
    const e=byId.get(slot.connectionId);
    if(e?.switchId){requested.add(e.id);closedSwitches.add(e.switchId);}
  }
  const availableSources=new Set(supply?(normal?.availableSources??network.nodes.filter(n=>n.kind==='supply').map(n=>n.id)):[]);
  const live=evaluate(network,{availableSources,closedSwitches});
  const used=new Set<string>(),nodes=new Set<string>();
  const incoming=new Map<string,string[]>();
  for(const edge of network.connections)if(live.energizedConnectionIds.has(edge.id)){
    const list=incoming.get(edge.to)??[];list.push(edge.id);incoming.set(edge.to,list);
  }
  const pending=[...requested];
  while(pending.length){
    const id=pending.pop()!;
    if(used.has(id)||!live.energizedConnectionIds.has(id))continue;
    const edge=byId.get(id)!;
    used.add(id);nodes.add(edge.to);nodes.add(edge.from);
    if(!availableSources.has(edge.from))for(const parent of incoming.get(edge.from)??[])pending.push(parent);
  }
  return {energizedConnectionIds:used,energizedNodeIds:nodes};
}
export function homeBindings(plan:HomePlan){
  return plan.installed.map(({item,slot})=>({slotId:slot.id,instanceId:item.instanceId}));
}
