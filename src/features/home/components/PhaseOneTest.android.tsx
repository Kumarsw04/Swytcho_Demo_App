// Temporary Android test host. Keep this screen and the ADB receiver out of the renderer.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AppState, Linking, PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View,
} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {ModelPackRenderer, type BuildingViewerHandle, type BuildingInfo} from '@swytcho/building-viewer';
import Test from '@swytcho/meter-test';

type Status = 'ON' | 'OFF' | 'ERROR' | 'CRITICAL';
type Meter = {id:string; floorId:string; label:string; status:Status};
type Snapshot = {
  modelId:string; meters:Meter[]; sequence:number; enabled:boolean; simulation:true;
  delivery?:string;
  latest?:{id:string; meterId:string; floorId:string; status:Status; title:string; message:string};
};
const states:Status[]=['OFF','ON','ERROR','CRITICAL'];
const source='asset:swm-meter-v1.modelpack';

export default function PhaseOneTest(){
  const focused=useIsFocused();
  return focused ? <MeterScreen/> : null;
}

function MeterScreen(){
  const [data,setData]=useState<Snapshot>();
  const [info,setInfo]=useState<BuildingInfo>();
  const [error,setError]=useState('');
  const [selected,setSelected]=useState('');
  const [requestBlocked,setRequestBlocked]=useState(false);
  const viewer=useRef<BuildingViewerHandle>(null);
  const last=useRef(-1);
  const accept=useCallback((raw:string)=>{
    try {
      const next:Snapshot=JSON.parse(raw);
      if(!next.simulation||!Number.isSafeInteger(next.sequence)||!Array.isArray(next.meters)||
         !next.meters.length||!next.meters.every(m=>states.includes(m.status)))throw Error('Invalid meter snapshot');
      if(next.sequence<last.current)return;
      if(next.sequence>last.current && next.latest)setSelected(next.latest.meterId);
      last.current=next.sequence;
      setData(next);
    }catch(e){setError(String(e))}
  },[]);
  const refresh=useCallback(async()=>{
    try{if(Test)accept(await Test.getSnapshot())}catch(e){setError(String(e))}
  },[accept]);
  useEffect(()=>{
    if(!Test){setError('Meter test module missing. Install the test APK including native changes.');return}
    const sub=Test.onMeterChanged(event=>accept(event.snapshot));
    const focus=AppState.addEventListener('change',state=>{if(state==='active')void refresh()});
    void refresh();
    return ()=>{sub.remove();focus.remove()};
  },[accept,refresh]);
  const meter=data?.meters.find(m=>m.id===selected)??data?.meters[0];
  const mapped=!!(info&&data&&data.modelId===info.modelId&&data.meters.every(m=>
    info.meters.some(x=>x.kind==='meter'&&x.id===m.id&&x.floorId===m.floorId)&&
    info.floors.some(f=>f.id===m.floorId)));
  const state=useMemo(()=>({
    modelId:data?.modelId??'',
    activeMeterIds:mapped?data!.meters.filter(m=>m.status==='ON').map(m=>m.id):[],
    alertMeterIds:mapped?data!.meters.filter(m=>m.status!=='ON').map(m=>m.id):[],
  }),[data,mapped]);
  const enable=async()=>{
    try{
      if(Number(Platform.Version)>=33&&!requestBlocked&&
        !(await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS))){
        const result=await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if(result!==PermissionsAndroid.RESULTS.GRANTED)setRequestBlocked(true);
      }else await Linking.openSettings();
      await refresh();
    }catch(e){setError(String(e))}
  };
  async function send(status:Status){
    if(!Test||!mapped||!data||!meter)return;
    try{accept(await Test.sendTest(data.modelId,meter.id,status))}catch(e){setError(String(e))}
  }
  const event=data?.latest;
  return <View style={s.panel}>
    <View style={s.row}>
      <Text style={s.heading}>Meter test</Text>
      <Pressable style={s.button} onPress={()=>viewer.current?.reset()}><Text style={s.text}>Full building</Text></Pressable>
    </View>
    <ModelPackRenderer ref={viewer} source={source} height={315} onReady={setInfo}
      onError={setError} meterState={state} onMeterPress={id=>setSelected(id)}/>
    {!!error&&<Text selectable style={s.red}>{error}</Text>}
    {info&&data&&!mapped&&<Text style={s.red}>Mismatched ModelPack. Events are disabled.</Text>}
    {data&&!data.enabled&&<Pressable style={[s.button,s.allow]} onPress={enable}>
      <Text style={s.text}>{requestBlocked?'Open notification settings':'Enable Android notifications'}</Text>
    </Pressable>}
    <Text style={[s.text,event&&event.status!=='ON'?s.red:s.green]}>
      {event?event.id+' · '+event.title: mapped?'Both meters on':'Loading test building…'}
    </Text>
    <Text style={s.small}>{event?event.message+' · '+data?.delivery:
      'Simulated readings only. Select a floor meter and send a test.'}</Text>
    <View style={s.row}>
      {data?.meters.map(m=><Pressable key={m.id} accessibilityRole="button"
        accessibilityState={{selected:m.id===meter?.id}}
        style={[s.button,s.grow,m.id===meter?.id&&s.active]} onPress={()=>setSelected(m.id)}>
        <Text style={s.text}>{m.label}</Text>
        <Text style={m.status==='ON'?s.green:s.red}>{m.status}</Text>
      </Pressable>)}
    </View>
    <View style={s.row}>
      {states.map(v=><Pressable key={v} accessibilityRole="button" disabled={!mapped||v===meter?.status}
        style={[s.button,s.command,(!mapped||v===meter?.status)&&s.muted]} onPress={()=>void send(v)}>
        <Text style={v==='ON'?s.green:s.red}>{v}</Text>
      </Pressable>)}
    </View>
    <Text style={s.small}>TEST ONLY · {data?.enabled?'Android alerts enabled':'System alerts blocked or awaiting permission'}</Text>
  </View>;
}

const s=StyleSheet.create({
  panel:{padding:10,gap:10,backgroundColor:'#0B1317',borderRadius:16},
  row:{flexDirection:'row',gap:7,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'},
  heading:{fontSize:19,fontWeight:'700',color:'#F0F8F7'},
  text:{fontSize:14,fontWeight:'600',color:'#E9F2F4'},
  small:{fontSize:12,color:'#9EB4BD'},red:{color:'#FF858A',fontWeight:'700'},
  green:{color:'#67EDBD',fontWeight:'700'},button:{minHeight:44,padding:9,alignItems:'center',justifyContent:'center',borderWidth:1,
    backgroundColor:'#152127',borderColor:'#34464A',borderRadius:10},
  grow:{flexGrow:1},active:{borderColor:'#A3DDD7',backgroundColor:'#23393D'},
  command:{flexGrow:1,paddingHorizontal:8},muted:{opacity:0.47},allow:{backgroundColor:'#245945'},
});
