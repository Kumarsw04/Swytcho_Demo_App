import type {ElectricalNetwork} from './electricalNetwork';

export type Floor = {id:string; label:string; ordinal:number};
export type Equipment = {assetKey:string; nodeName:string; category:string; meterId?:string; floorId?:string};
export type Control = {id:string;label:string;floorId?:string;kind:'meter'|'branch';nodeId:string};
export type MeterState = {
  modelId:string;
  activeMeterIds:readonly string[];
  availableSourceIds?:readonly string[];
  closedSwitchIds?:readonly string[];
};
export type BuildingInfo = {
  modelId:string;
  floors:Floor[];
  equipment:Equipment[];
  meters:Control[];
  warnings:string[];
};
export type Building = BuildingInfo & {graph?:ElectricalNetwork;drawable:Set<string>};
export type Power = {activeEdges:string[];litFloorIds:string[];unavailable:string[];payload:string};

const meterKinds=new Set(['meter','main_meter','building_meter','flat_meter','society_meter','unit_meter','floor_meter']);
const floorKinds=new Set(['floor','floor_distribution','load_group']);
const mainKinds=new Set(['solar','ev','dg','pump','generator','water_pump','ev_charger','solar_panel','lift','transformer','inverter','battery','substation',...meterKinds]);
const key=(x:unknown):x is string=>typeof x==='string'&&!!x.trim()&&x.trim()===x;
const normalize=(v:string)=>v.trim().toLowerCase().replace(/[ -]+/g,'_');

// Native sends only floor groups and objects it resolved on this GLB.
export function describeBuilding(modelId:string,meta:any,graph?:ElectricalNetwork):Building {
  if(!key(modelId)||!Array.isArray(meta?.floors)||!Array.isArray(meta.equipment)||!Array.isArray(meta.drawable))
    throw new Error('Missing building metadata. Rebuild the native application.');
  if(graph&&graph.modelId!==modelId)throw new Error('Wrong electrical graph');
  const warnings:string[]=[],floors:Floor[]=[],equipment:Equipment[]=[],meters:Control[]=[];
  const labels=new Map<string,string>();
  const ordinals=new Set<number>();
  for(const f of meta.floors){
    if(!key(f?.id)||!Number.isInteger(f.ordinal)||f.ordinal<0||labels.has(f.id)||ordinals.has(f.ordinal))
      throw new Error('Invalid or ambiguous floor mapping');
    const label=key(f.label)?f.label:f.id;
    labels.set(f.id,label);ordinals.add(f.ordinal);
    floors.push({id:f.id,label,ordinal:f.ordinal});
  }
  const drawable=new Set<string>(meta.drawable.filter(key));
  const ids=new Set<string>();
  const meteredFloors=new Set<string>();
  for(const n of graph?.nodes??[]){
    if(!meterKinds.has(normalize(n.kind)))continue;
    if(n.floorId&&!labels.has(n.floorId))warnings.push('Unknown meter floor '+n.floorId);
    if(n.floorId)meteredFloors.add(n.floorId);
    meters.push({id:n.id,nodeId:n.id,kind:'meter',floorId:n.floorId,
      label:n.floorId?(labels.get(n.floorId)??n.floorId)+' · '+n.id:n.id.replace(/_/g,' ')});
    ids.add(n.id);
  }
  // Earlier packs contain one incoming meter and distinct floor loads. These
  // controls simulate branches. They are never accepted as telemetry IDs.
  for(const n of graph?.nodes??[]){
    if(!n.floorId||!labels.has(n.floorId)||meteredFloors.has(n.floorId)||!floorKinds.has(normalize(n.kind)))continue;
    const id='branch:'+n.id;
    if(ids.has(id))throw new Error('Ambiguous branch control '+id);
    ids.add(id);
    meters.push({id,nodeId:n.id,kind:'branch',floorId:n.floorId,label:labels.get(n.floorId)+' · branch'});
  }
  const actual=new Set(meters.filter(m=>m.kind==='meter').map(m=>m.nodeId));
  const seen=new Set<string>();
  for(const e of meta.equipment){
    if(!key(e?.category)||!key(e.assetKey)||!key(e.nodeName)||e.slotId||seen.has(e.assetKey))continue;
    const category=normalize(e.category);
    if(!mainKinds.has(category)&&e.role!=='main_equipment')continue;
    const meterId=e.meterId??e.electricalNodeId??e.assetKey;
    equipment.push({category,assetKey:e.assetKey,nodeName:e.nodeName,
      floorId:labels.has(e.floorId)?e.floorId:undefined,meterId:actual.has(meterId)?meterId:undefined});
    seen.add(e.assetKey);
  }
  if(!floors.length)warnings.push('No selectable floor groups.');
  if(!equipment.length)warnings.push('No mapped main equipment.');
  if(!graph)warnings.push('No electrical graph.');
  else {
    if(!meters.length)warnings.push('No meters or floor branches.');
    const missing=graph.connections.filter(c=>!drawable.has(c.id));
    if(missing.length)warnings.push(missing.length+' routes lack four animation phases.');
  }
  return {modelId,floors,equipment,meters,graph,drawable,warnings};
}

