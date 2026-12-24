// Check the Git index, including filename case, before starting an expensive
// native build. This checks relative imports in the RC2 host, not npm modules.
'use strict';
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const path=require('node:path').posix;
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:32*1024*1024});
const head=git('rev-parse','HEAD').trim();
if(process.env.GITHUB_ACTIONS==='true'){
  console.log('RC2 checkout: '+head+' / '+(process.env.GITHUB_REF_NAME||''));
  if(process.env.GITHUB_SHA&&process.env.GITHUB_SHA!==head)throw Error('Wrong checkout for this workflow run');
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'RC2 checkout **'+head+'**\n\n');
}else console.log('RC2 input check using the local Git index.');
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
if(read(home+'HousePreviewSection.tsx').includes('./UniversalHomeViewer')){
  const viewer=home+'UniversalHomeViewer.tsx';
  if(read(viewer))console.log('RC2 tracked viewer: '+viewer+' / '+git('rev-parse',':'+viewer).trim().slice(0,12));
}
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
  if(view.includes('HouseCameraController')){
    // Kotlin packages need not match directories. Inspect both Java and Kotlin
    // source roots and keep the separate npm module namespace independent.
    const names=['HouseCameraMode','HouseCameraPose','HouseCameraController'];
    const owners=new Map(names.map(n=>[n,[]]));
    const appKotlin=/^android\/app\/src\/(?:main|release)\/(?:java|kotlin)\/.+\.kt$/;
    for(const file of tracked){
      if(!appKotlin.test(file))continue;
      const code=(contents.get(file)??git('show',':'+file)).replace(/^\uFEFF/,'').replace(/\/\*[\s\S]*?\*\//g,'').replace(/\/\/[^\n]*/g,'');
      if(!/^\s*package\s+com\.swytchomobile\.nativefilament[ \t]*;?\s*$/m.test(code))continue;
      for(const m of code.matchAll(/\b(?:class|object|interface|typealias)\s+(HouseCameraController|HouseCameraMode|HouseCameraPose)\b/g))owners.get(m[1]).push(file);
    }
    for(const [symbol,files] of owners){
      if(files.length!==1)errors.add(symbol+': expected exactly one declaration in com.swytchomobile.nativefilament, found '+files.length+' '+files.join(', '));
      else console.log('RC2 '+symbol+' -> '+files[0]);
    }
  }
}
if(errors.size){for(const e of errors)console.error(e);process.exitCode=1;}
else console.log('PASS: RC2 tracked inputs ('+stage+')');
