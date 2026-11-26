import {useIsFocused} from '@react-navigation/native';
import React, {useEffect, useMemo, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Activity, TrendingDown, TrendingUp} from 'lucide-react-native';
import GlowPanel from './GlowPanel';
import GlowMiniChart from './GlowMiniChart';

export type DailyEnergyReading = {date: string; kwh: number};

type Props = {
  /** Seven or more timestamped days, sorted by date inside the card. Omit for DEMO. */
  dailyEnergy?: DailyEnergyReading[];
};

const DEMO_DAYS = [25.8, 27.1, 26.3, 24.2, 25.1, 22.8, 23.4];

const valid = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0;

export default function UsageInsightsCard({dailyEnergy}: Props) {
  const isFocused = useIsFocused();
  const isDemo = dailyEnergy === undefined;
  const [demo, setDemo] = useState(DEMO_DAYS);

  useEffect(() => {
    if (!isDemo || !isFocused) return;
    const timer = setInterval(() => {
      setDemo(old => old.map((v, i) => i === old.length - 1
        ? Math.max(0, v + Math.random() * 0.018)
        : v));
    }, 3000);
    return () => clearInterval(timer);
  }, [isDemo, isFocused]);

  const values = useMemo(() => isDemo
    ? demo
    : (dailyEnergy ?? [])
      .filter(x => !!x.date && valid(x.kwh))
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-7)
      .map(x => x.kwh), [isDemo, demo, dailyEnergy]);

  const last = values.length ? values[values.length - 1] : undefined;
  const previous = values.length >= 2 ? values[values.length - 2] : undefined;
  const percentage = last !== undefined && previous !== undefined && previous > 0
    ? ((last - previous) / previous * 100)
    : null;
  const down = percentage !== null && percentage < 0;

  return (
    <GlowPanel id="insights" style={styles.panel}>
      <View style={styles.header}>
        <View style={styles.titleWrap}>
          <Activity size={19} color="#93FFC1" strokeWidth={1.9}/>
          <Text style={styles.title}>Usage Insights</Text>
        </View>
        <Text style={styles.badge}>{isDemo ? 'DEMO' : 'DATA'}</Text>
      </View>
      <View style={styles.metricRow}>
        <View>
          <Text style={styles.label}>TODAY'S ENERGY</Text>
          <Text style={styles.number}>{last !== undefined ? last.toFixed(2) : '—'}<Text style={styles.unit}> kWh</Text></Text>
        </View>
        {percentage !== null && (
          <View style={styles.change}>
            {down ? <TrendingDown size={13} color="#A0FFC1"/> : <TrendingUp size={13} color="#EFCB77"/>}
            <Text style={[styles.changeText, !down && {color: '#EFCB77'}]}>{Math.abs(percentage).toFixed(1)}%</Text>
          </View>
        )}
      </View>
      {values.length > 0 ? (
        <GlowMiniChart id="insights-trend" values={values} type="line" height={116}/>
      ) : (
        <View style={styles.empty}><Text style={styles.detail}>Waiting for daily readings</Text></View>
      )}
      <Text style={styles.detail} numberOfLines={1}>7-day energy trend · {isDemo ? 'Simulated' : 'From supplied data'}</Text>
    </GlowPanel>
  );
}

const styles = StyleSheet.create({
  panel: {minHeight: 270, paddingBottom: 21},
  header: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  titleWrap: {flexDirection: 'row', alignItems: 'center', gap: 7},
  title: {color: '#F0FFF4', fontSize: 16, fontWeight: '700'},
  badge: {color: '#96CFB0', fontSize: 9, fontWeight: '700', letterSpacing: 1},
  metricRow: {marginTop: 16, marginBottom: 3, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end'},
  label: {color: '#A0C5AF', fontSize: 9, letterSpacing: 1, fontWeight: '700'},
  number: {color: '#F1FFF5', fontSize: 29, fontWeight: '800', marginTop: 4},
  unit: {color: '#9EECBA', fontSize: 13, fontWeight: '700'},
  change: {flexDirection: 'row', alignItems: 'center', gap: 3, marginBottom: 5},
  changeText: {color: '#A0FFC1', fontWeight: '700', fontSize: 11},
  detail: {color: '#9FC4B0', fontSize: 10, marginTop: 3},
  empty: {height: 116, alignItems: 'center', justifyContent: 'center'},
});
