import React from 'react';
import {StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {useDayNightTheme} from '../../../theme/DayNightTheme';
import SolarGenerationCard, {type SolarReading} from './SolarGenerationCard';
import EVChargingCard, {type EVChargingStatus, type EVReading} from './EVChargingCard';

type Props = {
  solarReadings?: SolarReading[];
  solarTodayKwh?: number | null;
  solarCapacityKw?: number | null;
  evReadings?: EVReading[];
  evStatus?: EVChargingStatus;
  evChargePercent?: number | null;
  evSessionKwh?: number | null;
  evActivePorts?: number | null;
  evTotalPorts?: number | null;
};

const SCREEN_HORIZONTAL_PADDING = 16; // Matches HomeScreen.content.paddingHorizontal
const CARD_GAP = 10;

/** Two equal, fixed-width columns. Never lets the EV card overflow the screen. */
export default function SolarAndEVSection(props: Props) {
  const {colors} = useDayNightTheme();
  const {width} = useWindowDimensions();

  // A percentage-based flex row can grow beyond its parent because of nested
  // SVG/ring content. We instead size both children from the available width.
  const sectionWidth = Math.max(0, width - SCREEN_HORIZONTAL_PADDING * 2);
  const cardWidth = Math.max(0, (sectionWidth - CARD_GAP) / 2);

  return (
    <View style={[styles.section, {width: sectionWidth}]}>
      <View style={styles.titleRow}>
        <Text style={[styles.heading, {color: colors.text}]}>
          Solar & EV Charging
        </Text>
      </View>
      <View style={styles.row}>
        <View style={{width: cardWidth, minWidth: 0}}>
          <SolarGenerationCard
            compact
            readings={props.solarReadings}
            todayKwh={props.solarTodayKwh}
            capacityKw={props.solarCapacityKw}
          />
        </View>
        <View style={{width: cardWidth, minWidth: 0}}>
          <EVChargingCard
            compact
            readings={props.evReadings}
            status={props.evStatus}
            chargePercent={props.evChargePercent}
            sessionKwh={props.evSessionKwh}
            activePorts={props.evActivePorts}
            totalPorts={props.evTotalPorts}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {marginTop: 21, alignSelf: 'center'},
  titleRow: {marginBottom: 13},
  heading: {fontSize: 18, fontWeight: '700'},
  row: {flexDirection: 'row', gap: CARD_GAP, alignItems: 'stretch'},
});
