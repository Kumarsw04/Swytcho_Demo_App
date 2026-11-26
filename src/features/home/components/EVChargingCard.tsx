import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, StyleSheet, Text, View} from 'react-native';
import Svg, {Circle, Defs, LinearGradient, Path, Rect, Stop} from 'react-native-svg';
import {BatteryCharging} from 'lucide-react-native';
import {useDayNightTheme} from '../../../theme/DayNightTheme';

export type EVReading = {
  timestamp: number; // Unix milliseconds
  kw: number;        // charge power
};

export type EVChargingStatus = 'charging' | 'idle' | 'fault' | 'disconnected';

type Props = {
  // No prop = labeled demo updates. Supplying an array disables simulation.
  readings?: EVReading[];
  status?: EVChargingStatus;
  chargePercent?: number | null; // SOC must come from the charger/vehicle, not inferred from kW
  sessionKwh?: number | null;
  activePorts?: number | null;
  totalPorts?: number | null;
  compact?: boolean;
};

const COUNT = 15;
const GRAPH_W = 150;
const GRAPH_H = 35;
const DEMO_MS = 3000;
const RING_RADIUS = 30;
const CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const DEMO_POWER = [4.7, 5.0, 5.3, 5.2, 5.8, 6.1, 5.9, 6.2,
  6.0, 6.5, 6.7, 6.6, 6.9, 6.6, 6.8];

const valid = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0;

function demoSeed(): EVReading[] {
  const now = Date.now();
  return DEMO_POWER.map((kw, i) => ({
    timestamp: now - (DEMO_POWER.length - i - 1) * DEMO_MS,
    kw,
  }));
}

function fixedSeries(readings: EVReading[]): number[] {
  const values = readings
    .filter(r => valid(r.kw) && Number.isFinite(r.timestamp))
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-COUNT)
    .map(r => r.kw);
  return values.length
    ? [...Array(COUNT - values.length).fill(values[0]), ...values]
    : Array(COUNT).fill(0);
}

