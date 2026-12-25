// Offline visual demo composer for the current simple static ModelPack contract.
// Node 22.13+: --experimental-strip-types. No native / Metro dependency.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {inflateRawSync,deflateRawSync,crc32}=require('node:zlib');
const {parseApplianceCatalog,parseApplianceInventory,findAppliance}=require('../core/appliances/applianceCatalogCore.ts');
const {planAppliancePlacement}=require('../core/placement/appliancePlacementCore.ts');
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=x=>Buffer.from(JSON.stringify(x,null,2)+'\n');
const names=['geometry.glb','nodes.json','config.json','manifest.json'];
const max=50*1024*1024;

// ModelPack V1, four-entry geometry-only ZIP. Reject unknown entries, large
// payloads, missing hashes, CRC mismatch, encrypted data and malformed bounds.
function readPack(file){
  const bytes=fs.readFileSync(file);
  assert(bytes.length>=22&&bytes.length<=max);
  let end=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){
    if(bytes.readUInt32LE(i)===0x06054b50&&i+22+bytes.readUInt16LE(i+20)===bytes.length){end=i;break;}
  }
  assert(end>=0&&bytes.readUInt16LE(end+4)===0&&bytes.readUInt16LE(end+6)===0);
  const count=bytes.readUInt16LE(end+10),cd=bytes.readUInt32LE(end+16);
  assert.equal(count,4,'Expected a geometry-only four-entry ModelPack');
  assert.equal(bytes.readUInt16LE(end+8),count);assert.equal(cd+bytes.readUInt32LE(end+12),end);
  let cursor=cd,total=0;const entries=new Map(),ranges=[];
  for(let i=0;i<count;i++){
    assert(cursor+46<=end&&bytes.readUInt32LE(cursor)===0x02014b50);
    const flags=bytes.readUInt16LE(cursor+8),method=bytes.readUInt16LE(cursor+10),crc=bytes.readUInt32LE(cursor+16);
    const compressed=bytes.readUInt32LE(cursor+20),size=bytes.readUInt32LE(cursor+24);
    const nl=bytes.readUInt16LE(cursor+28),xl=bytes.readUInt16LE(cursor+30),cl=bytes.readUInt16LE(cursor+32),local=bytes.readUInt32LE(cursor+42);
    const next=cursor+46+nl+xl+cl;
    assert(next<=end);
    const name=bytes.toString('utf8',cursor+46,cursor+46+nl);
    assert(names.includes(name)&&!entries.has(name)&&(flags&0x41)===0&&(method===0||method===8));
    assert(((bytes.readUInt32LE(cursor+38)>>>16)&0xf000)!==0xa000);
    total+=size;assert(size>0&&size<=(name==='geometry.glb'?max:4*1024*1024)&&total<=80*1024*1024);
    assert(local+30<=cd&&bytes.readUInt32LE(local)===0x04034b50);
    const localNl=bytes.readUInt16LE(local+26),start=local+30+localNl+bytes.readUInt16LE(local+28);
    assert(start+compressed<=cd&&bytes.toString('utf8',local+30,local+30+localNl)===name&&bytes.readUInt16LE(local+8)===method&&bytes.readUInt16LE(local+6)===flags);
    assert(ranges.every(([a,z])=>start+compressed<=a||local>=z));ranges.push([local,start+compressed]);
    const data=method===0?bytes.subarray(start,start+compressed):inflateRawSync(bytes.subarray(start,start+compressed),{maxOutputLength:size});
    assert.equal(data.length,size);assert.equal(crc32(data),crc);
    entries.set(name,data);cursor=next;
  }
  assert.equal(cursor,end);assert(names.every(n=>entries.has(n)));
  const manifest=JSON.parse(entries.get('manifest.json'));
  assert.equal(manifest.format,'swytcho-modelpack');assert.equal(manifest.version,1);
  for(const n of names.filter(x=>x!=='manifest.json'))assert.equal(sha(entries.get(n)),manifest.filesSha256[n],n+' hash mismatch');
  assert.equal(sha(entries.get('geometry.glb')),manifest.geometrySha256);
  const config=JSON.parse(entries.get('config.json')),nodes=JSON.parse(entries.get('nodes.json'));
  assert.equal(config.schemaVersion,2);assert.equal(nodes.schemaVersion,2);
  assert.equal(config.modelId,manifest.modelId);assert.equal(nodes.modelId,manifest.modelId);
  return {manifest,config,nodes,geometry:entries.get('geometry.glb')};
}
function writeZip(entries){
  let offset=0;const locals=[],central=[];
  for(const [name,data] of entries){
    const n=Buffer.from(name),d=deflateRawSync(data),crc=crc32(data),l=Buffer.alloc(30),c=Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt16LE(8,8);l.writeUInt32LE(crc,14);l.writeUInt32LE(d.length,18);l.writeUInt32LE(data.length,22);l.writeUInt16LE(n.length,26);
    c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(8,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(d.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
    locals.push(l,n,d);central.push(c,n);offset+=l.length+n.length+d.length;
  }
  const cd=Buffer.concat(central),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(entries.size,8);e.writeUInt16LE(entries.size,10);e.writeUInt32LE(cd.length,12);e.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,cd,e]);
}
function decodeGLB(b){
  assert(b.length>=28&&b.toString('ascii',0,4)==='glTF'&&b.readUInt32LE(4)===2&&b.readUInt32LE(8)===b.length&&b.readUInt32LE(16)===0x4e4f534a);
  const length=b.readUInt32LE(12),offset=20+length,doc=JSON.parse(b.subarray(20,offset));
  assert(offset+8<=b.length&&b.readUInt32LE(offset+4)===0x004e4942&&offset+8+b.readUInt32LE(offset)===b.length);
  const bin=b.subarray(offset+8);
  assert(doc.buffers.length===1&&!doc.buffers[0].uri&&doc.buffers[0].byteLength<=bin.length&&bin.length-doc.buffers[0].byteLength<4);
  return {doc,bin};
}
function encodeGLB(doc,bin){
  doc.buffers[0].byteLength=bin.length;
  const payload=Buffer.from(JSON.stringify(doc)),pad=Buffer.alloc((4-payload.length%4)%4,0x20),binPad=Buffer.alloc((4-bin.length%4)%4),h=Buffer.alloc(20),bh=Buffer.alloc(8);
  h.write('glTF');h.writeUInt32LE(2,4);h.writeUInt32LE(h.length+payload.length+pad.length+bh.length+bin.length+binPad.length,8);h.writeUInt32LE(payload.length+pad.length,12);h.writeUInt32LE(0x4e4f534a,16);
  bh.writeUInt32LE(bin.length+binPad.length);bh.writeUInt32LE(0x004e4942,4);
  return Buffer.concat([h,payload,pad,bh,bin,binPad]);
}
function readAccessor(doc,bin,id){
  const a=doc.accessors[id],v=doc.bufferViews[a.bufferView];
  const n=a.type==='VEC3'?3:a.type==='SCALAR'?1:0,step=[5125,5126].includes(a.componentType)?4:a.componentType===5123?2:a.componentType===5121?1:0;
  assert(n&&step&&!a.sparse&&v.buffer===0);
  const stride=v.byteStride||n*step,off=(v.byteOffset||0)+(a.byteOffset||0);
  assert(off+(a.count-1)*stride+n*step<=(v.byteOffset||0)+v.byteLength&&(v.byteOffset||0)+v.byteLength<=bin.length);
  return Array.from({length:a.count},(_,i)=>Array.from({length:n},(_,k)=>{
    const o=off+i*stride+k*step;return a.componentType===5126?bin.readFloatLE(o):a.componentType===5125?bin.readUInt32LE(o):a.componentType===5123?bin.readUInt16LE(o):bin[o];
  }));
}
/** Derive face triangle support from the actual geometry; only identity-transform
 * building mesh nodes are accepted in this demo builder. */
