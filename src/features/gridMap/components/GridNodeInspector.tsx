import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useDayNightTheme} from '../../../theme/DayNightTheme';
import type {GridAsset, ManualState, OperationalStatus} from '../data/gridDemoNetwork';

type Props = {
  asset: GridAsset;
  status: OperationalStatus;
  loadKw: number;
  childrenCount: number;
  faultsDownstream: number;
  shutdownsDownstream: number;
  isExpanded: boolean;
  onToggleBranch: () => void;
  onChangeState: (state: ManualState) => void;
};

const STATUS_LABELS: Record<OperationalStatus, string> = {
  energized: 'ENERGIZED', fault: 'FAULT', off: 'INTENTIONALLY OFF', noPower: 'NO POWER',
};

export default function GridNodeInspector({
  asset, status, loadKw, childrenCount, faultsDownstream,
  shutdownsDownstream, isExpanded, onToggleBranch, onChangeState,
}: Props) {
  const {mode, colors} = useDayNightTheme();
  const night = mode === 'night';
  const border = night ? '#37565C' : '#D0DCC8';
  const background = night ? '#14262B' : '#FFF6E8';
  const statusColor = status === 'fault' ? '#E75B65'
    : status === 'energized' ? '#35BA84' : '#8996A1';

  return (
    <View style={[styles.panel, {backgroundColor: background, borderColor: border}]}>
      <View style={styles.headingRow}>
        <View style={{flex: 1}}>
          <Text style={[styles.kicker, {color: colors.secondaryText}]}>{asset.kind.toUpperCase()} · SIMULATED ASSET</Text>
          <Text style={[styles.title, {color: colors.text}]}>{asset.label}</Text>
        </View>
        <Text style={[styles.status, {color: statusColor}]}>{STATUS_LABELS[status]}</Text>
      </View>

      <View style={[styles.loadCard, {backgroundColor: night ? '#10322B' : '#E2F1DD'}]}>
        <Text style={[styles.kicker, {color: colors.secondaryText}]}>Simulated current load</Text>
        <Text style={styles.loadValue}>{loadKw.toFixed(2)} <Text style={styles.kw}>kW</Text></Text>
        <Text style={[styles.caption, {color: colors.secondaryText}]}>
          Sum of energized demo loads downstream
        </Text>
        {!!asset.generationKw && (
          <Text style={[styles.caption, {color: colors.secondaryText}]}>
            Demo generation: {asset.generationKw.toFixed(2)} kW (shown separately)
          </Text>
        )}
      </View>

      {[
        ['Equipment status', STATUS_LABELS[status]],
        ['Child connections', String(childrenCount)],
        ['Faults downstream', String(faultsDownstream)],
        ['Manual shutdowns downstream', String(shutdownsDownstream)],
      ].map(([label, value]) => (
        <View style={[styles.metricRow, {borderColor: border}]} key={label}>
          <Text style={{color: colors.secondaryText, fontSize: 12}}>{label}</Text>
          <Text style={{color: label === 'Equipment status' ? statusColor : colors.text, fontWeight: '700', fontSize: 12}}>{value}</Text>
        </View>
      ))}

      {childrenCount > 0 && (
        <Pressable onPress={onToggleBranch} style={[styles.branchButton, {borderColor: border}]} accessibilityRole="button">
          <Text style={{color: colors.primary, fontWeight:'700'}}>
            {isExpanded ? '− Collapse child connections' : '+ Expand child connections'}
          </Text>
        </Pressable>
      )}

      <Text style={[styles.sectionTitle, {color: colors.primary}]}>SIMULATION CONTROLS</Text>
      <Pressable accessibilityRole="button" onPress={() => onChangeState('normal')} style={[styles.action, styles.restore]}>
        <Text style={styles.actionText}>✓ Restore / normal</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => onChangeState('off')} style={[styles.action, styles.shutdown]}>
        <Text style={styles.actionText}>⏻ Switch OFF intentionally</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => onChangeState('fault')} style={[styles.action, styles.fault]}>
        <Text style={styles.actionText}>⚠ Simulate fault</Text>
      </Pressable>

      <Text style={[styles.footer, {color: colors.secondaryText}]}>
        Fault = red incoming connection. OFF = grey incoming connection.
        Downstream unpowered nodes are grey; healthy sibling branches stay green.
        Restore upstream supply to recover its downstream assets.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {borderWidth:1, borderRadius:17, padding:14, gap:9},
  headingRow: {flexDirection:'row', alignItems:'center', gap:10},
  kicker: {fontSize:10, letterSpacing:.5, fontWeight:'600'},
  title: {fontSize:17, fontWeight:'800', marginTop:4},
  status: {fontSize:10, fontWeight:'800', maxWidth:110, textAlign:'right'},
  loadCard: {padding:13, borderRadius:11, gap:7, marginVertical:5},
  loadValue: {fontSize:31, color:'#53D9AD', fontWeight:'800'},
  kw: {fontSize:14},
  caption: {fontSize:10, lineHeight:15},
  metricRow: {flexDirection:'row', justifyContent:'space-between', paddingVertical:9, borderBottomWidth:1},
  branchButton: {padding:11, borderWidth:1, borderRadius:9, alignItems:'center', marginTop:5},
  sectionTitle: {fontSize:11, fontWeight:'800', letterSpacing:.5, marginTop:15, marginBottom:2},
  action: {paddingVertical:13, borderRadius:10, alignItems:'center', borderWidth:1},
  restore: {backgroundColor:'#174336', borderColor:'#34876D'},
  shutdown: {backgroundColor:'#233139', borderColor:'#445963'},
  fault: {backgroundColor:'#47282F', borderColor:'#98505B'},
  actionText: {color:'#EAF8EF', fontWeight:'700', fontSize:12},
  footer: {fontSize:11, lineHeight:17, marginTop:8},
});