// Follow directed supply -> meter -> floor paths. A shared feeder stays on
// until its last active target is removed. Reject ambiguous or incomplete
// routes instead of guessing a path through parallel feeds.
export function resolvePower(b:Building,state:MeterState,simulation=false,selectedFloor=-1):Power {
  const {modelId,graph:g}=b;
  const lit=new Set<string>(),selectedEdges=new Set<string>(),unavailable=new Set<string>();
  const inspect=b.floors.find(f=>f.ordinal===selectedFloor)?.id;
  const active=new Set(state.activeMeterIds);
  if(state.modelId!==modelId){active.clear();unavailable.add('Different building');}
  if(g&&active.size){
    const sources=new Set(state.availableSourceIds??g.nodes.filter(n=>n.kind==='supply').map(n=>n.id));
    const switches=state.closedSwitchIds===undefined?undefined:new Set(state.closedSwitchIds);
    const reached=new Set<string>(),queue:string[]=[];
    const parents=new Map<string,ElectricalNetwork['connections'][number][]>();
    const outgoing=new Map<string,ElectricalNetwork['connections'][number][]>();
    const byId=new Map(g.nodes.map(n=>[n.id,n]));
    for(const n of g.nodes)if((n.kind==='supply'||n.kind==='alternate_source')&&sources.has(n.id)){
      reached.add(n.id);queue.push(n.id);
    }
    for(const e of g.connections){
      if((e.sourceId&&!sources.has(e.sourceId))||(e.switchId&&switches&&!switches.has(e.switchId)))continue;
      const list=outgoing.get(e.from)??[];list.push(e);outgoing.set(e.from,list);
    }
    for(let i=0;i<queue.length;i++)for(const e of outgoing.get(queue[i])??[]){
      const list=parents.get(e.to)??[];list.push(e);parents.set(e.to,list);
      if(!reached.has(e.to)){reached.add(e.to);queue.push(e.to);}
    }
    const route=(target:string)=>{
      const path:string[]=[],seen=new Set<string>();
      let node=target;
      if(!reached.has(node))return null;
      while(true){
        if(seen.has(node))return null;
        seen.add(node);
        const prev=parents.get(node)??[];
        if(!prev.length)return path.length?path:null;
        if(prev.length!==1||!b.drawable.has(prev[0].id))return null;
        path.push(prev[0].id);node=prev[0].from;
      }
    };
    const append=(path:string[],floorId?:string)=>{
      if(floorId&&b.floors.some(f=>f.id===floorId))lit.add(floorId);
      if(inspect==null||inspect===floorId)for(const id of path)selectedEdges.add(id);
    };
    for(const controlId of active){
      const control=b.meters.find(c=>c.id===controlId);
      if(!control||(!simulation&&control.kind==='branch')){unavailable.add(controlId);continue;}
      const path=route(control.nodeId);
      if(!path){unavailable.add(controlId);continue;}
      append(path,control.floorId);
      // Include downstream distribution on this meter's floor. A simulated
      // legacy master also covers its unmetered floor branches. Stop at
      // independently metered apartments and never infer their live state.
      if(control.kind!=='meter')continue;
      const pending=[control.nodeId],visited=new Set(pending);
      for(let i=0;i<pending.length;i++)for(const edge of outgoing.get(pending[i])??[]){
        const node=byId.get(edge.to);
        if(!node||visited.has(node.id)||meterKinds.has(normalize(node.kind)))continue;
        visited.add(node.id);
        if(floorKinds.has(normalize(node.kind))&&node.floorId&&
          (node.floorId===control.floorId||(simulation&&!control.floorId))){
          const tail=route(node.id);
          if(tail)append(tail,node.floorId);else unavailable.add(node.id);
        }
        pending.push(node.id);
      }
    }
  }else if(!g)for(const id of active)unavailable.add(id);
  const cables=(g?.connections??[]).map(c=>{
    const energized=selectedEdges.has(c.id);
    return {connectionId:c.id,energized,colorHex:energized?'#32E1C0':'#637579',
      pulseSpeed:energized?Math.max(0.1,g?.renderStyle.pulseSpeedSceneUnitsPerSecond??2.5):0};
  });
  const litFloorIds=[...lit];
  const payload=JSON.stringify({schemaVersion:1,modelId,cables,litFloorIds});
  return {payload,activeEdges:[...selectedEdges],litFloorIds,unavailable:[...unavailable]};
}
