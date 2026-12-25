// Offline regression tests against the original building and composed preview.
// node --experimental-strip-types .../appliancePlacementAudit.cjs base.modelpack composed.modelpack
const assert=require('node:assert/strict'),path=require('node:path');
const {readPack,decodeGLB,placementContext,compose}=require('../tools/composePlacementPreview.cjs');
const {parseApplianceCatalog,parseApplianceInventory,findAppliance}=require('../core/appliances/applianceCatalogCore.ts');
const {planAppliancePlacement}=require('../core/placement/appliancePlacementCore.ts');
const [baseFile,variantFile]=process.argv.slice(2);
assert(baseFile&&variantFile,'Pass base and composed ModelPack paths');
const catalog=parseApplianceCatalog(require('../core/appliances/applianceCatalog.json'));
const base=readPack(baseFile),variant=readPack(variantFile),calibration=require('../../home/data/flatDemoCalibration.json');
const context=placementContext(base,calibration);
const inventory=parseApplianceInventory(require('../../home/data/flatDemoInventory.json'),catalog,base.config.modelId,context.floors.map(f=>f.id));
const plan=planAppliancePlacement(context,catalog,inventory);
const expected=require('../../home/data/flatDemoPlacementPlan.json');
const close=(a,b)=>assert(Math.abs(a-b)<1e-6);
const overlap=(a,b)=>[0,1,2].every(i=>Math.min(a.max[i],b.max[i])-Math.max(a.min[i],b.min[i])>1e-7);
let count=0;
function test(n,f){f();count++;console.log('PASS: '+n);}
test('all 90 geometry candidates preserved and two inventory appliances placed',()=>{
  assert.equal(context.points.length,90);assert.equal(plan.placements.length,inventory.appliances.length);assert.equal(plan.unplaced.length,0);
});
test('placements honour requested floors and catalogue height ranges',()=>{
  for(const p of plan.placements){
    assert.equal(p.floorId,inventory.appliances.find(x=>x.instanceId===p.instanceId).floorId);
    const a=findAppliance(catalog,p.applianceId);
    assert(p.heightFraction>=a.mounting.heightFraction.min&&p.heightFraction<=a.mounting.heightFraction.max);
  }
});
test('orientations align outward with actual wall normals',()=>{
  for(const p of plan.placements){
    const n=context.points.find(x=>x.id===p.candidatePointId).wallNormal;
    const [x,y,z,w]=p.rotation;
    close(x,0);close(z,0);close(Math.hypot(x,y,z,w),1);
    close(2*y*w,n[0]);close(1-2*y*y,n[2]);
    assert(p.mountStandOffMeters>=0.002&&p.mountStandOffMeters<=0.100001);
  }
});
test('visual footprints avoid all other solid geometry and each other',()=>{
  for(const p of plan.placements)
    assert(!context.solidBounds.some(s=>s.nodeName!==p.wallNodeName&&overlap(s,p.clearanceBounds)));
  for(let i=0;i<plan.placements.length;i++)for(let j=i+1;j<plan.placements.length;j++)assert(!overlap(plan.placements[i].clearanceBounds,plan.placements[j].clearanceBounds));
});
test('plan independent of input inventory ordering',()=>{
  assert.deepEqual(planAppliancePlacement(context,catalog,{...inventory,appliances:[...inventory.appliances].reverse()}),plan);
});
test('occupied point is skipped',()=>{
  const id=plan.placements[0].candidatePointId;
  const reduced={...context,points:context.points.map(p=>p.id===id?{...p,occupancy:'occupied'}:p)};
  assert(!planAppliancePlacement(reduced,catalog,inventory).placements.some(p=>p.candidatePointId===id));
});
test('insufficient wall support rejects the affected appliance',()=>{
  const p=plan.placements[0],reduced={...context,points:context.points.filter(x=>x.id===p.candidatePointId),walls:[]};
  assert.equal(planAppliancePlacement(reduced,catalog,inventory).placements.length,0);
});
test('large obstructing solid cannot be bypassed',()=>{
  const p=plan.placements[0],solid={...p.clearanceBounds,nodeName:'test_obstruction'};
  const reduced={...context,points:context.points.filter(x=>x.id===p.candidatePointId),solidBounds:[...context.solidBounds,solid]};
  assert.equal(planAppliancePlacement(reduced,catalog,inventory).placements.length,0);
});
test('oversize appliance rejected instead of forced into a point',()=>{
  const c={...catalog,appliances:catalog.appliances.map(a=>({...a,dimensionsMeters:{width:100,height:100,depth:100}}))};
  assert.equal(planAppliancePlacement(context,c,inventory).placements.length,0);
});
test('a single available point is never reused for two copies',()=>{
  const p=plan.placements[0],instance=inventory.appliances.find(x=>x.instanceId===p.instanceId);
  const result=planAppliancePlacement({...context,points:context.points.filter(x=>x.id===p.candidatePointId)},catalog,{...inventory,appliances:[instance,{...instance,instanceId:'another_instance'}]});
  assert.equal(result.placements.length,1);assert.equal(result.unplaced.length,1);
});
test('wrong building rejected',()=>assert.throws(()=>planAppliancePlacement(context,catalog,{...inventory,buildingModelId:'other_house'})));
test('composed pack manifest, metadata and plan agree',()=>{
  assert.equal(variant.config.modelId,expected.variantModelId);assert.deepEqual(variant.config.placementPlan,expected);
  assert.equal(variant.config.electricalMapping.flowEnabled,false);
  assert.deepEqual(variant.config.selectableFloors,base.config.selectableFloors);
  assert.deepEqual(variant.nodes.linePaths,base.nodes.linePaths);
  assert.equal(variant.config.spatialPlacement.placementPoints.length,90);
  assert.equal(variant.config.spatialPlacement.placementPoints.filter(p=>p.occupancy==='assigned_visual_preview').length,plan.placements.length);
});
test('original binary, mesh and accessor data preserved; new roots beneath correct floors',()=>{
  const a=decodeGLB(base.geometry),b=decodeGLB(variant.geometry);
  assert(b.bin.subarray(0,a.bin.length).equals(a.bin));
  assert.deepEqual(b.doc.meshes.slice(0,a.doc.meshes.length),a.doc.meshes);
  assert.deepEqual(b.doc.accessors.slice(0,a.doc.accessors.length),a.doc.accessors);
  assert.deepEqual(b.doc.bufferViews.slice(0,a.doc.bufferViews.length),a.doc.bufferViews);
  assert.deepEqual(b.doc.materials.slice(0,a.doc.materials.length),a.doc.materials);
  const visited=new Set();
  function visit(i){assert(!visited.has(i)&&b.doc.nodes[i]);visited.add(i);for(const x of b.doc.nodes[i].children||[])visit(x);}
  for(const i of b.doc.scenes[b.doc.scene||0].nodes)visit(i);
  assert.equal(visited.size,b.doc.nodes.length);
  for(const p of expected.placements){
    const i=b.doc.nodes.findIndex(n=>n.name===p.applianceRootNodeName),root=b.doc.nodes[i],floor=b.doc.nodes.find(n=>n.name===p.floorGroupNodeName);
    assert(floor.children.includes(i));assert.deepEqual(root.translation,p.translation);assert.deepEqual(root.rotation,p.rotation);assert.deepEqual(root.scale,[p.scale,p.scale,p.scale]);
  }
  for(const m of b.doc.meshes)for(const p of m.primitives){
    assert(p.material===undefined||b.doc.materials[p.material]);
    assert(p.indices===undefined||b.doc.accessors[p.indices]);
    for(const i of Object.values(p.attributes))assert(b.doc.accessors[i]);
  }
  for(const a of b.doc.accessors)assert(b.doc.bufferViews[a.bufferView]);
  for(const v of b.doc.bufferViews)assert((v.byteOffset||0)+v.byteLength<=b.bin.length);
});
test('deterministic composition produces identical archive bytes',()=>{
  const assets=path.resolve(__dirname,'../../../../android/app/src/main/assets/v20-appliances');
  const result=compose(base,catalog,plan,assets);
  assert(result.archive.equals(require('node:fs').readFileSync(variantFile)));
});
console.log(count+'/'+count+' V21 placement checks passed');
