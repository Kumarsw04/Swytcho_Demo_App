// Node 24+ (type stripping and synchronous extensionless ESM resolution).
// Usage: node --experimental-strip-types <this file> [base.modelpack] [native-fixture-dir]
// The optional fixture directory contains request-N.json and result-N/*.json/.glb
// produced by the Android composer (or a JVM harness); no Android runtime is claimed.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registerHooks}=require('node:module');
registerHooks({resolve(spec,ctx,next){
  // Mirror Metro's extensionless TS resolution without changing production imports.
  if(spec.startsWith('.')&&!path.extname(spec)&&ctx.parentURL?.endsWith('.ts')){
    try{return next(spec+'.ts',ctx)}catch{}
  }
  return next(spec,ctx);
}});
const {parseApplianceCatalog,parseApplianceInventory}=require('../core/appliances/applianceCatalogCore.ts');
const {createRuntimePlacementRequest,RUNTIME_SOURCE_PREFIX}=require('../core/placement/runtimePlacementCore.ts');
const {parseElectricalNetwork,evaluateElectricalNetwork,getConnectionRoute}=require('../core/electrical/electricalNetwork.ts');
const {readPack,decodeGLB}=require('../tools/composePlacementPreview.cjs');
const ctx=require('../../home/data/flatRuntimeContext.json');
const cat=parseApplianceCatalog(require('../core/appliances/applianceCatalog.json'));
const json=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const base=process.argv[2]?readPack(process.argv[2]):null;
const original=base?decodeGLB(base.geometry):null;
if(base) for(const k of Object.keys(ctx.hashes))assert.equal(ctx.hashes[k],base.manifest.filesSha256[k]);
const specs=[[],[['ac','ground']],[['tv','first']],[['ac','ground'],['tv','first']],
  [['ac','ground'],['ac','first'],['tv','second'],['tv','second']],
  Array.from({length:12},(_,i)=>[i%2?'ac':'tv',null]),
  Array.from({length:12},()=>['tv','ground'])];
