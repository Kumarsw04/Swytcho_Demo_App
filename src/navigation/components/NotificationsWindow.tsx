import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {AlertTriangle, Bell, CheckCircle2, Info, X} from 'lucide-react-native';
import {useDayNightTheme} from '../../theme/DayNightTheme';
import {
  DEMO_NOTIFICATIONS,
  activeAlertCount,
} from '../data/navigationDemoNotifications';

type Props = {onClose: () => void};

/** Separate, compact notification content, with no More menu controls. */
export default function NotificationsWindow({onClose}: Props) {
  const {mode, colors} = useDayNightTheme();
  const night = mode === 'night';
  const tileBackground = night ? 'rgba(29,70,68,0.82)' : 'rgba(213,235,217,0.88)';
  const tileBorder = night ? '#38645E' : '#BEDAC5';

  return (
    <View style={styles.root}>
      <View style={styles.headingRow}>
        <View style={styles.titleGroup}>
          <View style={styles.titleLine}>
            <Bell size={19} color={colors.text} />
            <Text style={[styles.title, {color: colors.text}]}>Notifications</Text>
            {activeAlertCount > 0 && (
              <View style={styles.alertCount}>
                <Text style={styles.alertCountText}>{activeAlertCount}</Text>
              </View>
            )}
          </View>
          <Text style={[styles.subtitle, {color: colors.secondaryText}]}>
            Recent network events
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close Notifications window"
          onPress={onClose}
          hitSlop={10}
          style={styles.closeButton}>
          <X size={22} color={colors.text} />
        </Pressable>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} style={styles.list}>
        <Text style={[styles.demoLabel, {color: colors.secondaryText}]}>
          SIMULATION PREVIEW · NOT LIVE DATA
        </Text>
        {DEMO_NOTIFICATIONS.length === 0 ? (
          <View style={styles.empty}>
            <Text style={[styles.emptyText, {color: colors.secondaryText}]}>
              No notifications right now.
            </Text>
          </View>
        ) : (
          DEMO_NOTIFICATIONS.map(item => {
            const fault = item.kind === 'fault';
            const indicatorColor = fault ? '#F27678' : '#57D5A0';
            return (
              <View
                key={item.id}
                style={[
                  styles.notification,
                  {backgroundColor: tileBackground, borderColor: tileBorder},
                ]}>
                {fault ? (
                  <AlertTriangle size={21} color={indicatorColor} />
                ) : item.kind === 'resolved' ? (
                  <CheckCircle2 size={21} color={indicatorColor} />
                ) : (
                  <Info size={21} color={colors.secondaryText} />
                )}
                <View style={styles.notificationText}>
                  <View style={styles.notificationTitleRow}>
                    <Text style={[styles.notificationTitle, {color: colors.text}]}>
                      {item.title}
                    </Text>
                    {item.needsAttention && <View style={styles.itemDot} />}
                  </View>
                  <Text style={[styles.notificationDetail, {color: colors.secondaryText}]}>
                    {item.detail}
                  </Text>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, paddingHorizontal: 16, paddingTop: 15, paddingBottom: 12},
  headingRow: {flexDirection: 'row', alignItems: 'center', marginBottom: 12},
  titleGroup: {flex: 1},
  titleLine: {flexDirection: 'row', alignItems: 'center', gap: 8},
  title: {fontSize: 19, fontWeight: '700'},
  subtitle: {fontSize: 12, marginTop: 5},
  closeButton: {width: 38, height: 38, alignItems: 'center', justifyContent: 'center'},
  alertCount: {minWidth: 20, height: 20, borderRadius: 10, backgroundColor: '#E75F6B', alignItems: 'center', justifyContent: 'center'},
  alertCountText: {fontSize: 11, fontWeight: '700', color: '#FFFFFF'},
  list: {flex: 1},
  demoLabel: {fontSize: 10, letterSpacing: 0.35, fontWeight: '700', marginBottom: 10},
  notification: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderWidth: 1,
    borderRadius: 15,
    marginBottom: 10,
  },
  notificationText: {flex: 1, gap: 4},
  notificationTitleRow: {flexDirection: 'row', alignItems: 'center', gap: 6},
  notificationTitle: {fontSize: 13, fontWeight: '700'},
  notificationDetail: {fontSize: 11, lineHeight: 16},
  itemDot: {width: 7, height: 7, borderRadius: 4, backgroundColor: '#F27678'},
  empty: {paddingVertical: 24, alignItems: 'center'},
  emptyText: {fontSize: 12},
});
