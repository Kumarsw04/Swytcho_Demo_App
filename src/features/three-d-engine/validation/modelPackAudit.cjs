// Development/CI tool only. Never import into the mobile application.
// Node 22.13+: node --experimental-strip-types .../modelPackAudit.cjs --registry
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {inflateRawSync, deflateRawSync, crc32} = require('node:zlib');
const {parseElectricalNetwork, evaluateElectricalNetwork} = require('../core/electrical/electricalNetwork.ts');

const MiB = 1024 * 1024;
const MAX_ARCHIVE = 80 * MiB;
const MAX_ENTRY = 50 * MiB;
const MAX_TOTAL = 100 * MiB;
const MAX_METADATA = 4 * MiB;
const REQUIRED = ['manifest.json', 'geometry.glb', 'nodes.json', 'config.json', 'electrical_network.json'];
const ALLOWED = new Set(REQUIRED);
const OVERVIEW = new Set(['solar', 'ev', 'dg', 'pump']);
const STRUCTURE = new Set(['floor','roof','building','room','wall','walls','slab','partition','facade','structure','structural','geometry','wire','cable','connection','anchor','none','unmapped']);
const sha = data => createHash('sha256').update(data).digest('hex');
const check = (ok, msg) => { if (!ok) throw new Error(msg); };
const str = v => typeof v === 'string' && v.trim().length > 0;
const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
const json = (data, label) => {
  check(data && data.length <= MAX_METADATA, `${label}: missing or oversized JSON`);
  const v = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(data));
  check(object(v), `${label}: expected object`);
  return v;
};

// Small bounded ZIP reader for the ModelPack v1 contract (stored/deflate only).
// Reads in memory; never extracts files, follows symlinks or writes pack content.
function readArchive(b) {
  check(Buffer.isBuffer(b) && b.length >= 22 && b.length <= MAX_ARCHIVE, 'Invalid archive size');
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0,b.length - 65557); i--) {
    if (b.readUInt32LE(i) === 0x06054b50 && i + 22 + b.readUInt16LE(i+20) === b.length) { end = i; break; }
  }
  check(end >= 0, 'ZIP end record not found');
  const count = b.readUInt16LE(end+10), cdSize = b.readUInt32LE(end+12), cd = b.readUInt32LE(end+16);
  check(b.readUInt16LE(end+4) === 0 && b.readUInt16LE(end+6) === 0 && b.readUInt16LE(end+8) === count, 'Multi-disk ZIP unsupported');
  check(count === REQUIRED.length && cd + cdSize === end, 'Unexpected ZIP directory or entry count');
  let offset = cd, total = 0;
  const entries = new Map(), ranges = [];
  for (let i = 0; i < count; i++) {
    check(offset + 46 <= end && b.readUInt32LE(offset) === 0x02014b50, 'Invalid central ZIP entry');
    const flags = b.readUInt16LE(offset+8), method = b.readUInt16LE(offset+10);
    const crc = b.readUInt32LE(offset+16), compressed = b.readUInt32LE(offset+20), size = b.readUInt32LE(offset+24);
    const nl = b.readUInt16LE(offset+28), xl = b.readUInt16LE(offset+30), cl = b.readUInt16LE(offset+32);
    const local = b.readUInt32LE(offset+42), next = offset+46+nl+xl+cl;
    check(next <= end && b.readUInt16LE(offset+34) === 0, 'Truncated or split ZIP entry');
    const name = b.toString('utf8',offset+46,offset+46+nl);
    check(ALLOWED.has(name) && !entries.has(name), `Unexpected/duplicate ZIP entry: ${name}`);
    check((flags & 0x41) === 0 && (method === 0 || method === 8), `Unsupported ZIP entry: ${name}`);
    check(((b.readUInt32LE(offset+38) >>> 16) & 0xf000) !== 0xa000, `Symlink not allowed: ${name}`);
    total += size;
    check(size > 0 && size <= (name === 'geometry.glb' ? MAX_ENTRY : MAX_METADATA) && total <= MAX_TOTAL, `Uncompressed size limit: ${name}`);
    check(local + 30 <= cd && b.readUInt32LE(local) === 0x04034b50, `Invalid ZIP local header: ${name}`);
    const localNL = b.readUInt16LE(local+26), start = local+30+localNL+b.readUInt16LE(local+28);
    check(start + compressed <= cd && b.toString('utf8',local+30,local+30+localNL) === name && b.readUInt16LE(local+8) === method && b.readUInt16LE(local+6) === flags, `Invalid ZIP local data: ${name}`);
    check(ranges.every(([a,z]) => start+compressed <= a || local >= z), `Overlapping ZIP entries: ${name}`);
    ranges.push([local,start+compressed]);
    const data = method === 0 ? b.subarray(start,start+compressed) : inflateRawSync(b.subarray(start,start+compressed), {maxOutputLength:size});
    check(data.length === size && crc32(data) === crc, `ZIP length/CRC mismatch: ${name}`);
    entries.set(name,data);
    offset = next;
  }
  check(offset === end && REQUIRED.every(n => entries.has(n)), 'Missing required pack entries');
  return entries;
}

