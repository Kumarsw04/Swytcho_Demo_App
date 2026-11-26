import {useIsFocused} from '@react-navigation/native';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Animated,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';

import {useDayNightTheme} from '../../../theme/DayNightTheme';

// One sample = a measured power value at a moment in time.
// kW is instantaneous power. kWh is accumulated energy.
export type EnergyReading = {
  timestamp: number; // Unix milliseconds
  kw: number;
};

type HeroEnergyCardProps = {
  // Pass readings from your API/hook when the backend is connected.
  // Omitting this prop enables an explicitly labeled animated demo.
  readings?: EnergyReading[];
  todayKwh?: number | null;
};

const MAX_POINTS = 26;
const GRAPH_WIDTH = 320;
const GRAPH_HEIGHT = 138;
const DEMO_INTERVAL_MS = 3000;

const DEMO_VALUES = [
  7.2, 7.35, 7.28, 7.44, 7.1, 6.93, 7.18, 7.2, 6.85,
  7.05, 7.65, 8.3, 9.6, 10.2, 9.1, 7.75, 7.2, 7.05,
  7.5, 7.8, 7.68, 7.35, 7.22, 7.51, 7.61, 8.42,
];

function makeDemoReadings(): EnergyReading[] {
  const now = Date.now();
  return DEMO_VALUES.map((kw, index) => ({
    timestamp: now - (DEMO_VALUES.length - 1 - index) * DEMO_INTERVAL_MS,
    kw,
  }));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeSeries(source: EnergyReading[]): number[] {
  const valid = source
    .filter(item => Number.isFinite(item.kw) && item.kw >= 0)
    .slice(-MAX_POINTS)
    .map(item => item.kw);

  if (valid.length === 0) {
    return Array.from({length: MAX_POINTS}, () => 0);
  }

  return [
    ...Array.from({length: MAX_POINTS - valid.length}, () => valid[0]),
    ...valid,
  ];
}

function makeSmoothPath(points: Array<{x: number; y: number}>): string {
  if (points.length === 0) {
    return '';
  }

  let path = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;

  for (let i = 1; i < points.length; i += 1) {
    const previous = points[i - 1];
    const next = points[i];
    const middleX = (previous.x + next.x) / 2;

    path += ` C ${middleX.toFixed(2)} ${previous.y.toFixed(2)},`;
    path += ` ${middleX.toFixed(2)} ${next.y.toFixed(2)},`;
    path += ` ${next.x.toFixed(2)} ${next.y.toFixed(2)}`;
  }

  return path;
}

export default function HeroEnergyCard({
  readings,
  todayKwh,
}: HeroEnergyCardProps) {
  const {mode} = useDayNightTheme();
  const isFocused = useIsFocused();
  const isNight = mode === 'night';
  const isDemo = readings === undefined;

  const [demoReadings, setDemoReadings] = useState<EnergyReading[]>(
    makeDemoReadings,
  );

  const sourceReadings = isDemo ? demoReadings : readings;
  const nextSeries = useMemo(
    () => normalizeSeries(sourceReadings ?? []),
    [sourceReadings],
  );

  // Draw one chart state per incoming reading, instead of rebuilding all SVG paths
  // 10+ times on the JavaScript thread during each 3-second interval.
  const visibleSeries = nextSeries;
  const pulse = useRef(new Animated.Value(0.4)).current;

  // Demo only: replace this timer with the real backend's incoming readings.
  useEffect(() => {
    if (!isDemo || !isFocused) {
      return;
    }

    const timer = setInterval(() => {
      setDemoReadings(previous => {
        const lastKw = previous[previous.length - 1]?.kw ?? 8.0;
        const nextKw = clamp(
          lastKw + (Math.random() - 0.5) * 1.1 + (8 - lastKw) * 0.10,
          3.6,
          11.9,
        );

        return [
          ...previous.slice(-(MAX_POINTS - 1)),
          {timestamp: Date.now(), kw: Number(nextKw.toFixed(2))},
        ];
      });
    }, DEMO_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [isDemo, isFocused]);


  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const breathing = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1600,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 1600,
          useNativeDriver: true,
        }),
      ]),
    );

    breathing.start();
    return () => breathing.stop();
  }, [pulse, isFocused]);

  const hasData = sourceReadings?.some(
    item => Number.isFinite(item.kw) && item.kw >= 0,
  ) ?? false;
  const latestReading = sourceReadings
    ?.slice()
    .reverse()
    .find(item => Number.isFinite(item.kw) && item.kw >= 0);
  const currentKw = latestReading?.kw;

  const chart = useMemo(() => {
    const smallest = Math.min(...visibleSeries);
    const largest = Math.max(...visibleSeries);
    const lower = Math.max(0, smallest - 1.25);
    const upper = largest + 1.25;
    const span = Math.max(upper - lower, 1);

    const points = visibleSeries.map((value, index) => ({
      x: (index / (MAX_POINTS - 1)) * GRAPH_WIDTH,
      y: 124 - ((value - lower) / span) * 105,
    }));
    const line = makeSmoothPath(points);
    const first = points[0];
    const last = points[points.length - 1];
    const area = `${line} L ${last.x} ${GRAPH_HEIGHT} L ${first.x} ${GRAPH_HEIGHT} Z`;

    return {line, area, last};
  }, [visibleSeries]);

  const cardBackground = isNight ? '#091915' : '#163027';
  const borderColor = isNight ? '#35594B' : '#4F7961';

  return (
    <View
      accessibilityLabel="Building energy consumption card"
      style={[
        styles.card,
        {backgroundColor: cardBackground, borderColor},
      ]}>
      {/* Ambient interior illumination: no expensive live background blur. */}
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.innerGlow]}
      />

      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.eyebrow}>SWYTCHO · BUILDING OVERVIEW</Text>
          <Text style={styles.title}>Live Energy Usage</Text>
        </View>
        <View style={styles.statusBadge}>
          <Animated.View
            style={[styles.statusDot, {opacity: pulse}]}
          />
          <Text style={styles.statusText}>
            {isDemo ? 'DEMO' : hasData ? 'DATA' : 'WAITING'}
          </Text>
        </View>
      </View>

      <View style={styles.graphBox}>
        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`}
          preserveAspectRatio="none">
          <Defs>
            <LinearGradient
              id="swytchoEnergyArea"
              x1="0%"
              y1="0%"
              x2="0%"
              y2="100%">
              <Stop offset="0%" stopColor="#5DFF87" stopOpacity={0.28} />
              <Stop offset="100%" stopColor="#5DFF87" stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Path d={chart.area} fill="url(#swytchoEnergyArea)" />
          <Path
            d={chart.line}
            fill="none"
            stroke="#48FF87"
            strokeWidth={13}
            strokeOpacity={0.07}
            strokeLinecap="round"
          />
          <Path
            d={chart.line}
            fill="none"
            stroke="#61F98C"
            strokeWidth={6}
            strokeOpacity={0.2}
            strokeLinecap="round"
          />
          <Path
            d={chart.line}
            fill="none"
            stroke="#92FFAC"
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle
            cx={chart.last.x}
            cy={chart.last.y}
            r={10}
            fill="#4DFF83"
            opacity={0.14}
          />
          <Circle
            cx={chart.last.x}
            cy={chart.last.y}
            r={4.5}
            fill="#A5FFB8"
          />
        </Svg>
      </View>

      <View style={styles.metricRow}>
        <View>
          <Text style={styles.metricLabel}>CURRENT POWER</Text>
          <View style={styles.metricValueRow}>
            <Text style={styles.metricNumber}>
              {currentKw === undefined ? '—' : currentKw.toFixed(2)}
            </Text>
            <Text style={styles.metricUnit}>kW</Text>
          </View>
        </View>
        <View style={styles.dailyBlock}>
          <Text style={styles.metricLabel}>TODAY</Text>
          <Text style={styles.dailyText}>
            {todayKwh == null ? '—' : todayKwh.toFixed(1)} kWh
          </Text>
        </View>
      </View>

      <Text style={styles.footerText}>
        {isDemo
          ? 'Simulated readings · Updates every 3 seconds'
          : hasData
            ? 'Timestamped readings from your data source'
            : 'Waiting for energy readings'}
      </Text>

      <Animated.View
        pointerEvents="none"
        style={[styles.bottomGlow, {opacity: pulse}]}>
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient
              id="swytchoEnergyBottom"
              x1="0%"
              y1="100%"
              x2="0%"
              y2="0%">
              <Stop offset="0%" stopColor="#21FF68" stopOpacity={0.8} />
              <Stop offset="65%" stopColor="#21FF68" stopOpacity={0.19} />
              <Stop offset="100%" stopColor="#21FF68" stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#swytchoEnergyBottom)" />
        </Svg>
      </Animated.View>
      <View pointerEvents="none" style={styles.bottomEdge} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: 338,
    width: '100%',
    overflow: 'hidden',
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 20,
    paddingBottom: 36,
    elevation: 4,
    shadowColor: '#00CF5A',
    shadowOpacity: 0.13,
    shadowRadius: 17,
  },
  innerGlow: {
    backgroundColor: 'rgba(64, 155, 93, 0.055)',
    borderRadius: 28,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerText: {
    flex: 1,
  },
  eyebrow: {
    color: '#91B9A3',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  title: {
    color: '#F1FFF3',
    fontSize: 21,
    fontWeight: '700',
    marginTop: 7,
  },
  statusBadge: {
    borderRadius: 20,
    borderColor: '#477C60',
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#78FBA0',
  },
  statusText: {
    color: '#B6EAC7',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  graphBox: {
    height: 139,
    marginTop: 17,
    marginBottom: 16,
  },
  metricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    gap: 12,
  },
  metricLabel: {
    color: '#99BCA9',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    marginBottom: 4,
  },
  metricValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  metricNumber: {
    color: '#EAFFF0',
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: -1.3,
  },
  metricUnit: {
    color: '#8DFAAF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 3,
  },
  dailyBlock: {
    alignItems: 'flex-end',
    paddingBottom: 4,
  },
  dailyText: {
    color: '#DBF5E4',
    fontSize: 13,
    fontWeight: '600',
  },
  footerText: {
    color: '#8EAD9D',
    fontSize: 10,
    marginTop: 10,
  },
  bottomGlow: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 54,
  },
  bottomEdge: {
    position: 'absolute',
    bottom: 0,
    left: 24,
    right: 24,
    height: 3,
    backgroundColor: '#54FA87',
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    opacity: 0.85,
  },
});
