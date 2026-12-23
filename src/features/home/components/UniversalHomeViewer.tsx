import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {BackHandler,Keyboard,Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
import NativeHouseRenderer from './NativeHouseRenderer';
import type {HouseModelPackLoaded,HouseObjectSelection} from './NativeHouseRenderer';
import {parseElectricalNetwork,evaluateElectricalNetwork,type ElectricalNetwork} from '../../three-d-engine/core/electrical/electricalNetwork';
import {createFlowStatePayload} from '../../three-d-engine/bridge/flowStatePayload';
import {homeBindings,homePower,planHome,readHomeProfile,roomLabel,
  type HomeInventory,type HomePlan,type HomeProfile} from '../../three-d-engine/core/universal/homeEngine';

export type HomeViewerProps={
  modelUrl:string;
  modelId:string;
  inventory?:HomeInventory;
  onInventoryChange?:(inventory:HomeInventory)=>void;
  onLoadSample?:()=>void;
  onSelectAppliance?:(selection:HouseObjectSelection & {roomName?:string;applianceId?:string})=>void;
};
type Loaded={network:ElectricalNetwork;profile?:HomeProfile};
const blank:HomePlan={installed:[],unplaced:[]};
function Chip({label,onPress,active=false}:{label:string;onPress:()=>void;active?:boolean}){
  return <Pressable accessibilityRole="button" accessibilityState={{selected:active}} onPress={onPress}
    style={[s.chip,active&&s.active]}><Text style={s.button}>{label}</Text></Pressable>;
}
export default function UniversalHomeViewer(props:HomeViewerProps){
  // New source = new session, even if two revisions have the same logical ID.
  return <Session key={JSON.stringify([props.modelId,props.modelUrl])} {...props}/>;
}
function Session({modelUrl,modelId,inventory,onInventoryChange,onLoadSample,onSelectAppliance}:HomeViewerProps){
  const [loaded,setLoaded]=useState<Loaded|null>(null);
  const [status,setStatus]=useState('Loading building…');
  const [data,setData]=useState<HomeInventory>(()=>inventory??{schemaVersion:1,buildingModelId:modelId,appliances:[]});
  const [floor,setFloor]=useState(-1);
  const [reset,setReset]=useState(0);
  const [mode,setMode]=useState<'front'|'top'>('front');
  const [choice,setChoice]=useState<string|null>(null);
  const [room,setRoom]=useState<string|null>(null);
  const [name,setName]=useState('');
  const [supply,setSupply]=useState(true);
  const [preset,setPreset]=useState('');
  const [selected,setSelected]=useState<HouseObjectSelection|null>(null);
  const serial=useRef(0);
  const addedInstance=useRef<string|null>(null);
  const profile=loaded?.profile;
  const network=loaded?.network;
  useEffect(()=>{if(inventory){setData(inventory);setSelected(null);}},[inventory]);
  const receive=useCallback(({modelId:id,electricalNetworkJson}:HouseModelPackLoaded)=>{
    setLoaded(null);
    if(id!==modelId){setStatus('The loaded model does not match this home.');return;}
    if(!electricalNetworkJson.trim()){setStatus('This model has no electrical graph or placement data.');return;}
    try{
      const raw=JSON.parse(electricalNetworkJson);
      const graph=parseElectricalNetwork(raw,id);
      const info=raw.placementProfile==null?undefined:readHomeProfile(raw.placementProfile,graph);
      setLoaded({network:graph,profile:info});
      setPreset(graph.simulationPresets[0]?.id??'');
      setStatus(info?'':'This pack supports electrical presets only. No appliance points are declared.');
    }catch(error){setStatus('Model metadata error · '+String(error));}
  },[modelId]);
  const result=useMemo(()=>{
    if(!profile)return {plan:blank,error:''};
    try{return {plan:planHome(profile,data),error:''};}
    catch(error){return {plan:blank,error:String(error)};}
  },[profile,data]);
  const plan=result.plan;
  // Only follow a deliberate addition, never a supply toggle, initial load or
  // background refresh. The chosen floor comes from the actual placement.
  useEffect(()=>{
    const id=addedInstance.current;
    if(id===null||!profile)return;
    addedInstance.current=null;
    const placed=plan.installed.find(x=>x.item.instanceId===id);
    if(placed){
      setSelected(null);
      setFloor(placed.floor.ordinal);
    }
  },[plan,profile]);
  const power=useMemo(()=>{
    if(!network)return undefined;
    const enabled=new Set(plan.installed.filter(x=>x.item.enabled!==false).map(x=>x.item.instanceId));
    const selectedPreset=network.simulationPresets.find(p=>p.id===preset);
    const snapshot=profile?homePower(network,plan,supply,enabled,evaluateElectricalNetwork):
      evaluateElectricalNetwork(network,{availableSources:new Set(selectedPreset?.availableSources??[]),
        closedSwitches:new Set(selectedPreset?.closedSwitches??[])});
    const payload={...createFlowStatePayload(network,snapshot),inventoryBindings:homeBindings(plan)};
    return {json:JSON.stringify(payload),active:snapshot.energizedConnectionIds};
  },[network,plan,supply,preset,profile]);
  const front=useCallback(()=>{
    setSelected(null);setFloor(-1);setMode('front');setReset(value=>(value+1)%2147483647);
  },[]);
  useEffect(()=>{
    if(floor<0&&!selected)return;
    const listener=BackHandler.addEventListener('hardwareBackPress',()=>{front();return true;});
    return ()=>listener.remove();
  },[front,floor,selected]);
  const save=(next:HomeInventory)=>{
    setData(next);onInventoryChange?.(next);
  };
  const current=profile?.rooms.find(r=>r.id===room);
  const add=(applianceId:string)=>{
    let instanceId:string;
    do{instanceId='home_'+(++serial.current);}while(data.appliances.some(x=>x.instanceId===instanceId));
    addedInstance.current=instanceId;
    save({...data,appliances:[...data.appliances,{instanceId,applianceId,floorId:choice,roomId:room,enabled:true}]});
  };
  const remove=(instanceId:string)=>{
    if(selected?.assetKey===instanceId)setSelected(null);
    save({...data,appliances:data.appliances.filter(x=>x.instanceId!==instanceId)});
  };
  const pick=(event:HouseObjectSelection)=>{
    if(!event.assetKey||event.category==='floor'){setSelected(null);return;}
    const x=plan.installed.find(i=>i.item.instanceId===event.assetKey);
    if(profile&&!x)return;
    setSelected(event);onSelectAppliance?.({...event,roomName:x?.roomName,applianceId:x?.asset.id});
  };
  const picked=plan.installed.find(x=>x.item.instanceId===selected?.assetKey);
  const showFloor=(ordinal:number)=>{setSelected(null);setFloor(ordinal);if(ordinal<0)setMode('front');};
  return (
    <View style={s.container}>
      <View style={s.line}>
        <Text style={[s.title,s.grow]}>My home</Text>
        <Chip label={floor>=0?'Back to building':'Front'} onPress={front}/>
        {floor<0?<Chip label="Top" onPress={()=>setMode('top')} active={mode==='top'}/>:null}
      </View>
      <View style={s.frame}>
        <NativeHouseRenderer modelPath={modelUrl} cameraMode={mode} cameraResetKey={reset}
          selectedFloor={floor} flowStateJson={power?.json} style={s.grow}
          onFloorSelected={showFloor} onObjectSelected={pick} onModelPackLoaded={receive}/>
      </View>
      {selected?<Text style={s.title}>{picked?[picked.asset.displayName,picked.roomName,picked.floor.label].join(' · '):selected.category} · {selected.assetKey}</Text>:null}
      {status||result.error?<Text style={s.body}>{status||result.error}</Text>:null}
      {network&&!profile?<View style={s.line}>{network.simulationPresets.map(p=>
        <Chip key={p.id} label={p.id.replace(/_/g,' ')} onPress={()=>setPreset(p.id)} active={preset===p.id}/>)}</View>:null}
      {profile&&!result.error?<>
        <View style={s.line}>
          <Text style={[s.body,s.grow]}>{plan.installed.length} placed · {power?.active.size??0} active paths</Text>
          <Chip label={supply?'Supply on':'Supply off'} active={supply} onPress={()=>setSupply(v=>!v)}/>
        </View>
        {data.appliances.length===0?<View style={s.line}>
          <Text style={[s.body,s.grow]}>Your inventory is empty. Add an appliance below.</Text>
          {onLoadSample?<Chip label="Load sample" onPress={()=>{front();onLoadSample();}}/>:null}
        </View>:null}
        <Text style={s.body}>{profile.topology==='inferred_cad'?'Simulation using inferred CAD branches':'Simulation using the model’s circuit graph'}</Text>
        {plan.installed.map(({item,slot,asset,roomName,floor:level})=>
          <View key={item.instanceId} style={[s.line,s.entry]}>
            <View style={s.details}>
              <Text style={s.title}>{asset.label} · {roomName}</Text>
              <Text style={s.body}>{item.instanceId} · {slot.connectionId==null?'No path':power?.active.has(slot.connectionId)?'Flowing':'Idle'}</Text>
            </View>
            <Chip label={'View '+level.label} active={floor===level.ordinal} onPress={()=>showFloor(level.ordinal)}/>
            {slot.connectionId?<Chip label={item.enabled===false?'Off':'On'} active={item.enabled!==false}
              onPress={()=>save({...data,appliances:data.appliances.map(a=>a.instanceId===item.instanceId?{...a,enabled:a.enabled===false}:a)})}/>:null}
            <Chip label="Remove" onPress={()=>remove(item.instanceId)}/>
          </View>)}
        {plan.unplaced.map(({item,reason})=><View key={item.instanceId} style={s.line}>
          <Text style={[s.body,s.grow]}>{item.instanceId} · {item.roomName??item.applianceId} · {reason}</Text>
          <Chip label="Remove" onPress={()=>remove(item.instanceId)}/>
        </View>)}
        <View style={s.panel}>
          <Text style={s.title}>Add an appliance</Text>
          <View style={s.line}>
            <Chip label="Any floor" active={choice==null} onPress={()=>{setChoice(null);setRoom(null);setName('');}}/>
            {profile.floors.map(f=><Chip key={f.id} label={f.label} active={choice===f.id}
              onPress={()=>{setChoice(f.id);setRoom(null);setName('');}}/>)}
          </View>
          {choice?<View style={s.line}>
            <Chip label="Any room" active={room==null} onPress={()=>{setRoom(null);setName('');}}/>
            {profile.rooms.filter(r=>r.floorId===choice).map(r=><Chip key={r.id} label={roomLabel(r,data)}
              active={r.id===room} onPress={()=>{setRoom(r.id);setName(data.roomNames?.[r.id]??'');}}/>)}
          </View>:null}
          {current?.kind==='area'?<>
            <Text style={s.body}>{current.name} is an estimated area. Give it a room name if it matches your layout.</Text>
            <View style={s.line}>
              <TextInput style={[s.input,s.grow]} value={name} placeholder="Room name" placeholderTextColor="#9ebdb3"
                onChangeText={setName} maxLength={60} accessibilityLabel="Room name"/>
              <Chip label="Save name" onPress={()=>{Keyboard.dismiss();save({...data,roomNames:{...data.roomNames,[current.id]:name.trim()}});}}/>
            </View>
          </>:null}
          <View style={s.line}>{profile.assets.map(a=><Chip key={a.id} label={'+ '+a.label} onPress={()=>add(a.id)}/>)}</View>
        </View>
      </>:null}
    </View>
  );
}
const s=StyleSheet.create({
  details:{flexGrow:1,flexShrink:1,flexBasis:120},
  container:{gap:10},grow:{flex:1},frame:{height:330,backgroundColor:'#edf3f2',borderRadius:14,overflow:'hidden'},
  line:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:6},title:{fontWeight:'700',fontSize:14,color:'#eafff3'},
  chip:{paddingVertical:10,paddingHorizontal:11,borderRadius:9,backgroundColor:'#23473e',borderColor:'#396453',borderWidth:1},
  active:{backgroundColor:'#236b52',borderColor:'#7bdfb0'},button:{fontSize:12,fontWeight:'700',color:'#ebfff6'},
  body:{color:'#aecfc2',fontSize:12,lineHeight:17},entry:{paddingVertical:5,borderTopWidth:1,borderColor:'#305249'},
  panel:{gap:10,padding:12,backgroundColor:'#142c25',borderRadius:12},
  input:{color:'#effef4',fontSize:14,borderBottomWidth:1,borderColor:'#619483',padding:8},
});
