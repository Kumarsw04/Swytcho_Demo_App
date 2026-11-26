import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, StyleSheet, Text, View} from 'react-native';
import Svg, {Circle, Defs, LinearGradient, Path, Rect, Stop} from 'react-native-svg';
import {Sun} from 'lucide-react-native';
import {useDayNightTheme} from '../../../theme/DayNightTheme';

export type SolarReading = {
  timestamp: number; // Unix milliseconds
  kw: number;        // instantaneous solar power, not kWh
};

type Props = {
  // When omitted: clearly labeled, animated DEMO data.
  // When supplied: this component does NOT generate fake readings.
  readings?: SolarReading[];
  todayKwh?: number | null;
  capacityKw?: number | null;
  compact?: boolean;
};

const COUNT = 18;
const WIDTH = 150;
const HEIGHT = 62;
const DEMO_MS = 3000;
const DEMO_SEED = [1.7, 1.8, 2.2, 2.0, 2.6, 2.4, 3.0, 3.25, 2.9,
  3.55, 3.7, 3.3, 3.45, 3.95, 3.7, 3.55, 4.05, 3.8];

const good = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0;

function demoSeed(): SolarReading[] {
  const now = Date.now();
  return DEMO_SEED.map((kw, i) => ({
    timestamp: now - (DEMO_SEED.length - i - 1) * DEMO_MS,
    kw,
  }));
}

function recentSeries(readings: SolarReading[]): number[] {
  const values = readings
    .filter(r => good(r.kw) && Number.isFinite(r.timestamp))
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-COUNT)
    .map(r => r.kw);
  return values.length
    ? [...Array(COUNT - values.length).fill(values[0]), ...values]
    : Array(COUNT).fill(0);
}

function smoothPath(points: Array<{x: number; y: number}>) {
  if (!points.length) return '';
  let result = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i - 1];
    const n = points[i];
    const mid = (p.x + n.x) / 2;
    result += ` C ${mid.toFixed(2)} ${p.y.toFixed(2)}, ${mid.toFixed(2)} ${n.y.toFixed(2)}, ${n.x.toFixed(2)} ${n.y.toFixed(2)}`;
  }
  return result;
}

