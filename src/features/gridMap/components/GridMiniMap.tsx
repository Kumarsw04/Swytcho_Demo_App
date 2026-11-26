import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Svg, {Circle, Line, Rect} from 'react-native-svg';
import type {GridAsset, OperationalStatus} from '../data/gridDemoNetwork';
import {ASSET_BY_ID, GRID_WIDTH, GRID_HEIGHT} from '../data/gridDemoNetwork';

type Props = {
  nodes: GridAsset[];
  statuses: Record<string, OperationalStatus>;
  selectedId: string;
  scrollX: number;
  scrollY: number;
  viewWidth: number;
  viewHeight: number;
  zoom: number;
};

const MAP_W = 138;
const MAP_H = 109;

export default function GridMiniMap({
  nodes, statuses, selectedId, scrollX, scrollY,
  viewWidth, viewHeight, zoom,
}: Props) {
  const ids = new Set(nodes.map(node => node.id));
  const sx = MAP_W / GRID_WIDTH;
  const sy = MAP_H / GRID_HEIGHT;
  const markerColor = (id:string) => statuses[id] === 'fault' ? '#F16C77'
    : statuses[id] === 'energized' ? '#26D8A0' : '#8695A2';

  const vx = Math.min(MAP_W, (scrollX / zoom) * sx);
  const vy = Math.min(MAP_H, (scrollY / zoom) * sy);
  const vw = Math.min(MAP_W - vx, (viewWidth / zoom) * sx);
  const vh = Math.min(MAP_H - vy, (viewHeight / zoom) * sy);

  return (
    <View style={styles.frame}>
      <Text style={styles.title}>YOUR POSITION</Text>
      <Svg width={MAP_W} height={MAP_H} viewBox={`0 0 ${MAP_W} ${MAP_H}`}>
        <Rect x={0} y={0} width={MAP_W} height={MAP_H} fill="#0A1D24" rx={5}/>
        {nodes.filter(node => node.parentId && ids.has(node.parentId)).map(node => {
          const parent = ASSET_BY_ID[node.parentId!];
          return <Line key={node.id} x1={parent.x*sx} y1={parent.y*sy} x2={node.x*sx} y2={node.y*sy}
            stroke={markerColor(node.id)} strokeWidth={1} opacity={0.65}/>;
        })}
        {nodes.map(node => (
          <Circle key={node.id} cx={node.x*sx} cy={node.y*sy} r={node.id===selectedId?3.4:2}
            fill={markerColor(node.id)} stroke={node.id===selectedId?'#FFFFFF':'none'} strokeWidth={0.8}/>
        ))}
        <Rect x={vx} y={vy} width={Math.max(1,vw)} height={Math.max(1,vh)}
          fill="rgba(255,255,255,0.07)" stroke="#FFFFFF" strokeWidth={1.2} rx={2}/>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {backgroundColor:'rgba(13, 27, 34, 0.95)', borderRadius:10, borderWidth:1,
    borderColor:'#54716E', padding:6, elevation:6},
  title: {fontSize:8, color:'#9DB9B4', letterSpacing:.7, marginBottom:5, fontWeight:'700'},
});
