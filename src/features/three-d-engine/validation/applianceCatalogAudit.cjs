// V20 zero-dependency offline preflight. Node 22.13+; run with --experimental-strip-types.
// This checks the bundled catalogue packs; it does not replace the electrical-network audit.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {inflateRawSync} = require('node:zlib');
const {parseApplianceCatalog,parseApplianceInventory,findAppliance} = require('../core/appliances/applianceCatalogCore.ts');
const root = path.resolve(__dirname,'../../../..');
const assets = path.join(root,'android/app/src/main/assets/v20-appliances');
const raw = require('../core/appliances/applianceCatalog.json');
const rawInventory = require('../../home/data/flatDemoInventory.json');
const catalog = parseApplianceCatalog(raw);
const inventory = parseApplianceInventory(rawInventory,catalog,'house_007',['ground','first','second']);
const sha = b=>createHash('sha256').update(b).digest('hex');
const clone = x=>JSON.parse(JSON.stringify(x));
let count=0;
function test(name,fn){fn();count++;console.log('PASS: '+name);}
function zipEntries(file){
  const b=fs.readFileSync(file),e=b.length-22;
  assert.equal(b.readUInt32LE(e),0x06054b50);
  assert.equal(b.readUInt16LE(e+20),0,'Unexpected ZIP comment');
  const n=b.readUInt16LE(e+10);
  const centralSize=b.readUInt32LE(e+12),centralStart=b.readUInt32LE(e+16);
  assert.equal(centralStart+centralSize,e);
  let offset=centralStart;
  const entries=new Map();
  for(let i=0;i<n;i++){
    assert.equal(b.readUInt32LE(offset),0x02014b50);
    const method=b.readUInt16LE(offset+10),size=b.readUInt32LE(offset+20),plain=b.readUInt32LE(offset+24);
    const nameLength=b.readUInt16LE(offset+28),extra=b.readUInt16LE(offset+30),comment=b.readUInt16LE(offset+32);
    const local=b.readUInt32LE(offset+42),name=b.subarray(offset+46,offset+46+nameLength).toString();
    assert(!entries.has(name)&&['geometry.glb','nodes.json','config.json','manifest.json'].includes(name));
    assert.equal(b.readUInt32LE(local),0x04034b50);
    assert.equal(b.readUInt16LE(local+8),method);
    const start=local+30+b.readUInt16LE(local+26)+b.readUInt16LE(local+28);
    assert(start+size<=centralStart&&plain<1024*1024);
    const compressed=b.subarray(start,start+size);
    assert(method===0||method===8);
    const data=method===0?compressed:inflateRawSync(compressed,{maxOutputLength:1024*1024});
    assert.equal(data.length,plain);
    entries.set(name,data);
    offset+=46+nameLength+extra+comment;
  }
  assert.equal(offset,e);
  assert.equal(entries.size,4);
  return entries;
}
const close=(a,b)=>assert(Math.abs(a-b)<1e-6,`Unexpected coordinate: ${a} / ${b}`);
// Metro checks JS/JSX/JSON before TS. Guard extensionless imports from shadowing.
test('Metro default resolver selects the catalogue TypeScript core',()=>{
  const base=path.resolve(__dirname,'../core/appliances/applianceCatalogCore');
  const possible=['js','jsx','json','ts','tsx'];
  const resolved=possible.map(ext=>base+'.'+ext).find(file=>fs.existsSync(file));
  assert.equal(resolved,base+'.ts');
  assert.equal(typeof parseApplianceCatalog,'function');
  assert.equal(typeof parseApplianceInventory,'function');
  assert.equal(typeof findAppliance,'function');
});
test('catalogue and sample inventory resolve all appliance IDs',()=>{
  assert(catalog.appliances.length>0);
  assert.equal(inventory.buildingModelId,'house_007');
  for(const instance of inventory.appliances)assert(findAppliance(catalog,instance.applianceId));
});
for(const a of catalog.appliances){
  test(a.id+' archive, GLB bounds, mount hierarchy and manifest hashes',()=>{
    const entries=zipEntries(path.join(assets,a.modelPackFile));
    const m=JSON.parse(entries.get('manifest.json')),config=JSON.parse(entries.get('config.json')),nodes=JSON.parse(entries.get('nodes.json'));
    const glb=entries.get('geometry.glb');
    assert.equal(m.format,'swytcho-modelpack');assert.equal(m.version,1);assert.equal(m.modelId,a.modelId);
    assert.equal(config.schemaVersion,2);assert.equal(nodes.schemaVersion,2);assert.equal(config.modelId,a.modelId);assert.equal(nodes.modelId,a.modelId);
    assert.deepEqual(config.selectableFloors,[]);
    assert.deepEqual(config.appliance,raw.appliances.find(x=>x.id===a.id));
    assert.equal(a.geometrySha256,m.geometrySha256);
    for(const file of ['geometry.glb','nodes.json','config.json'])assert.equal(sha(entries.get(file)),m.filesSha256[file]);
    assert.equal(sha(glb),a.geometrySha256);
    assert.equal(glb.toString('ascii',0,4),'glTF');assert.equal(glb.readUInt32LE(4),2);assert.equal(glb.readUInt32LE(8),glb.length);
    const j=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)));
    const scene=j.scenes[j.scene||0];
    assert.equal(scene.nodes.length,1);
    const mount=j.nodes[scene.nodes[0]];
    assert.equal(mount.name,a.rootNodeName);assert.equal(mount.children.length,1);
    assert(!mount.matrix&&!mount.translation&&!mount.scale&&!mount.rotation);
    const norm=j.nodes[mount.children[0]];
    assert.equal(norm.name,'appliance_source_normalization');assert.equal(norm.children.length,j.meshes.length);
    assert(norm.scale.every(x=>x>0&&x===norm.scale[0]));
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(const idx of norm.children){
      const node=j.nodes[idx];
      assert(!node.children&&!node.translation&&!node.scale&&!node.rotation&&!node.matrix);
      for(const primitive of j.meshes[node.mesh].primitives){
        assert.equal(primitive.mode??4,4);
        const acc=j.accessors[primitive.attributes.POSITION];
        for(let i=0;i<3;i++){
          min[i]=Math.min(min[i],acc.min[i]*norm.scale[i]+norm.translation[i]);
          max[i]=Math.max(max[i],acc.max[i]*norm.scale[i]+norm.translation[i]);
        }
      }
    }
    min.forEach((v,i)=>close(v,a.localBoundsMeters.min[i]));
    max.forEach((v,i)=>close(v,a.localBoundsMeters.max[i]));
    assert.equal(config.camera.frontYawDegrees,180);
    assert(a.electrical.flowEnabled===false);
  });
}
test('unknown catalogue ID rejected',()=>assert.throws(()=>findAppliance(catalog,'unknown')));
test('duplicate catalogue ID rejected',()=>{const c=clone(raw);c.appliances.push(c.appliances[0]);assert.throws(()=>parseApplianceCatalog(c));});
test('unsafe asset path rejected',()=>{const c=clone(raw);c.appliances[0].modelPackFile='../evil.modelpack';assert.throws(()=>parseApplianceCatalog(c));});
test('invalid dimensions rejected',()=>{const c=clone(raw);c.appliances[0].dimensionsMeters.width=-1;assert.throws(()=>parseApplianceCatalog(c));});
test('off-centre mounting bounds rejected',()=>{const c=clone(raw);c.appliances[0].localBoundsMeters.min[2]=-0.1;assert.throws(()=>parseApplianceCatalog(c));});
test('inverted height range rejected',()=>{const c=clone(raw);c.appliances[0].mounting.heightFraction.max=0;assert.throws(()=>parseApplianceCatalog(c));});
test('unknown floor rejected',()=>{const i=clone(rawInventory);i.appliances[0].floorId='unknown';assert.throws(()=>parseApplianceInventory(i,catalog,'house_007',['ground','first','second']));});
test('duplicate inventory instance rejected',()=>{const i=clone(rawInventory);i.appliances.push(i.appliances[0]);assert.throws(()=>parseApplianceInventory(i,catalog));});
test('unknown inventory appliance rejected',()=>{const i=clone(rawInventory);i.appliances[0].applianceId='unknown';assert.throws(()=>parseApplianceInventory(i,catalog));});
test('unspecified floor allowed pending placement',()=>{const i=clone(rawInventory);i.appliances[0].floorId=null;assert.equal(parseApplianceInventory(i,catalog).appliances[0].floorId,null);});
test('preassigned point and flow rejected',()=>{const i=clone(rawInventory);i.appliances[0].energized=true;assert.throws(()=>parseApplianceInventory(i,catalog));});
console.log(count+'/'+count+' V20 offline catalogue checks passed');
