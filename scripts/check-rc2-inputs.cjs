// Check the Git index, including filename case, before starting an expensive
// native build. This checks relative imports in the RC2 host, not npm modules.
'use strict';
const {execFileSync}=require('node:child_process');
const path=require('node:path').posix;
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:32*1024*1024});
const tracked=new Set(git('ls-files','-z','--cached').split('\0').filter(Boolean));
const contents=new Map();
const errors=new Set();
function read(f){
  if (!tracked.has(f)){ errors.add('Missing from Git: '+f);return ''; }
  if(!contents.has(f))contents.set(f,git('show',':'+f));
  const s=contents.get(f);
  if(!s.trim())errors.add('Empty file: '+f);
  return s;
}
function walk(entry,platform,seen){
  if(seen.has(entry))return;
  seen.add(entry);
  const source=read(entry);
  if(!source)return;
  if(entry.endsWith('.json')){JSON.parse(source);return}
  const relative=/(?:\bfrom\s*|\b(?:require|import)\s*\(\s*|\bimport\s*)['"](\.{1,2}\/[^'"\r\n]+)['"]/g;
  for(const match of source.matchAll(relative)){
    const base=path.normalize(path.join(path.dirname(entry),match[1]));
    const choices=[base];
    for(const stem of [base,base+'/index'])
      for(const ext of ['js','jsx','json','ts','tsx'])
        for (const suffix of ['.'+platform,'.native',''])choices.push(stem+suffix+'.'+ext);
    const file=choices.find(f=>tracked.has(f));
    if(!file)errors.add(entry+' cannot resolve '+match[1]+' in Git. Check the filename case and staged files.');
    else walk(file,platform,seen);
  }
}
const home='src/features/home/components/';
const screen=read(home+'PhaseOneTest.tsx');
const stage=screen.includes('@swytcho/building-viewer')?'package':'source';
for(const platform of ['android','ios']){
  const seen=new Set();
  walk(home+'HousePreviewSection.tsx',platform,seen);
  walk(home+'PhaseOneTest.tsx',platform,seen);
  if(stage==='source')walk('src/features/buildingPhase1/index.tsx',platform,seen);
  console.log(platform+' / '+stage+': checked '+seen.size+' tracked JS, TS and JSON files');
}
if(stage==='package'){
  const pkg=JSON.parse(read('package.json'));
  const dep=pkg.dependencies?.['@swytcho/building-viewer'];
  if(!dep)errors.add('Missing @swytcho/building-viewer dependency');
  else if(dep.startsWith('file:')&&!tracked.has(path.normalize(dep.slice(5))))errors.add('Missing local npm archive: '+dep);
}
const native='android/app/src/main/java/com/swytchomobile/nativefilament/';
if(process.argv[2]!=='ios'){
  const loader=read(native+'UniversalModelPackLoader.kt');
  if(loader.includes('RuntimePlacementComposer'))read(native+'RuntimePlacementComposer.java');
  const view=read(native+'NativeHouseView.kt');
  if(view.includes('ElectricalCableRouteParser'))read(native+'ElectricalCableRoutes.kt');
  for(const f of ['UniversalHouseMetadata.kt','ElectricalFlowState.kt','FilamentElectricalRenderer.kt','ModelPackReader.kt','NativeHouseViewManager.kt'])read(native+f);
  if(view.includes('HouseCameraController')&&![...tracked].some(f=>f.startsWith(native)&&f.endsWith('.kt')&&/\bclass\s+HouseCameraController\b/.test(read(f))))
    errors.add('Missing HouseCameraController in the nativefilament package');
}
if(errors.size){for(const e of errors)console.error(e);process.exitCode=1;}
else console.log('PASS: RC2 tracked inputs ('+stage+')');