for(let i=0;i<specs.length;i++){
  const inv=parseApplianceInventory({schemaVersion:1,buildingModelId:ctx.context.modelId,
    appliances:specs[i].map(([id,floorId],j)=>({instanceId:'input_'+(j+1),applianceId:cat.appliances.find(a=>a.category===id).id,floorId}))},
    cat,ctx.context.modelId,ctx.context.floors.map(f=>f.id));
  const result=createRuntimePlacementRequest('https://example.test/house_007_v3.modelpack',ctx,cat,inv,i);
  assert.equal(result.plan.placements.length+result.plan.unplaced.length,specs[i].length);
  assert.equal(new Set(result.plan.placements.map(p=>p.candidatePointId)).size,result.plan.placements.length);
  assert.equal(new Set(result.plan.placements.map(p=>p.sourcePathId)).size,result.plan.placements.length);
  assert.equal(result.modelPath,createRuntimePlacementRequest('https://example.test/house_007_v3.modelpack',ctx,cat,inv,i).modelPath);
  const req=JSON.parse(result.modelPath.slice(RUNTIME_SOURCE_PREFIX.length));
  const fixture=process.argv[3]&&path.join(process.argv[3],'result-'+i);
  if(fixture&&fs.existsSync(fixture)){
    assert(original,'Need original ModelPack to verify native fixtures');
    const {doc,bin}=decodeGLB(fs.readFileSync(path.join(fixture,'geometry.glb')));
    const meta=json(path.join(fixture,'nodes.json')),conf=json(path.join(fixture,'config.json'));
    const network=parseElectricalNetwork(json(path.join(fixture,'electrical_network.json')),req.modelId);
    assert.equal(meta.modelId,req.modelId);assert.equal(conf.modelId,req.modelId);
    assert(bin.subarray(0,original.bin.length).equals(original.bin));
    assert.equal(new Set(doc.nodes.map(n=>n.name)).size,doc.nodes.length);
    for(const v of doc.bufferViews)assert((v.byteOffset??0)+v.byteLength<=bin.length);
    for(const a of doc.accessors)assert(doc.bufferViews[a.bufferView]);
    for(const m of doc.meshes)for(const p of m.primitives){
      if(p.material!==undefined)assert(doc.materials[p.material]);
      for(const x of Object.values(p.attributes))assert(doc.accessors[x]);
      if(p.indices!==undefined)assert(doc.accessors[p.indices]);
    }
    for(const n of doc.nodes){if(n.mesh!==undefined)assert(doc.meshes[n.mesh]);for(const c of n.children??[])assert(doc.nodes[c]);}
    assert.equal(network.connections.length,req.placements.length);
    assert.equal(conf.placementPlan.placements.length,req.placements.length);
    const selectedAssets=new Set(req.placements.map(p=>p.applianceId));
    const meshes=Array.from(selectedAssets).reduce((n,id)=>n+decodeGLB(readPack(path.resolve(__dirname,'../../../../android/app/src/main/assets/v20-appliances/'+id+'.modelpack')).geometry).doc.meshes.length,0);
    assert.equal(doc.meshes.length,original.doc.meshes.length+meshes+4*req.placements.length);
    const allSources=new Set(network.nodes.filter(n=>n.kind==='supply').map(n=>n.id));
    const switches=new Set(network.connections.map(n=>n.switchId));
    assert.equal(evaluateElectricalNetwork(network,{availableSources:allSources,closedSwitches:switches}).energizedConnectionIds.size,req.placements.length);
    assert.equal(evaluateElectricalNetwork(network,{availableSources:new Set(),closedSwitches:switches}).energizedConnectionIds.size,0);
    for(const p of req.placements){
      const floor=doc.nodes.find(n=>n.name===p.floorGroupNodeName);
      const root=doc.nodes.findIndex(n=>n.name==='placed_'+p.instanceId);
      assert(floor.children.includes(root));assert.deepEqual(doc.nodes[root].translation,p.translation);
      const entry=meta.nodes.find(n=>n.nodeName==='placed_'+p.instanceId);
      assert(entry.selectable);assert.equal(entry.floorId,p.floorId);
      const state=evaluateElectricalNetwork(network,{availableSources:allSources,closedSwitches:new Set([p.instanceId])});
      assert.deepEqual(state.energizedConnectionIds,new Set(['branch_'+p.instanceId]));
      const route=getConnectionRoute(network,'branch_'+p.instanceId);
      assert.deepEqual(route.at(-1),p.translation);
      const cad=base.nodes.linePaths.find(x=>x.id===p.sourcePathId);
      const point=base.config.spatialPlacement.placementPoints.find(x=>x.id===p.candidatePointId);
      assert.deepEqual(route.slice(0,-1),point.sourceEndpointIndex===0?[...cad.vertices].reverse():cad.vertices);
      for(let phase=0;phase<4;phase++){
        const ni=doc.nodes.findIndex(n=>n.name==='swytcho_wire__branch_'+p.instanceId+'__phase_'+phase);
        assert(floor.children.includes(ni));
        const prim=doc.meshes[doc.nodes[ni].mesh].primitives[0],acc=doc.accessors[prim.attributes.POSITION],v=doc.bufferViews[acc.bufferView];
        assert(acc.count>0&&acc.count%3===0);assert.equal(v.byteLength,acc.count*12);
        for(let k=0;k<acc.count*3;k++)assert(Number.isFinite(bin.readFloatLE(v.byteOffset+k*4)));
      }
    }
    assert.equal(conf.spatialPlacement.placementPoints.filter(x=>x.occupancy==='assigned_visual_preview').length,req.placements.length);
  }
  console.log('PASS runtime case',i,result.plan.placements.length,'placed',result.plan.unplaced.length,'unplaced',fixture&&fs.existsSync(fixture)?'| native composer output audited':'| planner audited');
}
