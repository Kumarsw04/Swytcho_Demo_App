import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {deflateRawSync,crc32} from 'node:zlib';

const [sourceDir, repo] = process.argv.slice(2);
assert(sourceDir && repo, 'Usage: node build-appliances.mjs <source directory> <repo>');
const sha = b => createHash('sha256').update(b).digest('hex');
const json = o => Buffer.from(JSON.stringify(o,null,2)+'\n');
const mat=(name,color,roughness,emissive)=>({
  name,pbrMetallicRoughness:{baseColorFactor:[...color,1],metallicFactor:0,roughnessFactor:roughness},
  emissiveFactor:emissive,
});
function zip(entries){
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
const definitions=[
 {id:'ac_wall_split_v1',label:'AC',displayName:'Wall-mounted AC',category:'ac',file:'AC E.glb',width:0.9,heightRule:{min:0.70,preferred:0.86,max:0.98},visualClearanceMeters:{side:0.04,top:0.05,bottom:0.03},frontOrientationStatus:'inferred_from_beveled_front'},
 {id:'tv_wall_flat_v1',label:'TV',displayName:'Wall-mounted TV',category:'tv',file:'TV E.glb',width:1.1,heightRule:{min:0.40,preferred:0.55,max:0.70},visualClearanceMeters:{side:0.04,top:0.03,bottom:0.03},frontOrientationStatus:'assumed_positive_z'},
];
const assets=[];
for(const spec of definitions){
 const source=fs.readFileSync(path.join(sourceDir,spec.file));
 assert.equal(source.toString('ascii',0,4),'glTF');
 assert.equal(source.readUInt32LE(4),2);
 assert.equal(source.readUInt32LE(8),source.length);
 const length=source.readUInt32LE(12);
 const doc=JSON.parse(source.subarray(20,20+length));
 const original=structuredClone(doc),binary=source.subarray(20+length);
 assert.equal(binary.readUInt32LE(4),0x004e4942);
 assert(doc.nodes.every(n=>Number.isInteger(n.mesh)&&!n.children&&!n.translation&&!n.rotation&&!n.scale&&!n.matrix));
 assert.equal(doc.scenes.length,1);assert.deepEqual(doc.scenes[0].nodes,doc.nodes.map((_,i)=>i));
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(const m of doc.meshes)for(const p of m.primitives){
   assert.equal(p.mode??4,4);
   const a=doc.accessors[p.attributes.POSITION];
   assert(a.min.length===3&&a.max.length===3);
   for(let k=0;k<3;k++){min[k]=Math.min(min[k],a.min[k]);max[k]=Math.max(max[k],a.max[k]);}
 }
 const extent=max.map((v,k)=>v-min[k]);
 const scale=spec.width/extent[0], rawPivot=[(min[0]+max[0])/2,(min[1]+max[1])/2,min[2]];
 const dims=extent.map(v=>v*scale);
 const rootName='appliance_mount_root',normalizationId=doc.nodes.length,rootId=normalizationId+1;
 // Root is the mounting-frame origin. The child's transform maps the
 // original vertices into demo metres without altering the source BIN.
 doc.nodes.forEach((n,i)=>{n.name=spec.id+'_mesh_'+i;});
 doc.nodes.push({name:'appliance_source_normalization',children:doc.nodes.map((_,i)=>i),translation:rawPivot.map(x=>-x*scale),scale:[scale,scale,scale]});
 doc.nodes.push({name:rootName,children:[normalizationId]});
 doc.scenes[0].nodes=[rootId];
 if(spec.category==='ac'){
   doc.materials=[
     mat('AC_matte_housing',[.76,.79,.81],.8,[.065,.07,.075]),
     mat('AC_lower_trim',[.12,.15,.17],.9,[.025,.03,.035])
   ];
   // The lower bevel is a distinct primitive in this exact supplied mesh.
   assert.equal(doc.meshes[0].primitives.length,7);
   doc.meshes[0].primitives[6].material=1;
 } else {
   doc.materials=[
     mat('TV_matte_display',[.11,.15,.19],.66,[.035,.045,.06]),
     mat('TV_lower_trim',[.20,.23,.25],.85,[.04,.045,.05])
   ];
   assert.equal(doc.meshes.length,2);
   doc.meshes[0].primitives[0].material=1;
 }
 const data=Buffer.from(JSON.stringify(doc));
 const pad=Buffer.alloc((4-data.length%4)%4,0x20),hdr=Buffer.alloc(20);
 hdr.write('glTF');hdr.writeUInt32LE(2,4);hdr.writeUInt32LE(hdr.length+data.length+pad.length+binary.length,8);hdr.writeUInt32LE(data.length+pad.length,12);hdr.writeUInt32LE(0x4e4f534a,16);
 const geometry=Buffer.concat([hdr,data,pad,binary]);
 // Assert only material assignments and node hierarchy changed, no primitives or vertices lost.
 assert(geometry.subarray(20+geometry.readUInt32LE(12)).equals(binary));
 assert.deepEqual(doc.accessors,original.accessors);assert.deepEqual(doc.bufferViews,original.bufferViews);
 const restore=structuredClone(doc.meshes);
 for(const m of restore)for(const p of m.primitives)p.material=0;
 assert.deepEqual(restore,original.meshes);
 const normalizedBounds={min:[-dims[0]/2,-dims[1]/2,0],max:[dims[0]/2,dims[1]/2,dims[2]]};
 const modelId='appliance_'+spec.id, modelPackFile=spec.id+'.modelpack';
 const item={
   id:spec.id,label:spec.label,displayName:spec.displayName,category:spec.category,
   modelId,modelPackFile,geometrySha256:sha(geometry),rootNodeName:rootName,
   dimensionsMeters:{width:dims[0],height:dims[1],depth:dims[2]},
   dimensionStatus:'demo_scale_unverified',
   localBoundsMeters:normalizedBounds,
   coordinateFrame:{upAxis:'+Y',frontAxis:'+Z',origin:'wall_back_center'},
   mounting:{surface:'wall',heightFraction:spec.heightRule,visualClearanceMeters:spec.visualClearanceMeters,requiresClearanceCheck:true},
   electrical:{connectionStatus:'unassigned',flowEnabled:false},
   source:{fileName:spec.file,sha256:sha(source),rawBounds:{min,max},rawToDemoMetersScale:scale,rawMountPivot:rawPivot,frontOrientationStatus:spec.frontOrientationStatus}
 };
 const nodes={schemaVersion:2,modelId,nodes:doc.nodes.map(n=>({nodeName:n.name,category:n.name===rootName?spec.category:'geometry',assetKey:n.name===rootName?spec.id:'',selectable:false} ))};
 const config={schemaVersion:2,modelId,displayName:spec.displayName,selectableFloors:[],camera:{frontYawDegrees:180},appliance:{...item}};
 const entries=new Map([['geometry.glb',geometry],['nodes.json',json(nodes)],['config.json',json(config)]]);
 entries.set('manifest.json',json({format:'swytcho-modelpack',version:1,modelId,geometry:'geometry.glb',nodeMap:'nodes.json',configuration:'config.json',geometrySha256:sha(geometry),filesSha256:Object.fromEntries([...entries].map(([name,b])=>[name,sha(b)]))}));
 const pack=zip(entries);
 fs.writeFileSync(path.join(repo,'android/app/src/main/assets/v20-appliances',modelPackFile),pack);
 assets.push(item);
 console.log(spec.id,'demo dimensions',dims.map(x=>x.toFixed(3)).join(' × '), 'm; GLB BIN preserved; pack',pack.length,'bytes.');
}
const catalog={schemaVersion:1,catalogId:'swytcho_appliances_v1',units:'m',appliances:assets};
fs.writeFileSync(path.join(repo,'src/features/three-d-engine/core/appliances/applianceCatalog.json'),json(catalog));