export default function EVChargingCard({
  readings,
  status,
  chargePercent,
  sessionKwh,
  activePorts,
  totalPorts,
  compact = false,
}: Props) {
  const {mode} = useDayNightTheme();
  const isDemo = readings === undefined;
  const [demo, setDemo] = useState(() => ({
    readings: demoSeed(),
    chargePercent: 68,
    sessionKwh: 7.24,
  }));
  const source = isDemo ? demo.readings : readings;
  const target = useMemo(() => fixedSeries(source ?? []), [source]);
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);
  const transition = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0.5)).current;

  useEffect(() => {
    if (!isDemo) return;
    const timer = setInterval(() => {
      setDemo(previous => {
        const last = previous.readings[previous.readings.length - 1]?.kw ?? 6.8;
        const kw = Number(Math.max(0, Math.min(11,
          last + (Math.random() - 0.5) * 0.62 + (6.6 - last) * 0.08,
        )).toFixed(3));
        const addedKwh = kw * DEMO_MS / 3_600_000;
        return {
          readings: [...previous.readings.slice(-(COUNT - 1)), {timestamp: Date.now(), kw}],
          sessionKwh: previous.sessionKwh + addedKwh,
          // Illustrative 60 kWh vehicle battery. NOT used for actual telemetry.
          chargePercent: Math.min(100, previous.chargePercent + addedKwh / 60 * 100),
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
      if (value < 1 && value - lastStep < 0.085) return;
      lastStep = value;
      const frame = from.map((v, i) => v + (target[i] - v) * value);
      shownRef.current = frame;
      setShown(frame);
    });
    Animated.timing(transition, {
      toValue: 1,
      duration: 750,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false, // redraw path through JS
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
      Animated.timing(pulse, {toValue: 1, duration: 1650, useNativeDriver: true}),
      Animated.timing(pulse, {toValue: 0.5, duration: 1650, useNativeDriver: true}),
    ]));
    animation.start();
    return () => animation.stop();
  }, [pulse]);

  const latest = (source ?? [])
    .filter(r => valid(r.kw) && Number.isFinite(r.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-1)[0];
  const kw = latest?.kw;
  const hasPower = kw !== undefined;
  const soc = isDemo ? demo.chargePercent : chargePercent;
  const safeSoc = valid(soc) ? Math.min(100, soc) : null;
  const energy = isDemo ? demo.sessionKwh : sessionKwh;
  const chargingStatus = isDemo ? 'charging' : status;
  const ports = isDemo ? 2 : totalPorts;
  const occupied = isDemo ? 1 : activePorts;
  const accent = chargingStatus === 'fault' ? '#F37B81' : '#92FFAC';
  const label = chargingStatus === 'charging' ? 'CHARGING'
    : chargingStatus === 'idle' ? 'IDLE'
    : chargingStatus === 'fault' ? 'FAULT'
    : chargingStatus === 'disconnected' ? 'OFFLINE' : 'UNKNOWN';

  // EV CHARGING: discrete, rounded power bars instead of another solar-like line.
  // All bar heights come from the same timestamped kW readings as before.
  const bars = useMemo(() => {
    const top = Math.max(1, ...shown) * 1.10;
    const step = GRAPH_W / COUNT;
    return shown.map((value, index) => {
      const height = Math.max(1.3, Math.min(28, value / top * 28));
      return {
        x: index * step + 1.8,
        y: GRAPH_H - height - 2,
        height,
        width: step - 3.6,
      };
    });
  }, [shown]);

  const night = mode === 'night';
  return (
    <View style={[styles.card, compact && styles.cardCompact, {
      backgroundColor: night ? '#091915' : '#163027',
      borderColor: night ? '#35594B' : '#4F7961',
    }]} accessibilityLabel={`EV charging, ${label.toLowerCase()}, ${hasPower ? `${kw.toFixed(2)} kilowatts` : 'no power reading'}${isDemo ? ', simulated' : ''}`}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.wash]} />
      <View pointerEvents="none" style={styles.cornerGlow} />
      <View style={styles.header}>
        <View style={[styles.iconCircle, compact && styles.iconCircleCompact]}><BatteryCharging color="#A2FFB4" size={21} strokeWidth={1.9}/></View>
        <View style={styles.status}>
          <Animated.View style={[styles.statusDot, {opacity: pulse, backgroundColor: accent}]} />
          <Text style={styles.statusText}>{isDemo ? 'DEMO' : hasPower ? 'DATA' : 'WAITING'}</Text>
        </View>
      </View>
      <Text style={[styles.title, compact && styles.titleCompact]} numberOfLines={2}>EV Charging</Text>
      <View style={[styles.centerRow, compact && styles.centerRowCompact]}>
        <View style={[styles.ringBox, compact && styles.ringBoxCompact]}>
          <Svg width={compact ? 58 : 83} height={compact ? 58 : 83} viewBox="0 0 84 84">
            <Circle cx={42} cy={42} r={RING_RADIUS} stroke="#305848" strokeWidth={7} fill="none" />
            {safeSoc !== null && (
              <>
                <Circle cx={42} cy={42} r={RING_RADIUS} stroke={accent} strokeOpacity={0.12}
                  strokeWidth={15} fill="none" strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
                  strokeDashoffset={CIRCUMFERENCE * (1 - safeSoc / 100)} rotation={-90} origin="42,42" strokeLinecap="round"/>
                <Circle cx={42} cy={42} r={RING_RADIUS} stroke={accent}
                  strokeWidth={6} fill="none" strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
                  strokeDashoffset={CIRCUMFERENCE * (1 - safeSoc / 100)} rotation={-90} origin="42,42" strokeLinecap="round"/>
              </>
            )}
          </Svg>
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.socLabel]}>
            <Text style={[styles.socNumber, compact && styles.socNumberCompact]}>{safeSoc === null ? '—' : `${Math.round(safeSoc)}%`}</Text>
            <Text style={[styles.socCaption, compact && styles.socCaptionCompact]}>CHARGE</Text>
          </View>
        </View>
        <View style={[styles.metrics, compact && styles.metricsCompact]}>
          <Text style={[styles.metricLabel, compact && styles.metricLabelCompact]}>POWER</Text>
          <Text style={[styles.metricValue, compact && styles.metricValueCompact]} numberOfLines={1} adjustsFontSizeToFit>
            {hasPower ? kw.toFixed(2) : '—'}<Text style={styles.metricUnit}> kW</Text>
          </Text>
          <Text style={[styles.state, {color: accent}]}>{label}</Text>
        </View>
      </View>
      {/* EV: a charging power histogram rather than another curved line chart.
          The last measured bar gets the strongest glow. */}
      <View style={[styles.trace, compact && styles.traceCompact]}>
        {hasPower ? (
          <Svg width="100%" height="100%" viewBox={`0 0 ${GRAPH_W} ${GRAPH_H}`} preserveAspectRatio="none">
            <Defs>
              <LinearGradient id="ev-card-bar-fill" x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor={accent} stopOpacity={0.98}/>
                <Stop offset="100%" stopColor={accent} stopOpacity={0.32}/>
              </LinearGradient>
            </Defs>
            <Path d={`M 0 ${GRAPH_H - 1} H ${GRAPH_W}`}
              stroke="#7ACEA1" strokeOpacity={0.18} strokeWidth={0.7}/>
            {bars.map((bar, index) => {
              const latestBar = index === bars.length - 1;
              const recent = index >= bars.length - 4;
              return (
                <React.Fragment key={index}>
                  {latestBar && (
                    <Rect x={bar.x - 2} y={bar.y - 2}
                      width={bar.width + 4} height={bar.height + 4} rx={5}
                      fill={accent} opacity={0.18}/>
                  )}
                  <Rect x={bar.x} y={bar.y} width={bar.width}
                    height={bar.height} rx={2.5}
                    fill={recent ? 'url(#ev-card-bar-fill)' : accent}
                    opacity={recent ? 1 : 0.36 + index * 0.023}/>
                  {latestBar && (
                    <Circle cx={bar.x + bar.width / 2} cy={bar.y}
                      r={2.5} fill="#E9FFF2"/>
                  )}
                </React.Fragment>
              );
            })}
          </Svg>
        ) : <Text style={styles.waiting}>Awaiting EV readings</Text>}
      </View>
      <View style={[styles.footerRow, compact && styles.footerRowCompact]}>
        <Text style={[styles.footer, compact && styles.footerCompact]} numberOfLines={1}>
          {valid(energy) ? `${energy.toFixed(2)} kWh session` : 'Session — kWh'}
        </Text>
        <Text style={[styles.footer, compact && styles.footerCompact]} numberOfLines={1}>
          {valid(occupied) && valid(ports) && ports >= occupied ? `${occupied}/${ports} ports` : ''}
        </Text>
      </View>
      <Animated.View pointerEvents="none" style={[styles.bottomGlow, compact && styles.bottomGlowCompact, {opacity: pulse}]}>
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="ev-card-bottom" x1="0%" x2="0%" y1="100%" y2="0%">
              <Stop offset="0%" stopColor="#21FF68" stopOpacity={0.80}/>
              <Stop offset="65%" stopColor="#21FF68" stopOpacity={0.16}/>
              <Stop offset="100%" stopColor="#21FF68" stopOpacity={0}/>
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#ev-card-bottom)"/>
        </Svg>
      </Animated.View>
      <View pointerEvents="none" style={styles.bottomEdge}/>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {height: 253, borderWidth: 1, borderRadius: 26, overflow: 'hidden',
    paddingTop: 13, paddingHorizontal: 12, paddingBottom: 14,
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
  title: {marginTop: 10, fontSize: 14, fontWeight: '700', color: '#F1FFF3'},
  titleCompact: {fontSize: 12, marginTop: 8},
  centerRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: 4, minHeight: 83},
  centerRowCompact: {minHeight: 60, marginTop: 1},
  ringBox: {width: 83, height: 83},
  ringBoxCompact: {width: 58, height: 58},
  socLabel: {alignItems: 'center', justifyContent: 'center'},
  socNumber: {fontSize: 17, fontWeight: '800', color: '#EFFFF2', letterSpacing: -0.6},
  socCaption: {fontSize: 7, fontWeight: '800', color: '#A6CDB6', letterSpacing: 0.4},
  socNumberCompact: {fontSize: 13},
  socCaptionCompact: {fontSize: 5.5},
  metrics: {flex: 1, minWidth: 0, paddingLeft: 2, alignItems: 'flex-end'},
  metricsCompact: {paddingLeft: 0},
  metricLabel: {fontSize: 8, letterSpacing: 0.5, fontWeight: '700', color: '#9FBEAB'},
  metricLabelCompact: {fontSize: 7},
  metricValue: {marginTop: 4, fontSize: 18, fontWeight: '800', color: '#EEFFF2'},
  metricValueCompact: {fontSize: 14, marginTop: 2},
  metricUnit: {fontSize: 10, fontWeight: '700', color: '#92FFAC'},
  state: {marginTop: 5, fontSize: 8, fontWeight: '800', letterSpacing: 0.4},
  traceCompact: {height: 29},
  trace: {height: 35, marginTop: 'auto', marginBottom: 3},
  waiting: {fontSize: 10, alignSelf: 'center', marginTop: 12, color: '#A0B8A8'},
  footerRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 3},
  footerRowCompact: {gap: 2},
  footer: {fontSize: 9, color: '#A3C6AF', flexShrink: 1},
  footerCompact: {fontSize: 8},
  bottomGlow: {position: 'absolute', bottom: 0, left: 0, right: 0, height: 48},
  bottomGlowCompact: {height: 36},
  bottomEdge: {position: 'absolute', left: 14, right: 14, bottom: 0, height: 2,
    backgroundColor: '#54FA87', opacity: 0.88, borderRadius: 8},
});