function glbJson(b) {
  check(b.length >= 20 && b.toString('ascii',0,4) === 'glTF' && b.readUInt32LE(4) === 2 && b.readUInt32LE(8) === b.length, 'Invalid GLB v2 header');
  let offset = 12, result, bin = false;
  while (offset < b.length) {
    check(offset+8 <= b.length, 'Truncated GLB chunk header');
    const length = b.readUInt32LE(offset), type = b.readUInt32LE(offset+4);
    check(length % 4 === 0 && offset+8+length <= b.length, 'Invalid GLB chunk length');
    if (offset === 12) {
      check(type === 0x4e4f534a, 'GLB first chunk is not JSON');
      result = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(offset+8,offset+8+length)));
    } else if (type === 0x004e4942) {
      check(!bin, 'Duplicate GLB BIN chunk'); bin = true;
    } else check(type !== 0x4e4f534a, 'Duplicate GLB JSON chunk');
    offset += 8+length;
  }
  check(object(result) && result.asset?.version === '2.0' && Array.isArray(result.nodes) && result.nodes.length > 0 && Array.isArray(result.meshes), 'GLB asset/nodes/meshes missing');
  return result;
}

function audit(buffer, expectedModelId) {
  const files = readArchive(buffer);
  const manifest = json(files.get('manifest.json'),'manifest.json');
  check(manifest.format === 'swytcho-modelpack' && manifest.version === 1 && str(manifest.modelId), 'Unsupported manifest');
  if (expectedModelId) check(manifest.modelId === expectedModelId, 'Registry/model ID mismatch');
  check(manifest.geometry === 'geometry.glb' && manifest.nodeMap === 'nodes.json' && manifest.configuration === 'config.json' && manifest.electricalNetwork === 'electrical_network.json', 'Manifest paths do not match cross-platform contract');
  function verify(name, hash) { check(typeof hash === 'string' && sha(files.get(name)) === hash.toLowerCase(), `${name}: SHA-256 mismatch`); }
  verify('geometry.glb',manifest.geometrySha256);
  check(object(manifest.filesSha256), 'Missing file checksums');
  verify('electrical_network.json',manifest.filesSha256['electrical_network.json']);
  for (const [name,hash] of Object.entries(manifest.filesSha256)) { check(files.has(name), `Checksum references missing file: ${name}`); verify(name,hash); }
  const config = json(files.get('config.json'),'config.json'), metadata = json(files.get('nodes.json'),'nodes.json');
  check(config.schemaVersion === 2 && metadata.schemaVersion === 2 && Array.isArray(config.selectableFloors) && Array.isArray(metadata.nodes), 'Expected schema v2 floors/node metadata');
  for (const doc of [config,metadata]) if (doc.modelId !== undefined) check(doc.modelId === manifest.modelId, 'Metadata model ID mismatch');
  const glb = glbJson(files.get('geometry.glb')), nodes = glb.nodes;
  const named = new Map(), parents = new Map(), meshNodes = new Set();
  nodes.forEach((n,i) => {
    check(object(n),`Invalid GLB node ${i}`);
    if (str(n.name)) { if (!named.has(n.name)) named.set(n.name,[]); named.get(n.name).push(i); }
    if (n.mesh !== undefined) {
      check(Number.isInteger(n.mesh) && n.mesh >= 0 && n.mesh < glb.meshes.length,`Invalid mesh index at node ${i}`);
      meshNodes.add(i);
    }
    if (n.children !== undefined) {
      check(Array.isArray(n.children), `Invalid children at node ${i}`);
      for (const child of n.children) { check(Number.isInteger(child) && child >= 0 && child < nodes.length && !parents.has(child), 'Invalid or multiply parented GLB node'); parents.set(child,i); }
    }
  });
  const chains = new Map();
  for (let i=0;i<nodes.length;i++) {
    const chain = new Set(); let current=i;
    while (current !== undefined) { check(!chain.has(current),'GLB hierarchy cycle'); chain.add(current); current=parents.get(current); }
    chains.set(i,chain);
  }
  function uniqueRoot(name) { const matches=named.get(name) || []; check(matches.length===1, `Missing/ambiguous GLB root: ${name}`); return matches[0]; }
  function hasMesh(root) { return [...meshNodes].some(i=>chains.get(i).has(root)); }
  check(Array.isArray(glb.scenes) && glb.scenes.length && Number.isInteger(glb.scene ?? 0) && glb.scenes[glb.scene ?? 0], 'Invalid default GLB scene');
  const sceneRoots = glb.scenes[glb.scene ?? 0].nodes;
  check(Array.isArray(sceneRoots) && sceneRoots.length && sceneRoots.every(i=>Number.isInteger(i)&&i>=0&&i<nodes.length&&!parents.has(i)), 'Invalid default scene roots');
  const visible = i=>sceneRoots.some(root=>chains.get(i).has(root));
  const floorIDs = new Set(), floorGroups = new Set(), warnings = [];
  let floors = 0, objects = 0;
  for (const f of config.selectableFloors) {
    check(object(f) && str(f.id) && str(f.groupNodeName) && !floorIDs.has(f.id) && !floorGroups.has(f.groupNodeName), 'Invalid/duplicate floor definition');
    floorIDs.add(f.id); floorGroups.add(f.groupNodeName);
    if (f.floorGeometryReady === false) { warnings.push(`Floor not geometry-ready: ${f.id}`); continue; }
    const root = uniqueRoot(f.groupNodeName);
    check(visible(root) && hasMesh(root), `Floor has no renderable geometry: ${f.id}`);
    floors++;
  }
  check(floors > 0,'No selectable floors');
  if (str(config.roofGroup)) uniqueRoot(config.roofGroup);
  const identities = new Map();
  for (const entry of metadata.nodes) {
    check(object(entry),'Invalid node metadata');
    if (entry.selectable !== true) continue;
    const category = typeof entry.category === 'string' ? entry.category.trim().toLowerCase() : '';
    if (!category || STRUCTURE.has(category)) continue;
    check(str(entry.nodeName),'Selectable object missing nodeName');
    const matches = named.get(entry.nodeName) || [];
    check(matches.length > 0 && (OVERVIEW.has(category) || matches.length === 1), `Missing/ambiguous selectable object: ${entry.nodeName}`);
    check(matches.some(i=>visible(i)&&hasMesh(i)), `Selectable object has no mesh: ${entry.nodeName}`);
    if (!str(entry.assetKey)) { warnings.push(`Selectable object missing explicit assetKey: ${entry.nodeName}`); continue; }
    const identity = `${category}:${entry.assetKey}`;
    if (identities.has(entry.nodeName)) check(identities.get(entry.nodeName)===identity,`Conflicting selectable metadata: ${entry.nodeName}`);
    identities.set(entry.nodeName,identity); objects++;
  }
  const network = parseElectricalNetwork(json(files.get('electrical_network.json'),'electrical_network.json'),manifest.modelId);
  check(network.connections.length > 0,'No electrical connections');
  for (const a of network.anchors) {
    const matches = named.get(a.gltfNodeName) || [];
    if (matches.length !== 1 || !visible(matches[0])) warnings.push(`Missing/ambiguous GLB electrical anchor: ${a.gltfNodeName}`);
  }
  for (const edge of network.connections) for (const suffix of ['base','phase_0','phase_1','phase_2','phase_3']) {
    const name=`swytcho_wire__${edge.id}__${suffix}`;
    check((named.get(name)||[]).some(i=>visible(i)&&meshNodes.has(i)),`Missing cable mesh: ${name}`);
  }
  const edgeIDs=new Set(network.connections.map(e=>e.id));
  for (const i of meshNodes) {
    const name=nodes[i].name;
    if (typeof name !== 'string' || !name.startsWith('swytcho_wire__')) continue;
    const split=name.lastIndexOf('__'), edge=name.slice('swytcho_wire__'.length,split), suffix=name.slice(split+2);
    if (!edgeIDs.has(edge) || !/^(base|phase_[0-3])$/.test(suffix)) warnings.push(`Unbound/unknown wire mesh: ${name}`);
  }
  let presets=0;
  for (const p of network.simulationPresets) {
    const s=evaluateElectricalNetwork(network,{availableSources:new Set(p.availableSources),closedSwitches:new Set(p.closedSwitches)});
    if (p.expectedEnergizedEdges) {
      assert.deepEqual([...s.energizedConnectionIds].sort(), [...p.expectedEnergizedEdges].sort(),`Preset graph mismatch: ${p.id}`);
      presets++;
    }
  }
  if (!presets) warnings.push('No declared expected energized-edge results to compare');
  return {id:manifest.modelId, floors, objects, connections:network.connections.length, presets, warnings};
}

