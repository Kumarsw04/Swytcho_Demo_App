// Run on the distributed demo pack. The second fixture has independent IDs and a shared feeder.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {audit,readArchive,glbJson}=require('./modelPackAudit.cjs');
const {readHomeProfile,planHome,homePower,homeBindings}=require('../core/universal/homeEngine.ts');
const {parseElectricalNetwork,evaluateElectricalNetwork}=require('../core/electrical/electricalNetwork.ts');
const bytes=fs.readFileSync(process.argv[2]);
audit(bytes);
const files=readArchive(bytes),raw=JSON.parse(files.get('electrical_network.json'));
const graph=parseElectricalNetwork(raw),profile=readHomeProfile(raw.placementProfile,graph);
const nodes=JSON.parse(files.get('nodes.json')).nodes,glb=glbJson(files.get('geometry.glb'));
const config=JSON.parse(files.get('config.json'));
assert(Number.isFinite(config.camera.frontYawDegrees));
for(const s of profile.slots){
  const roots=nodes.filter(n=>n.slotId===s.id);
  assert.equal(roots.length,1);
  const [root]=roots;
  assert(root.selectable&&root.assetKey===s.id&&root.applianceId===s.applianceId&&root.floorId===s.floorId);
  const i=glb.nodes.findIndex(n=>n.name===root.nodeName);
  const floor=config.selectableFloors.find(f=>f.id===s.floorId);
  assert(i>=0&&glb.nodes.find(n=>n.name===floor.groupNodeName).children.includes(i));
}
const flow=(net,plan,...ids)=>homePower(net,plan,true,new Set(ids),evaluateElectricalNetwork).energizedConnectionIds;
const inventory={schemaVersion:1,buildingModelId:profile.modelId,roomNames:{area_0_ground_left:'Bedroom',area_1_first_left:'Bedroom'},appliances:[
  {instanceId:'cool',applianceId:'ac_wall_split_v1',floorId:'ground',roomName:' BEDROOM '},
  {instanceId:'screen',applianceId:'tv_wall_flat_v1',floorId:'first',roomId:'area_1_first_right'}
]};
const plan=planHome(profile,inventory);
assert.equal(plan.installed.length,2);
assert.equal(plan.installed.find(x=>x.item.instanceId==='cool').roomName,'Bedroom');
assert.deepEqual(homeBindings(planHome(profile,{...inventory,appliances:[...inventory.appliances].reverse()})),homeBindings(plan));
assert.equal(flow(graph,plan).size,0);
assert.equal(flow(graph,plan,'screen').size,1);
assert.equal(flow(graph,plan,'screen','cool').size,2);
assert.equal(homePower(graph,plan,false,new Set(['cool']),evaluateElectricalNetwork).energizedConnectionIds.size,0);
assert.equal(homeBindings(plan).length,2);
const single=overrides=>planHome(profile,{...inventory,appliances:[{...inventory.appliances[0],...overrides}]});
for(const x of [{floorId:null},{roomName:'unknown'},{floorId:'unknown'},{applianceId:'unknown'}])assert.equal(single(x).installed.length,0);
assert.throws(()=>planHome(profile,{...inventory,buildingModelId:'wrong'}));
assert.throws(()=>planHome(profile,{...inventory,appliances:Array(2).fill(inventory.appliances[0])}));
const crowded=planHome(profile,{...inventory,appliances:Array.from({length:10},(_,i)=>({...inventory.appliances[1],instanceId:'tv'+i}))});
assert.equal(crowded.installed.length,1);
assert.equal(crowded.unplaced.length,9);
console.log('PASS demo mounts, room matching, conflicts, instance identity, power and supply');
const net=parseElectricalNetwork({schemaVersion:1,modelId:'studio',anchors:['s','p','a','b'].map((id,i)=>({id,position:[i,0,0],gltfNodeName:'anchor_'+id})),
 nodes:['s','p','a','b'].map((id,i)=>({id,anchor:id,kind:['supply','panel','load','load'][i]})),
 connections:[['s','p'],['p','a'],['p','b']].map(([from,to])=>({id:'edge_'+to,from,to,switchId:'switch_'+to,anchorPath:[from,to]})),
 simulationPresets:[{id:'normal',availableSources:['s'],closedSwitches:['switch_p']}],renderStyle:{}});
const other=readHomeProfile({version:1,modelId:'studio',topology:'authored',floors:[{id:'loft',ordinal:0,label:'Loft'}],
 rooms:[{id:'r',name:'Work room',kind:'room',floorId:'loft'}],
 assets:[{id:'monitor',label:'Display',displayName:'Display',category:'display',geometrySha256:'a'.repeat(64)}],
 slots:['a','b','c'].map((id,i)=>({id,pointId:'mount_'+id,roomId:'r',floorId:'loft',applianceId:'monitor',
 priority:i,bounds:{min:[2*i,0,0],max:[2*i+1,1,1]},connectionId:i===2?null:'edge_'+id}))},net);
const studio=planHome(other,{schemaVersion:1,buildingModelId:'studio',appliances:['item1','item2','item3'].map(instanceId=>({instanceId,roomName:'work  ROOM',applianceId:'monitor'}))});
assert.equal(studio.installed.length,3);
assert.deepEqual(flow(net,studio,'item1','item2','item3'),new Set(['edge_p','edge_a','edge_b']));
assert.deepEqual(flow(net,studio,'item1'),new Set(['edge_p','edge_a']));
assert.equal(flow(net,studio,'item3').size,0);
assert.equal(flow({...net,simulationPresets:[{...net.simulationPresets[0],closedSwitches:[]}]},studio,'item1').size,0);
console.log('PASS synthetic second profile, different category, shared feeder, open breaker, missing path');
