import React, {useMemo} from 'react';
import {View} from 'react-native';
import Svg, {Circle, Defs, LinearGradient, Path, Rect, Stop} from 'react-native-svg';

type Props = {
  values: number[];
  type?: 'line' | 'bars';
  height?: number;
  id: string;
};

const W = 320;
const H = 100;
const POINTS = 14;

function seriesOf(values: number[]) {
  const filtered = values.filter(n => Number.isFinite(n) && n >= 0).slice(-POINTS);
  if (filtered.length === 0) return new Array<number>(POINTS).fill(0);
  return [...new Array<number>(POINTS - filtered.length).fill(filtered[0]), ...filtered];
}

function curve(points: Array<{x: number; y: number}>) {
  if (!points.length) return '';
  let out = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i - 1];
    const n = points[i];
    const mid = (p.x + n.x) / 2;
    out += ` C ${mid} ${p.y}, ${mid} ${n.y}, ${n.x} ${n.y}`;
  }
  return out;
}

/** Reuses the three-layer neon treatment and morphs new measurements, never fakes motion when data is static. */
export default function GlowMiniChart({values, type = 'line', height = 90, id}: Props) {
  // Recompute only when the supplied reading series actually changes.
  const current = useMemo(() => seriesOf(values), [values]);


  const graph = useMemo(() => {
    const highest = Math.max(1, ...current);
    const lowest = Math.min(...current);
    const range = Math.max(0.1, highest - lowest);
    const pts = current.map((value, i) => ({
      x: i / (POINTS - 1) * W,
      y: 82 - ((value - lowest) / range) * 64,
    }));
    const path = curve(pts);
    return {pts, path, area: `${path} L ${W} ${H} L 0 ${H} Z`, highest};
  }, [current]);

  return (
    <View style={{height, width: '100%', overflow: 'hidden'}}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={`fill-${id}`} x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#62FFA0" stopOpacity={0.31}/>
            <Stop offset="100%" stopColor="#22EB74" stopOpacity={0}/>
          </LinearGradient>
          <LinearGradient id={`bars-${id}`} x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#9AFFC2" stopOpacity={0.92}/>
            <Stop offset="100%" stopColor="#2FE985" stopOpacity={0.25}/>
          </LinearGradient>
        </Defs>
        {type === 'line' ? (
          <>
            <Path d={graph.area} fill={`url(#fill-${id})`}/>
            <Path d={graph.path} fill="none" stroke="#2DFF76" strokeOpacity={0.12} strokeWidth={13} strokeLinecap="round" />
            <Path d={graph.path} fill="none" stroke="#5EFF9A" strokeOpacity={0.37} strokeWidth={6} strokeLinecap="round" />
            <Path d={graph.path} fill="none" stroke="#A2FFC4" strokeWidth={2.65} strokeLinecap="round" />
            <Circle cx={graph.pts[POINTS - 1].x} cy={graph.pts[POINTS - 1].y} r={6} fill="#71FFAB" opacity={0.22}/>
            <Circle cx={graph.pts[POINTS - 1].x} cy={graph.pts[POINTS - 1].y} r={3.3} fill="#D7FFE5"/>
          </>
        ) : (
          <>
            <Path d={`M0 95 H${W}`} stroke="#57C991" strokeOpacity={0.21} strokeWidth={1}/>
            {current.map((n, i) => {
              const width = W / POINTS - 7;
              const h = Math.max(3, n / graph.highest * 77);
              const x = i * (W / POINTS) + 3.5;
              return (
                <React.Fragment key={i}>
                  {i === POINTS - 1 && <Rect x={x - 3} y={94 - h - 2} width={width + 6} height={h + 4} rx={8} fill="#52FFA2" opacity={0.15}/>}
                  <Rect x={x} y={94 - h} width={width} height={h} rx={5} fill={`url(#bars-${id})`} opacity={i < POINTS - 3 ? 0.40 + i * 0.03 : 1}/>
                </React.Fragment>
              );
            })}
          </>
        )}
      </Svg>
    </View>
  );
}