function placementContext(pack,calibration){
  const {doc,bin}=decodeGLB(pack.geometry),config=pack.config,floors=config.selectableFloors;
  assert.equal(calibration.buildingModelId,config.modelId);
  assert.equal(calibration.status,'visual_demo_unverified');
  assert(Array.isArray(floors)&&floors.length>0);
  const f0=floors.find(f=>f.id===calibration.lowerFloorId),f1=floors.find(f=>f.id===calibration.upperFloorId);
  if(calibration.metersPerModelUnit===undefined)assert(f0&&f1&&f1.floorSurfaceY>f0.floorSurfaceY&&Number.isFinite(calibration.assumedFloorToFloorMeters)&&calibration.assumedFloorToFloorMeters>0);
  const metersPerModelUnit=calibration.metersPerModelUnit??(calibration.assumedFloorToFloorMeters/(f1.floorSurfaceY-f0.floorSurfaceY));
  assert(Number.isFinite(metersPerModelUnit)&&metersPerModelUnit>0);
  const points=config.spatialPlacement.placementPoints;
  assert(Array.isArray(points));
  const walls=[];
  // Source bounds are calculated from actual vertex accessors below, rather than
  // trusting a provided bounds field for the collision test.
  const solidBounds=[];
  const lookup=new Map(doc.nodes.map(n=>[n.name,n]));
  // Verify the scene tree is static and identity transformed. Source house nodes
  // have only mesh fields or child arrays; any transformed building needs a different importer.
  assert(doc.nodes.every(n=>(n.mesh===undefined&&!n.children?.length)||(!n.translation&&!n.rotation&&!n.scale&&!n.matrix&&!n.skin)));
  const trianglesByWall=new Map();
  for(const node of doc.nodes){
    if(node.mesh===undefined)continue;
    const triangles=[],min=[Infinity,Infinity,Infinity],maxVal=[-Infinity,-Infinity,-Infinity];
    for(const p of doc.meshes[node.mesh].primitives){
      if((p.mode??4)!==4)continue;
      const vertices=readAccessor(doc,bin,p.attributes.POSITION);
      assert(vertices.every(v=>v.every(Number.isFinite)));
      const ix=p.indices===undefined?vertices.map((_,i)=>i):readAccessor(doc,bin,p.indices).flat();
      assert(ix.length%3===0&&ix.every(i=>Number.isInteger(i)&&i>=0&&i<vertices.length));
      for(const i of ix){const v=vertices[i];for(let axis=0;axis<3;axis++){min[axis]=Math.min(min[axis],v[axis]);maxVal[axis]=Math.max(maxVal[axis],v[axis]);}}
      for(let i=0;i<ix.length;i+=3)triangles.push(ix.slice(i,i+3).map(index=>vertices[index]));
    }
    if(triangles.length){solidBounds.push({nodeName:node.name,min,max:maxVal});trianglesByWall.set(node.name,triangles);}
  }
  for(const point of points){
    assert(lookup.has(point.wallNodeName)&&lookup.has(point.gltfNodeName),'Candidate references unknown geometry');
    const n=point.wallNormal,axis=n[0]!==0?0:2,tangent=axis===0?2:0,plane=point.wallSurfacePosition[axis];
    if(walls.some(w=>w.nodeName===point.wallNodeName&&w.axis===axis&&Math.abs(w.plane-plane)<1e-7))continue;
    const triangles=(trianglesByWall.get(point.wallNodeName)||[]).filter(t=>t.every(v=>Math.abs(v[axis]-plane)<1e-7)).map(t=>t.map(v=>[v[tangent],v[1]]));
    walls.push({nodeName:point.wallNodeName,axis,plane,triangles});
  }
  const angle=config.camera?.frontYawDegrees;
  const frontDirection=typeof angle==='number'&&Number.isFinite(angle)?[Math.sin(angle*Math.PI/180),0,-Math.cos(angle*Math.PI/180)]:undefined;
  return {modelId:config.modelId,metersPerModelUnit,scaleStatus:'visual_demo_unverified',frontDirection,floors,points,walls,solidBounds};
}
function validateSimpleAsset(doc){
  assert(!doc.skins?.length&&!doc.animations?.length&&!doc.images?.length&&!doc.textures?.length&&!doc.cameras?.length,'Only simple static untextured appliance GLBs are supported in V21A');
  assert(doc.buffers.length===1&&doc.scenes.length===1);
  assert(doc.nodes.every(n=>!n.skin&&!n.camera&&!n.extensions));
  assert(doc.accessors.every(a=>!a.sparse&&!a.extensions&&Number.isInteger(a.bufferView)));
  assert(doc.bufferViews.every(v=>v.buffer===0&&!v.extensions));
  assert(doc.meshes.every(m=>!m.weights&&!m.extensions&&m.primitives.every(p=>!p.targets&&!p.extensions)));
  assert(doc.materials.every(m=>!JSON.stringify(m).includes('Texture"')),'Textured appliance material not supported');
}
function compose(base,catalog,plan,assetDir,templates=false){
  const decoded=decodeGLB(base.geometry),doc=decoded.doc,originalBin=decoded.bin;
  const binChunks=[originalBin],appended=new Map();
  let binSize=originalBin.length;
  const nodes=structuredClone(base.nodes),config=structuredClone(base.config);
  const variantId=base.config.modelId+'_placement_v21';
  assert(!config.placementPlan,'Start from uncomposed building');
  function sharedGeometry(asset){
    if(appended.has(asset.id))return appended.get(asset.id);
    const pack=readPack(path.join(assetDir,asset.modelPackFile));
    assert.equal(pack.manifest.modelId,asset.modelId);
    assert.equal(sha(pack.geometry),asset.geometrySha256);
    const {doc:a,bin}=decodeGLB(pack.geometry);validateSimpleAsset(a);
    const offset={b:doc.bufferViews.length,a:doc.accessors.length,m:doc.materials.length,mesh:doc.meshes.length};
    const baseByte=binSize;assert.equal(baseByte%4,0);
    binChunks.push(bin);binSize+=bin.length;
    for(const v of a.bufferViews)doc.bufferViews.push({...v,buffer:0,byteOffset:(v.byteOffset||0)+baseByte});
    for(const v of a.accessors)doc.accessors.push({...v,bufferView:v.bufferView+offset.b});
    doc.materials.push(...a.materials);
    for(const m of a.meshes)doc.meshes.push({...m,primitives:m.primitives.map(p=>{
      const q={...p,attributes:Object.fromEntries(Object.entries(p.attributes).map(([k,i])=>[k,i+offset.a]))};
      if(p.indices!==undefined)q.indices=p.indices+offset.a;
      if(p.material!==undefined)q.material=p.material+offset.m;
      return q;
    })});
    doc.extensionsUsed=[...new Set([...(doc.extensionsUsed||[]),...(a.extensionsUsed||[])])];
    const required=[...new Set([...(doc.extensionsRequired||[]),...(a.extensionsRequired||[])])];
    if(required.length)doc.extensionsRequired=required;else delete doc.extensionsRequired;
    const assetRoot=a.scenes[a.scene||0].nodes[0];
    assert(a.scenes[a.scene||0].nodes.length===1&&a.nodes[assetRoot].name===asset.rootNodeName);
    const v={doc:a,meshOffset:offset.mesh,assetRoot};
    appended.set(asset.id,v);return v;
  }
  const applied=[];
  for(const p of plan.placements){
    const asset=findAppliance(catalog,p.applianceId),a=sharedGeometry(asset);
    const parent=doc.nodes.find(n=>n.name===p.floorGroupNodeName);
    assert(parent&&Array.isArray(parent.children));
    const offset=doc.nodes.length,rootName='placed_'+p.instanceId;
    assert(!doc.nodes.some(n=>n.name===rootName));
    for(let i=0;i<a.doc.nodes.length;i++){
      const n=a.doc.nodes[i],root=i===a.assetRoot;
      const q={...n,name:root?rootName:rootName+'_'+i};
      if(n.children)q.children=n.children.map(c=>c+offset);
      if(n.mesh!==undefined)q.mesh=n.mesh+a.meshOffset;
      if(root){q.translation=p.translation;q.rotation=p.rotation;q.scale=[p.scale,p.scale,p.scale];}
      doc.nodes.push(q);
      nodes.nodes.push({nodeName:q.name,assetKey:root?p.instanceId:'',category:root?asset.category:'geometry',group:p.floorId,floorId:p.floorId,selectable:false,placementInstanceId:p.instanceId});
    }
    parent.children.push(offset+a.assetRoot);
    const point=config.spatialPlacement.placementPoints.find(x=>x.id===p.candidatePointId);
    if(templates){applied.push({...p,applianceRootNodeName:rootName});continue;}
    assert(point&&point.occupancy==='unassigned');
    point.occupancy='assigned_visual_preview';point.placementInstanceId=p.instanceId;
    applied.push({...p,applianceRootNodeName:rootName});
  }
  const geometry=encodeGLB(doc,Buffer.concat(binChunks));
  assert(decodeGLB(geometry).bin.subarray(0,originalBin.length).equals(originalBin));
  assert.equal(new Set(doc.nodes.map(n=>n.name)).size,doc.nodes.length);
  nodes.modelId=variantId;
  config.modelId=variantId;config.displayName='Flat demonstration · appliance placement';
  config.source={...config.source,applianceCount:applied.length};
  config.placementPlan={...plan,variantModelId:variantId,placements:applied};
  config.electricalMapping={...config.electricalMapping,flowEnabled:false,verifiedConnectionCount:0};
  const entries=new Map([['geometry.glb',geometry],['nodes.json',json(nodes)],['config.json',json(config)]]);
  entries.set('manifest.json',json({format:'swytcho-modelpack',version:1,modelId:variantId,geometry:'geometry.glb',nodeMap:'nodes.json',configuration:'config.json',geometrySha256:sha(geometry),filesSha256:Object.fromEntries([...entries].map(([n,b])=>[n,sha(b)]))}));
  return {archive:writeZip(entries),plan:config.placementPlan,variantId,geometry,nodes};
}
function main(){
  const [baseFile,inventoryFile,calibrationFile,outFile,planFile]=process.argv.slice(2);
  assert(baseFile&&inventoryFile&&calibrationFile&&outFile&&planFile,'Usage: composePlacementPreview.cjs base.modelpack inventory.json calibration.json output.modelpack plan.json');
  assert(path.resolve(baseFile)!==path.resolve(outFile),'Do not overwrite original building');
  const root=path.resolve(__dirname,'../../../..'),catalog=parseApplianceCatalog(require('../core/appliances/applianceCatalog.json'));
  const base=readPack(baseFile),context=placementContext(base,JSON.parse(fs.readFileSync(calibrationFile)));
  const inventory=parseApplianceInventory(JSON.parse(fs.readFileSync(inventoryFile)),catalog,base.config.modelId,context.floors.map(f=>f.id));
  const plan=planAppliancePlacement(context,catalog,inventory);
  const result=compose(base,catalog,plan,path.join(root,'android/app/src/main/assets/v20-appliances'));
  fs.writeFileSync(outFile,result.archive);fs.writeFileSync(planFile,json(result.plan));
  console.log(JSON.stringify({variant:result.variantId,placed:plan.placements.map(p=>({instanceId:p.instanceId,point:p.candidatePointId,floor:p.floorId,height:p.heightFraction})),unplaced:plan.unplaced,metersPerModelUnit:context.metersPerModelUnit},null,2));
}
if(require.main===module)main();
module.exports={readPack,decodeGLB,placementContext,compose,encodeGLB,writeZip};
