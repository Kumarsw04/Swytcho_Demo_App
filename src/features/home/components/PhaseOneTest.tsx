// PHASE 1 · PACKAGE · GRID RC3.2
// Temporary host for device testing. This file is never part of the npm package.
import React, {useRef, useState} from 'react';
import {Button, Text, TextInput, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {ModelPackRenderer, type BuildingViewerHandle, type BuildingInfo, type Power} from '@swytcho/building-viewer';

export default function PhaseOneTest() {
  const focused = useIsFocused();
  const [url, setURL] = useState('');
  const [source, setSource] = useState('');
  const [tools, setTools] = useState(false);
  const [info, setInfo] = useState<BuildingInfo>();
  const [power, setPower] = useState<Power>();
  const [selection, setSelection] = useState('');
  const [error, setError] = useState('');
  const viewer = useRef<BuildingViewerHandle>(null);
  if (!focused) return null;
  // URL entry is replaced by the renderer. No URL is committed to the repository.
  if (!source) return <View>
    <TextInput placeholder="ModelPack HTTPS URL" value={url} onChangeText={setURL}
      placeholderTextColor="#557276" style={{backgroundColor:'white',color:'black',padding:12}}
      selectTextOnFocus autoCapitalize="none" autoCorrect={false} keyboardType="url"/>
    {!!error && <Text style={{color:'#FFA380'}}>{error}</Text>}
    <Button title="Load ModelPack" disabled={!/^https:\/\/[^\s/]+\/\S+$/i.test(url.trim())}
      onPress={() => {setInfo(undefined);setSelection('');setPower(undefined);setError('');setSource(url.trim());}}/>
    <Button title={tools ? 'Test controls enabled' : 'Enable test controls'} onPress={() => setTools(t => !t)}/>
  </View>;
  const surface = <ModelPackRenderer ref={viewer} source={source} height={360}
    onReady={setInfo} onPowerChange={setPower} onEquipmentPress={e=>setSelection(e.category+' · '+e.assetKey)}
    onError={e=>{setError(e);setSource('');}}/>;
  if (!tools) return surface;
  return <View>
    {surface}
    <Text style={{color:'white'}}>{info?.modelId} · {power?.activeEdges.length ?? 0} paths · {selection}</Text>
    <View style={{flexDirection:'row',flexWrap:'wrap'}}>
      <Button title="Front" onPress={()=>viewer.current?.reset()}/>
      <Button title="Top" onPress={()=>viewer.current?.top()}/>
      {info?.floors.map(f=><Button key={f.id} title={f.label} onPress={()=>viewer.current?.openFloor(f.id)}/>)}
      {info?.meters.map(m=><Button key={m.id} title={m.label} onPress={()=>viewer.current?.toggleMeter(m.id)}/>)}
      <Button title="All off" onPress={()=>viewer.current?.allOff()}/>
      <Button title="Change model" onPress={()=>setSource('')}/>
    </View>
  </View>;
}
