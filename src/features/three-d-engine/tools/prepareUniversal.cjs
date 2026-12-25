// Offline preparation. No user inventory, hardcoded building IDs or per-user archives.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {readPack,decodeGLB,encodeGLB,placementContext,compose,writeZip}=require('./composePlacementPreview.cjs');
const {parseApplianceCatalog}=require('../core/appliances/applianceCatalogCore.ts');
const {planAppliancePlacement}=require('../core/placement/appliancePlacementCore.ts');
const {parseElectricalNetwork}=require('../core/electrical/electricalNetwork.ts');
const sha=b=>createHash('sha256').update(b).digest('hex'), json=v=>Buffer.from(JSON.stringify(v));
const delta=(a,b)=>a.map((v,i)=>v-b[i]),norm=a=>Math.hypot(...a);
const mix=(a,b,t)=>a.map((v,i)=>v+t*(b[i]-v));
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
const unit=a=>a.map(v=>v/norm(a));
const plus=(a,b,s=1)=>a.map((v,i)=>v+b[i]*s);
function phases(points,radius){
  const distance=[0];
  for(let i=1;i<points.length;i++)distance.push(distance[i-1]+norm(delta(points[i],points[i-1])));
  const length=distance.at(-1);assert(Number.isFinite(length)&&length>1e-7);
  return Array.from({length:4},(_,phase)=>{
    const data=[];
    for(let i=1;i<points.length;i++){
      const low=distance[i-1],high=distance[i],lo=Math.max(low,phase*length/4),hi=Math.min(high,(phase+1)*length/4);
      if(hi-lo<=1e-10)continue;
      const start=mix(points[i-1],points[i],(lo-low)/(high-low));
      const end=mix(points[i-1],points[i],(hi-low)/(high-low));
      const axis=unit(delta(end,start)),u=unit(cross(axis,Math.abs(axis[1])<0.9?[0,1,0]:[1,0,0])),v=cross(axis,u);
      const vertices=[start,end].flatMap(p=>[u,v,u.map(x=>-x),v.map(x=>-x)].map(w=>plus(p,w,radius)));
      for(const k of [0,1,2,0,2,3,4,6,5,4,7,6,0,4,5,0,5,1,1,5,6,1,6,2,2,6,7,2,7,3,3,7,4,3,4,0])data.push(...vertices[k]);
    }
    assert(data.length>0);return data;
  });
}
const {audit,readArchive}=require('../validation/modelPackAudit.cjs');
const {readHomeProfile}=require('../core/universal/homeEngine.ts');
function readBuilding(input){
  assert(fs.statSync(input).size<=80*1024*1024);
  const bytes=fs.readFileSync(input);
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){
    if(bytes.readUInt32LE(i)===0x06054b50&&i+22+bytes.readUInt16LE(i+20)===bytes.length){
      if(bytes.readUInt16LE(i+10)===4)return readPack(input);
      break;
    }
  }
  audit(bytes);
  const files=readArchive(bytes);
  const get=name=>JSON.parse(files.get(name+'.json'));
  return {manifest:get('manifest'),config:get('config'),nodes:get('nodes'),geometry:files.get('geometry.glb'),network:get('electrical_network')};
}
function build(base,options,catalog,assetDir){
  const config=structuredClone(base.config),modelId=config.modelId;
  assert.equal(modelId,options.buildingModelId);
  assert(!base.network?.placementProfile,'Start with a building without inventory slots');
  config.camera={...config.camera,frontYawDegrees:options.frontYawDegrees??config.camera?.frontYawDegrees??180};
  const context=placementContext({...base,config},options);
  const authored=base.network!=null;
  const terminal=p=>options.pointConnections?.[p.id]??p.electricalConnectionId??null;
  for(const p of context.points)if(terminal(p)!=null){
    assert(authored&&base.network.connections.some(c=>c.id===terminal(p)),'Unknown point connection '+p.id);
  }
  const floors=context.floors.map((f,i)=>({id:f.id,label:f.label||f.id,ordinal:i}));
  assert.equal(new Set(context.points.map(p=>p.id)).size,context.points.length,'Duplicate placement point');
  const rooms=[],areas=new Map(),assigned=new Map();
  for(const room of options.rooms??config.spatialPlacement.rooms??[]){
    assert(room.name?.trim()&&room.id&&floors.some(f=>f.id===room.floorId));
    const pointIds=room.pointIds??context.points.filter(p=>p.roomId===room.id).map(p=>p.id);
    assert(!rooms.some(r=>r.id===room.id)&&pointIds.length);
    rooms.push({id:room.id,name:room.name.trim(),floorId:room.floorId,kind:'room'});
    for(const id of pointIds){
      assert(!assigned.has(id)&&context.points.some(p=>p.id===id&&p.floorId===room.floorId),'Wrong floor, missing or duplicate room point');
      assigned.set(id,room.id);
    }
  }
  // Only use declared rooms. Unlabelled spatial sections are explicitly distinguishable.
  for(const p of context.points){
    if(p.roomId!=null)assert(assigned.get(p.id)===p.roomId,'Room assignment mismatch for '+p.id);
    if(assigned.has(p.id))continue;
    const floor=context.floors.find(f=>f.id===p.floorId);assert(floor);
    const zone=floor.zones?.find(z=>z.id===p.zoneId);
    const id='area_'+floors.find(f=>f.id===floor.id).ordinal+'_'+(zone?.id||'unassigned');
    if(!areas.has(id)){
      assert(!rooms.some(r=>r.id===id));
      const area={id,name:zone?.label||'Unlabelled section',floorId:floor.id,kind:'area'};
      rooms.push(area);areas.set(id,area);
    }
    assigned.set(p.id,id);
  }
  const placements=[],slots=[];
  for(const point of context.points)for(const asset of catalog.appliances){
    if(point.allowedApplianceIds&&!point.allowedApplianceIds.includes(asset.id))continue;
    const id='slot_'+slots.length;
    const p=planAppliancePlacement({...context,points:[{...point,electricalConnectionId:null}]},catalog,{schemaVersion:1,buildingModelId:modelId,
      appliances:[{instanceId:id,applianceId:asset.id,floorId:point.floorId}]}).placements[0];
    if(!p)continue;
    const rank=Math.abs(p.heightFraction-asset.mounting.heightFraction.preferred);
    const facing=context.frontDirection?.reduce((s,v,i)=>s+v*point.wallNormal[i],0)??0;
    placements.push(p);
    slots.push({id,applianceId:asset.id,pointId:point.id,roomId:assigned.get(point.id),floorId:p.floorId,
      priority:Math.round(rank*10000)*10-Math.round(facing),bounds:p.clearanceBounds,connectionId:terminal(point)});
  }
  assert(slots.length,'No suitable catalogue mounts in this model');
  const composed=compose(base,catalog,{placements},assetDir,true);
  const {doc,bin}=decodeGLB(composed.geometry),nodes=composed.nodes;
  nodes.modelId=modelId;
  const meta=new Map(nodes.nodes.map(n=>[n.nodeName,n]));
  for(const s of slots){
    const root=meta.get('placed_'+s.id),asset=catalog.appliances.find(a=>a.id===s.applianceId);
    Object.assign(root,{selectable:true,role:'appliance',slotId:s.id,assetKey:s.id,displayName:asset.displayName,
      applianceId:asset.id,roomId:s.roomId});
    delete root.placementInstanceId;
  }
  const chunks=[bin];let offset=bin.length;
  doc.extensionsUsed=[...new Set([...(doc.extensionsUsed??[]),'KHR_materials_unlit'])];
  const material=doc.materials.push({name:'Flow pulse',doubleSided:true,
    pbrMetallicRoughness:{baseColorFactor:[0.025,1,0.43,1],metallicFactor:0,roughnessFactor:1},
    extensions:{KHR_materials_unlit:{}}})-1;
  const network=authored?structuredClone(base.network):{schemaVersion:1,modelId,anchors:[],nodes:[],connections:[],
    renderStyle:{pulseSpeedSceneUnitsPerSecond:1.6,energizedColor:'#35efac'},
    simulationPresets:[{id:'grid_off',availableSources:[],closedSwitches:[],expectedEnergizedEdges:[]}]};
  const used=new Set();
  if(!authored)for(const point of context.points){
    const lines=nodes.linePaths?.filter(l=>l.id===point.sourcePathId)??[];
    const line=lines.length===1?lines[0]:null;
    // Missing or ambiguous paths never produce a made-up connection.
    if(!line||line.floorId!==point.floorId||line.mode!==3||line.vertices.length<2||
        ![0,line.vertices.length-1].includes(point.sourceEndpointIndex)||
        context.points.filter(p=>p.sourcePathId===line.id).length!==1)continue;
    const vs=point.sourceEndpointIndex===0?[...line.vertices].reverse():[...line.vertices];
    if(vs.some(a=>a.length!==3||!a.every(Number.isFinite))||norm(delta(vs.at(-1),point.position))>1e-6)continue;
    const id='cad_'+point.id,group=doc.nodes.find(n=>n.name===context.floors.find(f=>f.id===point.floorId).groupNodeName);
    assert(group&&group.children&&!used.has(id));used.add(id);
    const add=n=>{group.children.push(doc.nodes.length);doc.nodes.push(n);};
    const anchorPath=vs.map((position,i)=>{
      const key=id+'_a'+i,gltfNodeName='anchor_'+key;
      add({name:gltfNodeName,translation:position});
      network.anchors.push({id:key,gltfNodeName,position});return key;
    });
    const from=id+'_source',to=id+'_load';
    network.nodes.push({id:from,kind:'supply',anchor:anchorPath[0],floorId:point.floorId},
      {id:to,kind:'load',anchor:anchorPath.at(-1),floorId:point.floorId});
    network.connections.push({id,from,to,anchorPath,switchId:id,sourceId:from});
    for(const slot of slots)if(slot.pointId===point.id)slot.connectionId=id;
    // Rename the existing line node without duplicating the underlying geometry.
    const original=doc.nodes.find(n=>n.name===line.nodeName), mesh=doc.meshes[original.mesh];
    assert(mesh.primitives.length===1&&mesh.primitives[0].mode===3,'Split multi-primitive CAD lines before binding');
    assert(group.children.includes(doc.nodes.indexOf(original)));
    const name='swytcho_wire__'+id+'__base';
    const oldName=original.name;
    original.name=name;line.nodeName=name;
    if(meta.has(oldName))meta.get(oldName).nodeName=name;
    const parts=phases(vs,0.035/context.metersPerModelUnit);
    for(const [i,values] of parts.entries()){
      const data=Buffer.alloc(values.length*4),min=[Infinity,Infinity,Infinity],max=min.map(x=>-x);
      values.forEach((val,j)=>{const f=Math.fround(val);data.writeFloatLE(f,j*4);const k=j%3;min[k]=Math.min(min[k],f);max[k]=Math.max(max[k],f);});
      const view=doc.bufferViews.push({buffer:0,byteOffset:offset,byteLength:data.length,target:34962})-1;
      chunks.push(data);offset+=data.length;
      const pos=doc.accessors.push({bufferView:view,componentType:5126,count:values.length/3,type:'VEC3',min,max})-1;
      const meshId=doc.meshes.push({primitives:[{attributes:{POSITION:pos},material,mode:4}]})-1;
      add({name:'swytcho_wire__'+id+'__phase_'+i,mesh:meshId});
    }
  }
  const assets=catalog.appliances.filter(a=>slots.some(s=>s.applianceId===a.id)).map(a=>({
    id:a.id,label:a.label,category:a.category,displayName:a.displayName,geometrySha256:a.geometrySha256}));
  network.placementProfile={version:1,modelId,assets,floors,rooms,slots,topology:authored?'authored':'inferred_cad'};
  assert(Number.isFinite(config.camera.frontYawDegrees)&&Math.abs(config.camera.frontYawDegrees)<=360);
  config.runtimePlacement=true;config.inventorySlots=true;
  if(!authored)config.electricalMapping={...config.electricalMapping,status:'inferred_cad',flowEnabled:true,verifiedConnectionCount:0};
  assert(new Set(doc.nodes.map(n=>n.name)).size===doc.nodes.length);
  readHomeProfile(network.placementProfile,parseElectricalNetwork(network,modelId));
  const geometry=encodeGLB(doc,Buffer.concat(chunks));
  const files=new Map([['geometry.glb',geometry],['nodes.json',json(nodes)],['config.json',json(config)],['electrical_network.json',json(network)]]);
  for(const [name,data] of files)assert(data.length<=(name==='geometry.glb'?50:4)*1024*1024,name+' too large');
  files.set('manifest.json',json({format:'swytcho-modelpack',version:1,modelId,geometry:'geometry.glb',nodeMap:'nodes.json',
    configuration:'config.json',electricalNetwork:'electrical_network.json',geometrySha256:sha(geometry),
    filesSha256:Object.fromEntries([...files].map(([k,v])=>[k,sha(v)]))}));
  return {archive:writeZip(files),network,config,nodes,doc};
}
if(require.main===module){
  const [input,optionsFile,output,catalogFile,assetDir]=process.argv.slice(2);
  assert(input&&optionsFile&&output&&path.resolve(input)!==path.resolve(output),'Supply base.modelpack options.json output.modelpack [catalog.json] [assetDir]');
  const catalog=parseApplianceCatalog(catalogFile?JSON.parse(fs.readFileSync(catalogFile)):require('../core/appliances/applianceCatalog.json'));
  const r=build(readBuilding(input),JSON.parse(fs.readFileSync(optionsFile)),catalog,assetDir||path.resolve(__dirname,'../../../../android/app/src/main/assets/v20-appliances'));
  fs.writeFileSync(output,r.archive);
  console.log(output,r.archive.length,'bytes',r.network.placementProfile.slots.length,'eligible mounts',r.network.connections.length,'branches',r.network.placementProfile.topology);
}
module.exports={build,readBuilding};
