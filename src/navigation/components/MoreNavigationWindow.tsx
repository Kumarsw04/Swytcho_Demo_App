import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {
  Building2,
  Ellipsis,
  Map,
  X,
  Zap,
} from 'lucide-react-native';
import {useDayNightTheme} from '../../theme/DayNightTheme';

export type NavSheetRoute = 'GridMap' | 'Energy' | 'Facilities' | 'More';

type Props = {
  activeRoute: NavSheetRoute | null;
  onClose: () => void;
  onNavigate: (route: NavSheetRoute) => void;
};

const MENU_ITEMS = [
  {route: 'GridMap', title: 'Grid Map', subtitle: 'Explore the network', Icon: Map},
  {route: 'Energy', title: 'Energy', subtitle: 'Monitor power', Icon: Zap},
  {route: 'Facilities', title: 'Facilities', subtitle: 'Building systems', Icon: Building2},
  {route: 'More', title: 'More', subtitle: 'Other features', Icon: Ellipsis},
] as const;

/** Menu content only. The parent overlay owns the native Modal and blur. */
export default function MoreNavigationWindow({
  activeRoute,
  onClose,
  onNavigate,
}: Props) {
  const {mode, colors} = useDayNightTheme();
  const night = mode === 'night';
  const accent = night ? '#79E4B4' : '#347A58';
  const tileBackground = night ? 'rgba(29,70,68,0.82)' : 'rgba(213,235,217,0.88)';
  const tileBorder = night ? '#38645E' : '#BEDAC5';

  return (
    <View style={styles.root}>
      <View style={styles.headingRow}>
        <View style={styles.headingText}>
          <Text style={[styles.title, {color: colors.text}]}>Explore SWYTCHO</Text>
          <Text style={[styles.subtitle, {color: colors.secondaryText}]}>Choose where to go</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close More window"
          onPress={onClose}
          hitSlop={10}
          style={styles.closeButton}>
          <X size={22} color={colors.text} />
        </Pressable>
      </View>

      <View style={styles.tiles}>
        {MENU_ITEMS.map(item => {
          const ItemIcon = item.Icon;
          const selected = activeRoute === item.route;
          return (
            <Pressable
              key={item.route}
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.title}`}
              accessibilityState={{selected}}
              onPress={() => onNavigate(item.route)}
              style={[
                styles.tile,
                {backgroundColor: tileBackground, borderColor: tileBorder},
              ]}>
              {selected && <View style={[styles.activeDot, {backgroundColor: accent}]} />}
              <ItemIcon size={24} strokeWidth={2} color={accent} />
              <Text style={[styles.tileTitle, {color: selected ? accent : colors.text}]}>
                {item.title}
              </Text>
              <Text numberOfLines={1} style={[styles.tileSubtitle, {color: colors.secondaryText}]}>
                {item.subtitle}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.footer, {color: colors.secondaryText}]}>
        Select a section or tap outside to close
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, paddingHorizontal: 16, paddingTop: 15, paddingBottom: 13},
  headingRow: {flexDirection: 'row', alignItems: 'center', marginBottom: 22},
  headingText: {flex: 1},
  title: {fontSize: 19, fontWeight: '700'},
  subtitle: {fontSize: 12, marginTop: 5},
  closeButton: {width: 38, height: 38, alignItems: 'center', justifyContent: 'center'},
  tiles: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12},
  tile: {
    position: 'relative',
    width: '48%',
    minHeight: 108,
    borderRadius: 17,
    borderWidth: 1,
    padding: 12,
    gap: 7,
    justifyContent: 'center',
  },
  activeDot: {position: 'absolute', top: 12, right: 13, width: 7, height: 7, borderRadius: 4},
  tileTitle: {fontSize: 13, fontWeight: '700'},
  tileSubtitle: {fontSize: 10},
  footer: {fontSize: 10, textAlign: 'center', marginTop: 'auto', paddingTop: 13},
});