async function download(url) {
  check(new URL(url).protocol==='https:', 'Registry URL must use HTTPS');
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(60000)});
  check(r.ok && r.body,`HTTP ${r.status}`);
  const n=Number(r.headers.get('content-length'));
  check(!n || n<=MAX_ARCHIVE,'Download exceeds size limit');
  const chunks=[]; let total=0;
  for await (const chunk of r.body) { total+=chunk.length; check(total<=MAX_ARCHIVE,'Download exceeds size limit'); chunks.push(Buffer.from(chunk)); }
  return Buffer.concat(chunks,total);
}
function report(result) {
  console.log(`PASS ${result.id}: ${result.floors} floors | ${result.objects} keyed objects | ${result.connections} complete cables | ${result.presets} verified presets`);
  for (const warning of result.warnings) console.log(`  WARNING: ${warning}`);
}

// Synthetic fixture builder: exercises the archive and metadata contract,
// not GPU rendering. Uses the checked-in real electrical graph fixture.
function zip(entries, compressed=true) {
  let offset=0; const records=[], central=[];
  for (const [name,data] of entries) {
    const n=Buffer.from(name), d=compressed?deflateRawSync(data):data, crc=crc32(data), method=compressed?8:0;
    const l=Buffer.alloc(30), c=Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50,0); l.writeUInt16LE(20,4); l.writeUInt16LE(method,8); l.writeUInt32LE(crc,14); l.writeUInt32LE(d.length,18); l.writeUInt32LE(data.length,22); l.writeUInt16LE(n.length,26);
    c.writeUInt32LE(0x02014b50,0); c.writeUInt16LE(20,4); c.writeUInt16LE(20,6); c.writeUInt16LE(method,10); c.writeUInt32LE(crc,16); c.writeUInt32LE(d.length,20); c.writeUInt32LE(data.length,24); c.writeUInt16LE(n.length,28); c.writeUInt32LE(offset,42);
    records.push(l,n,d); central.push(c,n); offset+=l.length+n.length+d.length;
  }
  const cd=Buffer.concat(central), e=Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50,0); e.writeUInt16LE(entries.size,8); e.writeUInt16LE(entries.size,10); e.writeUInt32LE(cd.length,12); e.writeUInt32LE(offset,16);
  return Buffer.concat([...records,cd,e]);
}
function fixture(change=()=>{}, corruptHash=false) {
  const network=structuredClone(require('../core/electrical/fixtures/house_002_electrical_network.json'));
  const nodes=[{name:'floor_a',children:[1]},{name:'appliance_a',mesh:0},...network.anchors.map(a=>({name:a.gltfNodeName})),...network.connections.flatMap(e=>['base','phase_0','phase_1','phase_2','phase_3'].map(s=>({name:`swytcho_wire__${e.id}__${s}`,mesh:0})))];
  const glb={asset:{version:'2.0'},nodes,meshes:[{primitives:[]}],scenes:[{nodes:nodes.map((_,i)=>i).filter(i=>i!==1)}],scene:0};
  const config={schemaVersion:2,modelId:network.modelId,selectableFloors:[{id:'ground',groupNodeName:'floor_a'}]};
  const metadata={schemaVersion:2,modelId:network.modelId,nodes:[{nodeName:'appliance_a',assetKey:'appliance:test',category:'appliance',selectable:true}]};
  change({glb,config,metadata,network});
  let bytes=Buffer.from(JSON.stringify(glb)); bytes=Buffer.concat([bytes,Buffer.alloc((4-bytes.length%4)%4,32)]);
  const h=Buffer.alloc(20); h.write('glTF'); h.writeUInt32LE(2,4); h.writeUInt32LE(bytes.length+20,8); h.writeUInt32LE(bytes.length,12); h.writeUInt32LE(0x4e4f534a,16);
  const files=new Map([['geometry.glb',Buffer.concat([h,bytes])],['nodes.json',Buffer.from(JSON.stringify(metadata))],['config.json',Buffer.from(JSON.stringify(config))],['electrical_network.json',Buffer.from(JSON.stringify(network))]]);
  const manifest={format:'swytcho-modelpack',version:1,modelId:'house_002',geometry:'geometry.glb',nodeMap:'nodes.json',configuration:'config.json',electricalNetwork:'electrical_network.json',geometrySha256:corruptHash?'0'.repeat(64):sha(files.get('geometry.glb')),filesSha256:Object.fromEntries([...files].map(([k,v])=>[k,sha(v)]))};
  files.set('manifest.json',Buffer.from(JSON.stringify(manifest)));
  return files;
}
function selfTest() {
  let count=0;
  const test=(name,fn)=>{fn();count++;console.log(`PASS ${name}`);};
  test('valid deflated pack',()=>{const r=audit(zip(fixture()),'house_002');assert.equal(r.floors,1);assert.equal(r.objects,1);assert.equal(r.connections,10);assert.equal(r.warnings.length,0);});
  test('stored ZIP supported',()=>assert.equal(audit(zip(fixture(),false)).connections,10));
  test('truncated ZIP rejected',()=>assert.throws(()=>audit(zip(fixture()).subarray(0,80)),/ZIP/));
  test('checksum mismatch rejected',()=>assert.throws(()=>audit(zip(fixture(undefined,true))),/SHA-256/));
  test('wrong model rejected',()=>assert.throws(()=>audit(zip(fixture()),'other'),/Registry/));
  test('missing floor root rejected',()=>assert.throws(()=>audit(zip(fixture(({config})=>config.selectableFloors[0].groupNodeName='missing'))),/root/));
  test('duplicate floor rejected',()=>assert.throws(()=>audit(zip(fixture(({config})=>config.selectableFloors.push({...config.selectableFloors[0]})))),/duplicate floor/));
  test('invalid appliance root rejected',()=>assert.throws(()=>audit(zip(fixture(({metadata})=>metadata.nodes[0].nodeName='missing'))),/selectable object/));
  test('missing cable phase rejected',()=>assert.throws(()=>audit(zip(fixture(({glb})=>glb.nodes.find(n=>n.name.endsWith('__phase_3')).name='missing'))),/Missing cable mesh/));
  test('incorrect expected graph rejected',()=>assert.throws(()=>audit(zip(fixture(({network})=>network.simulationPresets.find(p=>p.expectedEnergizedEdges?.length).expectedEnergizedEdges=[]))),/Preset graph mismatch/));
  test('unknown electrical anchor rejected',()=>assert.throws(()=>audit(zip(fixture(({network})=>network.nodes[0].anchor='missing'))),/missing anchor/));
  test('unknown wire produces warning',()=>assert(audit(zip(fixture(({glb})=>{glb.scenes[0].nodes.push(glb.nodes.length);glb.nodes.push({name:'swytcho_wire__unknown__phase_1',mesh:0});}))).warnings.some(w=>w.includes('Unbound'))));
  test('unsafe archive entry rejected',()=>{const f=fixture();f.set('../config.json',f.get('config.json'));f.delete('config.json');assert.throws(()=>audit(zip(f)),/Unexpected/);});
  test('bad GLB header rejected',()=>{const f=fixture(), b=f.get('geometry.glb');b.write('BAD!'); const m=JSON.parse(f.get('manifest.json'));m.geometrySha256=sha(b);m.filesSha256['geometry.glb']=sha(b);f.set('manifest.json',Buffer.from(JSON.stringify(m)));assert.throws(()=>audit(zip(f)),/GLB/);});
  console.log(`${count}/${count} offline ModelPack audit self-tests passed`);
}