export default function SolarGenerationCard({readings, todayKwh, capacityKw, compact = false}: Props) {
  const {mode} = useDayNightTheme();
  const isDemo = readings === undefined;
  const [demo, setDemo] = useState(() => ({readings: demoSeed(), energy: 12.64}));
  const source = isDemo ? demo.readings : readings;
  const target = useMemo(() => recentSeries(source ?? []), [source]);
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);
  const transition = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0.55)).current;

  useEffect(() => {
    if (!isDemo) return;
    const timer = setInterval(() => {
      setDemo(previous => {
        const last = previous.readings[previous.readings.length - 1]?.kw ?? 3.8;
        const next = Math.max(0, Math.min(6.5,
          last + (Math.random() - 0.5) * 0.58 + (3.6 - last) * 0.08));
        const kw = Number(next.toFixed(3));
        return {
          readings: [...previous.readings.slice(-(COUNT - 1)), {timestamp: Date.now(), kw}],
          energy: previous.energy + (kw * DEMO_MS) / 3_600_000,
        };
      });
    }, DEMO_MS);
    return () => clearInterval(timer);
  }, [isDemo]);

  useEffect(() => {
    const from = shownRef.current.slice();
    let lastStep = -1;
    transition.stopAnimation();
    transition.setValue(0);
    const id = transition.addListener(({value}) => {
      if (value < 1 && value - lastStep < 0.075) return;
      lastStep = value;
      const frame = from.map((v, i) => v + (target[i] - v) * value);
      shownRef.current = frame;
      setShown(frame);
    });
    Animated.timing(transition, {
      toValue: 1,
      duration: 750,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false, // SVG path points update via JS
    }).start(({finished}) => {
      if (finished) {
        shownRef.current = target;
        setShown(target);
      }
    });
    return () => {
      transition.stopAnimation();
      transition.removeListener(id);
    };
  }, [target, transition]);

  useEffect(() => {
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(pulse, {toValue: 1, duration: 1700, useNativeDriver: true}),
      Animated.timing(pulse, {toValue: 0.50, duration: 1700, useNativeDriver: true}),
    ]));
    animation.start();
    return () => animation.stop();
  }, [pulse]);

  const latest = (source ?? [])
    .filter(r => good(r.kw) && Number.isFinite(r.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-1)[0];
  const powerKw = latest?.kw;
  const available = powerKw !== undefined;
  const energy = isDemo ? demo.energy : todayKwh;
  const ratedPower = isDemo ? 5.5 : capacityKw;
  const utilisation = good(ratedPower) && ratedPower > 0 && available
    ? Math.min(100, powerKw / ratedPower * 100)
    : null;

  const chart = useMemo(() => {
    const lowRaw = Math.min(...shown);
    const highRaw = Math.max(...shown);
    const pad = Math.max((highRaw - lowRaw) * 0.4, 0.16);
    const low = Math.max(0, lowRaw - pad);
    const span = Math.max(highRaw + pad - low, 0.5);
    const points = shown.map((kw, i) => ({
      x: (i / (COUNT - 1)) * WIDTH,
      y: 52 - ((kw - low) / span) * 41,
    }));
    const line = smoothPath(points);
    // Highlight the actual highest measured point in the visible series.
    // These graph values are not a fabricated daily solar production curve.
    const peakIndex = shown.reduce(
      (best, value, index) => value > shown[best] ? index : best,
      0,
    );
    return {
      line,
      area: `${line} L ${WIDTH} ${HEIGHT} L 0 ${HEIGHT} Z`,
      last: points[COUNT - 1],
      peak: points[peakIndex],
    };
  }, [shown]);

  const night = mode === 'night';
  const base = night ? '#091915' : '#163027';
  const border = night ? '#35594B' : '#4F7961';

  return (
    <View style={[styles.card, compact && styles.cardCompact, {backgroundColor: base, borderColor: border}]}
      accessibilityLabel={`Solar generation, ${available ? `${powerKw.toFixed(2)} kilowatts` : 'waiting for readings'}, ${isDemo ? 'simulated' : 'data source'}`}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.wash]} />
      <View pointerEvents="none" style={styles.cornerGlow} />
      <View style={styles.header}>
        <View style={[styles.iconCircle, compact && styles.iconCircleCompact]}><Sun color="#A2FFB4" size={21} strokeWidth={1.9} /></View>
        <View style={styles.status}>
          <Animated.View style={[styles.statusDot, {opacity: pulse}]} />
          <Text style={styles.statusText}>{isDemo ? 'DEMO' : available ? 'DATA' : 'WAITING'}</Text>
        </View>
      </View>
      <Text style={[styles.title, compact && styles.titleCompact]} numberOfLines={2}>Solar Generation</Text>
      <View style={styles.readingRow}>
        <Text style={[styles.power, compact && styles.powerCompact]}>{available ? powerKw.toFixed(2) : '—'}</Text>
        <Text style={[styles.kw, compact && styles.kwCompact]}>kW</Text>
      </View>
      <Text style={[styles.detail, compact && styles.detailCompact]} numberOfLines={1}>
        {good(energy) ? `${energy.toFixed(2)} kWh today` : 'Today — kWh'}
      </Text>
      {/* SOLAR: a luminous flowing generation area, marked at the real peak.
          Each plotted point is taken from the supplied recent power readings. */}
      <View style={[styles.chartBox, compact && styles.chartBoxCompact]}>
        {available ? (
          <Svg width="100%" height="100%" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
            <Defs>
              <LinearGradient id="solar-card-area" x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor="#8DFFC1" stopOpacity={0.46}/>
                <Stop offset="55%" stopColor="#42E68F" stopOpacity={0.15}/>
                <Stop offset="100%" stopColor="#42E68F" stopOpacity={0}/>
              </LinearGradient>
              <LinearGradient id="solar-peak-ray" x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor="#C4FFE0" stopOpacity={0.38}/>
                <Stop offset="100%" stopColor="#C4FFE0" stopOpacity={0}/>
              </LinearGradient>
            </Defs>
            {/* A calm baseline makes the production area readable at small sizes. */}
            <Path d={`M 0 ${HEIGHT - 1} H ${WIDTH}`} fill="none"
              stroke="#80DFAF" strokeWidth={0.6} strokeOpacity={0.20}/>
            <Path d={chart.area} fill="url(#solar-card-area)" />
            <Path d={`M ${chart.peak.x.toFixed(2)} ${chart.peak.y.toFixed(2)} V ${HEIGHT}`}
              fill="none" stroke="url(#solar-peak-ray)" strokeWidth={1.2}/>
            {/* Same 3-pass neon light treatment as the Hero card. */}
            <Path d={chart.line} stroke="#40FF92" strokeOpacity={0.10}
              strokeWidth={11} fill="none" strokeLinecap="round" />
            <Path d={chart.line} stroke="#67F6A7" strokeOpacity={0.30}
              strokeWidth={5} fill="none" strokeLinecap="round" />
            <Path d={chart.line} stroke="#A6FFCE" strokeWidth={2.2}
              fill="none" strokeLinecap="round" />
            {/* The halo belongs to the measured peak, not a decorative point. */}
            <Circle cx={chart.peak.x} cy={chart.peak.y} r={8.5}
              fill="#62FFC0" opacity={0.14}/>
            <Circle cx={chart.peak.x} cy={chart.peak.y} r={4}
              fill="#ACFFCE" opacity={0.94}/>
            <Circle cx={chart.last.x} cy={chart.last.y} r={2.8}
              fill="#F0FFF5"/>
          </Svg>
        ) : <Text style={styles.waiting}>Awaiting solar readings</Text>}
      </View>
      <Text style={[styles.footer, compact && styles.footerCompact]} numberOfLines={1}>
        {utilisation !== null ? `${Math.round(utilisation)}% of ${ratedPower?.toFixed(1)} kW capacity` : 'Solar performance'}
      </Text>
      <Animated.View pointerEvents="none" style={[styles.bottomGlow, compact && styles.bottomGlowCompact, {opacity: pulse}]}>
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="solar-card-bottom" x1="0%" x2="0%" y1="100%" y2="0%">
              <Stop offset="0%" stopColor="#21FF68" stopOpacity={0.80}/>
              <Stop offset="65%" stopColor="#21FF68" stopOpacity={0.16}/>
              <Stop offset="100%" stopColor="#21FF68" stopOpacity={0}/>
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#solar-card-bottom)"/>
        </Svg>
      </Animated.View>
      <View pointerEvents="none" style={styles.bottomEdge} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {height: 253, borderWidth: 1, borderRadius: 26, overflow: 'hidden',
    paddingTop: 13, paddingHorizontal: 13, paddingBottom: 17,
    shadowColor: '#00CF5A', shadowOpacity: 0.12, shadowRadius: 14, elevation: 3},
  cardCompact: {height: 205, paddingTop: 10, paddingHorizontal: 10, paddingBottom: 13, borderRadius: 23},
  wash: {backgroundColor: 'rgba(64,155,93,0.055)', borderRadius: 26},
  cornerGlow: {position: 'absolute', width: 112, height: 112, borderRadius: 56,
    top: -54, right: -46, backgroundColor: 'rgba(77,255,131,0.07)'},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  iconCircle: {height: 35, width: 35, borderRadius: 17.5,
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(113,255,150,0.10)'},
  iconCircleCompact: {height: 28, width: 28, borderRadius: 14},
  status: {flexDirection: 'row', alignItems: 'center', gap: 4},
  statusDot: {height: 5, width: 5, borderRadius: 3, backgroundColor: '#79FCA0'},
  statusText: {color: '#A8D5B6', fontSize: 8, fontWeight: '800'},
  title: {marginTop: 10, fontSize: 14, fontWeight: '700', color: '#F1FFF3', minHeight: 34},
  titleCompact: {fontSize: 12, minHeight: 28, marginTop: 8},
  readingRow: {flexDirection: 'row', alignItems: 'baseline', gap: 4, marginTop: 3},
  power: {fontSize: 27, fontWeight: '800', letterSpacing: -0.7, color: '#EEFFF2'},
  powerCompact: {fontSize: 22},
  kw: {fontSize: 11, fontWeight: '700', color: '#92FFAC'},
  kwCompact: {fontSize: 10},
  detail: {fontSize: 10, marginTop: 4, color: '#B0D2B9'},
  detailCompact: {fontSize: 9},
  chartBox: {height: 62, marginTop: 'auto', marginBottom: 4},
  chartBoxCompact: {height: 43, marginBottom: 3},
  waiting: {fontSize: 10, alignSelf: 'center', marginTop: 20, color: '#A0B8A8'},
  footer: {fontSize: 9, color: '#A3C6AF', marginBottom: 6},
  footerCompact: {fontSize: 8, marginBottom: 3},
  bottomGlow: {position: 'absolute', bottom: 0, left: 0, right: 0, height: 48},
  bottomGlowCompact: {height: 36},
  bottomEdge: {position: 'absolute', left: 15, right: 15, bottom: 0, height: 2,
    backgroundColor: '#54FA87', opacity: 0.88, borderRadius: 8},
});