async function main() {
  const args=process.argv.slice(2);
  if (args.length===1 && args[0]==='--self-test') return selfTest();
  let sources;
  if (args.length===1 && args[0]==='--registry') {
    const {getModelPackUrl}=require('../../home/data/modelPackRegistry.ts');
    sources=Array.from({length:6},(_,i)=>{const url=getModelPackUrl(`user${i+1}`);return {label:`user${i+1}`,url,expected:path.basename(new URL(url).pathname,'.modelpack')};});
  } else if (args.length && args.every(x=>!x.startsWith('--'))) sources=args.map(file=>({label:path.basename(file),file}));
  else throw new Error('Use --self-test, --registry, or one or more local .modelpack file paths');
  let passed=0, warningCount=0; const ids=new Set();
  for (const s of sources) {
    try {
      const b=s.url?await download(s.url):(check(fs.statSync(s.file).size<=MAX_ARCHIVE,'File too large'),fs.readFileSync(s.file));
      const result=audit(b,s.expected);
      check(!ids.has(result.id),`Duplicate model ID: ${result.id}`);ids.add(result.id);
      report(result);passed++;warningCount+=result.warnings.length;
    } catch(e) { console.error(`FAIL ${s.label}: ${e.message}`); }
  }
  console.log(`ModelPack audit: ${passed}/${sources.length} passed; ${warningCount} warning(s)`);
  if (passed!==sources.length) process.exitCode=1;
}
module.exports={audit,readArchive,glbJson};
if(require.main===module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
