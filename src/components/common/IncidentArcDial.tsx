import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Animated,
  AppState,
  Easing,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  Vibration,
  View,
  useWindowDimensions,
} from 'react-native';
import type {ScrollViewInstance} from 'react-native';
import {CircleAlert, CircleCheck, X} from 'lucide-react-native';
import Svg, {Circle, Line} from 'react-native-svg';
import Sound from 'react-native-sound';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useDayNightTheme} from '../../theme/DayNightTheme';
import {
  TIMELINE_DEMO_INCIDENTS,
  type TimelineIncident,
} from '../../data/incidentTimelineDemoData';

/**
 * Compact incident timeline for SWYTCHO (Puri, Odisha / IST).
 * - 30 days including today, plus 10 disabled upcoming days.
 * - ONE unbroken SVG rail spans the entire scrolling month.
 * - All day markers sit directly on the rail, including today's 4 progress dots.
 * - Each six-hour block lights up gradually; blocks containing incidents glow red/green.
 * - At midnight, the four blocks collapse into one red/green/grey dot.
 * - Quiet and future dates stay visible but cannot be opened.
 * - Crossing day markers during a swipe plays a bundled audio tick (+ optional haptic).
 * - Existing incident details, day/night theme, and curved dock remain unchanged.
 */
const HISTORY_DAYS = 30;
const UPCOMING_DAYS = 10;
const DAY_WIDTH = 54;
const TODAY_WIDTH = 80;
const TIMELINE_HEIGHT = 66;
const TRACK_Y = 25;
const SIDE_MARGIN = 5;
const SCROLL_SIDE_PADDING = 12;

// Matched to the confirmed compact curved dock; modify only if the dock moves.
const DOCK_TOP_PADDING = 22;
const DOCK_HEIGHT = 64;
const MIN_DOCK_SURFACE_HEIGHT = 80;
const GAP_ABOVE_DOCK = 2;

const ANDROID_TICK_MS = 12;
const TICK_COOLDOWN_MS = 75;
const ENABLE_SWIPE_HAPTIC = true;
const IST_OFFSET_MS = 330 * 60 * 1000;
const ONE_DAY_MS = 86_400_000;

const RED = '#F46F79';
const GREEN = '#4DD6A4';
const QUIET = '#82999F';
const FUTURE = '#526C73';
const TODAY = '#7CEBD1';
const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type DayState = 'unresolved' | 'resolved' | 'quiet' | 'future';
type TimelineDay = {
  key: string;
  date: Date;
  daysAgo: number;
  state: DayState;
  incidents: TimelineIncident[];
};

function getIstClock() {
  const now = new Date(Date.now() + IST_OFFSET_MS);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const minuteOfDay = now.getUTCHours() * 60 + now.getUTCMinutes();
  return {
    key: `${y}-${m}-${d}`,
    minuteOfDay,
    activeBlock: Math.min(3, Math.floor(minuteOfDay / 360)),
    // Slowly advance the loading bar within the current six-hour block.
    blockProgress: (minuteOfDay % 360) / 360,
  };
}

// Incident times are HH:mm in Puri / IST, as in the existing demo data.
function startMinute(incident: TimelineIncident): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(incident.startedAt);
  if (!match) {
    return null;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) {
    return null;
  }
  return hour * 60 + minute;
}

type IncidentBlockStatus = 'unresolved' | 'resolved' | null;

function incidentBlocks(incidents: TimelineIncident[]): IncidentBlockStatus[] {
  const blocks: IncidentBlockStatus[] = [null, null, null, null];
  for (const incident of incidents) {
    const minute = startMinute(incident);
    if (minute === null) {
      continue;
    }
    const slot = Math.floor(minute / 360);
    // Unresolved takes precedence when multiple incidents occur in one slot.
    if (incident.status === 'unresolved') {
      blocks[slot] = 'unresolved';
    } else if (blocks[slot] !== 'unresolved') {
      blocks[slot] = 'resolved';
    }
  }
  return blocks;
}

function buildDays(todayKey: string, nowMinute: number): TimelineDay[] {
  const [y, m, d] = todayKey.split('-').map(Number);
  const todayMidnight = Date.UTC(y, m - 1, d);
  return Array.from(
    {length: HISTORY_DAYS + UPCOMING_DAYS},
    (_, index) => {
      const relativeDay = index - (HISTORY_DAYS - 1);
      const date = new Date(todayMidnight + relativeDay * ONE_DAY_MS);
      const daysAgo = -relativeDay;
      // Future days must NEVER be populated with demo events.
      const recorded = relativeDay <= 0
        ? TIMELINE_DEMO_INCIDENTS[daysAgo] ?? []
        : [];
      // Demo incidents scheduled later today must not appear prematurely.
      const incidents = relativeDay === 0
        ? recorded.filter(incident => {
            const minute = startMinute(incident);
            return minute !== null && minute <= nowMinute;
          })
        : recorded;
      const state: DayState = relativeDay > 0
        ? 'future'
        : incidents.some(i => i.status === 'unresolved')
          ? 'unresolved'
          : incidents.length > 0
            ? 'resolved'
            : 'quiet';
      const key = [
        date.getUTCFullYear(),
        String(date.getUTCMonth() + 1).padStart(2, '0'),
        String(date.getUTCDate()).padStart(2, '0'),
      ].join('-');
      return {key, date, daysAgo, state, incidents};
    },
  );
}

function readableDate(date: Date) {
  return `${WEEKDAYS[date.getUTCDay()]}, ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function stateLabel(item: TimelineDay) {
  switch (item.state) {
    case 'unresolved':
      return 'Unresolved incident';
    case 'resolved':
      return 'All recorded incidents resolved';
    case 'future':
      return 'Upcoming day';
    default:
      return 'No incident recorded in demo data';
  }
}

function stateColor(state: DayState) {
  switch (state) {
    case 'unresolved':
      return RED;
    case 'resolved':
      return GREEN;
    case 'future':
      return FUTURE;
    default:
      return QUIET;
  }
}

export default function IncidentArcDial() {
  const {colors, mode} = useDayNightTheme();
  const insets = useSafeAreaInsets();
  const {height: screenHeight} = useWindowDimensions();
  const [clock, setClock] = useState(getIstClock);
  const [selectedDay, setSelectedDay] = useState<TimelineDay | null>(null);

  const days = useMemo(
    () => buildDays(clock.key, clock.minuteOfDay),
    [clock.key, clock.minuteOfDay],
  );
  const todayIndex = HISTORY_DAYS - 1;
  // The Today cell is slightly wider to fit four dots ON the rail.
  // One SVG is used for the full month, so no gaps can form between cells.
  const railLayout = useMemo(() => {
    let left = SCROLL_SIDE_PADDING;
    const positions = days.map(day => {
      const width = day.daysAgo === 0 ? TODAY_WIDTH : DAY_WIDTH;
      const item = {day, left, width, center: left + width / 2};
      left += width;
      return item;
    });
    return {positions, totalWidth: left + SCROLL_SIDE_PADDING};
  }, [days]);
  const todayPosition = railLayout.positions[todayIndex];
  const todayStepXs = [-24, -8, 8, 24].map(
    offset => todayPosition.center + offset,
  );
  const todayBlocks = useMemo(
    () => incidentBlocks(todayPosition.day.incidents),
    [todayPosition.day.incidents],
  );
  const activeBlock = clock.activeBlock;
  const activeStepX = todayStepXs[activeBlock];
  const activeStepColor = todayBlocks[activeBlock] === 'unresolved'
    ? RED
    : todayBlocks[activeBlock] === 'resolved'
      ? GREEN
      : TODAY;
  // A slowly advancing fill, not an instant jump between six-hour dots.
  const loadingEndX = activeBlock === 3
    ? todayStepXs[3]
    : activeStepX +
      (todayStepXs[activeBlock + 1] - activeStepX) * clock.blockProgress;
  const night = mode === 'night';
  const muted = colors.secondaryText;
  const panelColor = night ? 'rgba(12, 30, 36, 0.97)' : 'rgba(248, 251, 242, 0.98)';
  const dockSurfaceHeight = Math.max(DOCK_HEIGHT + insets.bottom, MIN_DOCK_SURFACE_HEIGHT);
  const timelineBottom = DOCK_TOP_PADDING + dockSurfaceHeight + GAP_ABOVE_DOCK;
  const detailBottom = timelineBottom + TIMELINE_HEIGHT + 6;

  const scrollRef = useRef<ScrollViewInstance>(null);
  const viewportWidth = useRef(0);
  const contentReady = useRef(false);
  const lastCenteredDate = useRef('');
  const dragging = useRef(false);
  const lastHapticIndex = useRef(todayIndex);
  const tickSound = useRef<Sound | null>(null);
  const tickReady = useRef(false);
  const lastTickAt = useRef(0);
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const updateClock = () => {
      const next = getIstClock();
      setClock(prev =>
        prev.key === next.key && prev.minuteOfDay === next.minuteOfDay
          ? prev
          : next,
      );
    };
    const interval = setInterval(updateClock, 60_000);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        updateClock();
      }
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, []);

  // Preload ONCE. Sound is audio, unlike the Vibration API.
  // Android: file must exist at android/app/src/main/res/raw/timeline_tick.wav.
  useEffect(() => {
    if (Platform.OS !== 'android') {
      return;
    }
    let disposed = false;
    const clip = new Sound('timeline_tick.wav', Sound.MAIN_BUNDLE, error => {
      if (disposed) {
        return;
      }
      if (error) {
        console.warn('Timeline tick audio failed to load:', error);
      } else {
        clip.setVolume(0.3);
        tickReady.current = true;
      }
    });
    tickSound.current = clip;
    return () => {
      disposed = true;
      tickReady.current = false;
      tickSound.current = null;
      clip.release();
    };
  }, []);

  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 1200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [pulse]);

  // Center Today, with previous dates visible on its left and upcoming
  // (non-interactive) dates visible on its right. No huge blank side padding.
  const centerToday = () => {
    if (!contentReady.current || viewportWidth.current <= 0) {
      return;
    }
    if (lastCenteredDate.current === clock.key) {
      return;
    }
    lastCenteredDate.current = clock.key;
    lastHapticIndex.current = todayIndex;
    const x = todayPosition.center - viewportWidth.current / 2;
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({x: Math.max(0, x), animated: false});
    });
  };

  useEffect(() => {
    // Re-center if the Puri calendar date changes while the app is running.
    lastCenteredDate.current = '';
    centerToday();
    // We intentionally only re-center when the calendar DAY changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock.key]);

  const emitTick = () => {
    const now = Date.now();
    if (now - lastTickAt.current < TICK_COOLDOWN_MS) {
      return;
    }
    lastTickAt.current = now;

    // Rewind then play so each newly crossed date produces a distinct click.
    const clip = tickSound.current;
    if (Platform.OS === 'android' && tickReady.current && clip) {
      clip.stop(() => clip.play());
    }
    if (ENABLE_SWIPE_HAPTIC && Platform.OS === 'android') {
      Vibration.vibrate(ANDROID_TICK_MS);
    }
  };

  const trackScroll = (offsetX: number) => {
    if (!dragging.current || viewportWidth.current <= 0) {
      return;
    }
    const viewportCenter = offsetX + viewportWidth.current / 2;
    let centeredIndex = 0;
    let smallestDistance = Number.POSITIVE_INFINITY;
    railLayout.positions.forEach((position, index) => {
      const distance = Math.abs(position.center - viewportCenter);
      if (distance < smallestDistance) {
        smallestDistance = distance;
        centeredIndex = index;
      }
    });
    if (centeredIndex !== lastHapticIndex.current) {
      lastHapticIndex.current = centeredIndex;
      emitTick();
    }
  };

  const glowOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.12, 0.35],
  });
  const glowScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 1.35],
  });
  const loaderOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.28, 0.72],
  });
  const loaderTravel = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0, Math.max(0, loadingEndX - todayStepXs[0])],
  });

  return (
    <>
      <View
        pointerEvents="box-none"
        style={[styles.overlay, {bottom: timelineBottom}]}>
        <View
          style={[
            styles.timeline,
            {backgroundColor: panelColor, borderColor: colors.border},
          ]}>
          <ScrollView
            ref={scrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            decelerationRate="fast"
            onLayout={event => {
              const width = event.nativeEvent.layout.width;
              if (Math.abs(viewportWidth.current - width) > 1) {
                viewportWidth.current = width;
                lastCenteredDate.current = '';
              }
              centerToday();
            }}
            onContentSizeChange={() => {
              contentReady.current = true;
              centerToday();
            }}
            onScrollBeginDrag={() => {
              dragging.current = true;
            }}
            onScroll={event => {
              trackScroll(event.nativeEvent.contentOffset.x);
            }}
            onScrollEndDrag={() => {
              dragging.current = false;
            }}
            onMomentumScrollBegin={() => {
              dragging.current = true;
            }}
            onMomentumScrollEnd={() => {
              dragging.current = false;
            }}>
            <View style={{width: railLayout.totalWidth, height: TIMELINE_HEIGHT}}>
              {/* This is ONE solid horizontal track, not 40 small segments. */}
              <Svg
                pointerEvents="none"
                width={railLayout.totalWidth}
                height={TIMELINE_HEIGHT}
                style={StyleSheet.absoluteFill}>
                <Line
                  x1={0}
                  y1={TRACK_Y}
                  x2={railLayout.totalWidth}
                  y2={TRACK_Y}
                  stroke={night ? '#4A7473' : '#91ACA5'}
                  strokeWidth={4}
                  strokeLinecap="round"
                />
                {/* A slow, real-clock loading fill across today's four dots. */}
                <Line
                  x1={todayStepXs[0]}
                  y1={TRACK_Y}
                  x2={loadingEndX}
                  y2={TRACK_Y}
                  stroke={TODAY}
                  strokeWidth={4.5}
                  strokeLinecap="round"
                />
                {railLayout.positions.map(({day, center}) => {
                  if (day.daysAgo === 0) {
                    return null; // Today is represented ONLY by four inline dots.
                  }
                  const upcoming = day.state === 'future';
                  const large = day.state === 'unresolved' || day.state === 'resolved';
                  return (
                    <Circle
                      key={day.key}
                      cx={center}
                      cy={TRACK_Y}
                      r={large ? 10 : upcoming ? 6.5 : 4.5}
                      fill={upcoming ? (night ? '#10252D' : '#F6F9F0') : stateColor(day.state)}
                      stroke={upcoming ? FUTURE : 'none'}
                      strokeWidth={upcoming ? 2.2 : 0}
                    />
                  );
                })}
                {todayStepXs.map((x, index) => {
                  const reached = index <= activeBlock;
                  const blockStatus = todayBlocks[index];
                  const incidentColor = blockStatus === 'unresolved'
                    ? RED
                    : blockStatus === 'resolved'
                      ? GREEN
                      : null;
                  const dotColor = incidentColor ?? TODAY;
                  return (
                    <React.Fragment key={`today-block-${index}`}>
                      {/* A recorded issue makes its own six-hour dot glow. */}
                      {incidentColor && (
                        <Circle
                          cx={x}
                          cy={TRACK_Y}
                          r={12}
                          fill={incidentColor}
                          opacity={0.22}
                        />
                      )}
                      <Circle
                        cx={x}
                        cy={TRACK_Y}
                        r={incidentColor ? 7.4 : reached ? 6 : 5.5}
                        fill={reached ? dotColor : (night ? '#10252D' : '#F6F9F0')}
                        stroke={reached ? dotColor : FUTURE}
                        strokeWidth={reached ? 0 : 2}
                      />
                    </React.Fragment>
                  );
                })}
              </Svg>
              {/* Incident blocks glow at the six-hour slot where an issue began. */}
              {todayStepXs.map((x, index) => {
                const blockStatus = todayBlocks[index];
                if (!blockStatus) {
                  return null;
                }
                return (
                  <Animated.View
                    key={`incident-glow-${index}`}
                    pointerEvents="none"
                    style={[
                      styles.liveGlow,
                      {
                        left: x - 11,
                        top: TRACK_Y - 11,
                        backgroundColor: blockStatus === 'unresolved' ? RED : GREEN,
                        opacity: glowOpacity,
                        transform: [{scale: glowScale}],
                      },
                    ]}
                  />
                );
              })}
              {/* Live pulse stays on the current block. */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.liveGlow,
                  {
                    left: activeStepX - 11,
                    top: TRACK_Y - 11,
                    backgroundColor: activeStepColor,
                    opacity: glowOpacity,
                    transform: [{scale: glowScale}],
                  },
                ]}
              />
              {/* A very small shimmer travels along the filled loading line. */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.loadingHead,
                  {
                    left: todayStepXs[0] - 3,
                    top: TRACK_Y - 3,
                    backgroundColor: TODAY,
                    opacity: loaderOpacity,
                    transform: [{translateX: loaderTravel}],
                  },
                ]}
              />
              {/* Empty/future days remain visible but have no tap action. */}
              {railLayout.positions.map(({day, left, width}) => {
                const future = day.state === 'future';
                const canOpen = day.incidents.length > 0 && !future;
                return (
                  <Pressable
                    key={day.key}
                    style={[styles.dayHitArea, {left, width}]}
                    disabled={!canOpen}
                    accessibilityRole="button"
                    accessibilityState={{disabled: !canOpen}}
                    accessibilityLabel={`${readableDate(day.date)}. ${stateLabel(day)}`}
                    onPress={() => {
                      if (canOpen) {
                        setSelectedDay(day);
                      }
                    }}>
                    <Text
                      style={[
                        styles.dayNumber,
                        {color: future ? FUTURE : day.daysAgo === 0 ? colors.text : muted},
                        day.daysAgo === 0 && styles.todayNumber,
                      ]}>
                      {String(day.date.getUTCDate()).padStart(2, '0')}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>
      </View>

      {/* Only days containing recorded incidents open this detail modal. */}
      <Modal
        transparent
        visible={selectedDay !== null}
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setSelectedDay(null)}>
        <View style={styles.modalRoot}>
          <Pressable
            onPress={() => setSelectedDay(null)}
            accessibilityRole="button"
            accessibilityLabel="Close day details"
            style={[StyleSheet.absoluteFill, styles.modalShade]}
          />
          {selectedDay && (
            <View
              style={[
                styles.detailCard,
                {
                  bottom: detailBottom,
                  backgroundColor: night ? '#132B33' : '#F8FCF4',
                  borderColor: colors.border,
                  maxHeight: Math.max(170, screenHeight - detailBottom - insets.top - 18),
                },
              ]}>
              <View style={styles.detailHeader}>
                <View style={styles.detailCopy}>
                  <Text style={[styles.detailKicker, {color: muted}]}>
                    SIMULATED DAY HISTORY
                  </Text>
                  <Text style={[styles.detailTitle, {color: colors.text}]}>
                    {readableDate(selectedDay.date)}
                  </Text>
                  <Text
                    style={[
                      styles.detailStatus,
                      {color: stateColor(selectedDay.state)},
                    ]}>
                    {stateLabel(selectedDay)}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close details"
                  hitSlop={8}
                  onPress={() => setSelectedDay(null)}
                  style={styles.closeButton}>
                  <X size={20} color={colors.text} />
                </Pressable>
              </View>
              <ScrollView showsVerticalScrollIndicator={false}>
                {selectedDay.incidents.length === 0 ? (
                  <Text style={[styles.noIncidentText, {color: muted}]}>
                    No simulated incidents were recorded for this date.
                    {'\n'}This does not confirm that the actual network was incident-free.
                  </Text>
                ) : (
                  selectedDay.incidents.map(record => {
                    const resolved = record.status === 'resolved';
                    const accent = resolved ? GREEN : RED;
                    return (
                      <View
                        key={record.id}
                        style={[styles.incidentItem, {borderColor: colors.border}]}>
                        <View style={styles.incidentTitleRow}>
                          {resolved
                            ? <CircleCheck size={17} color={accent} />
                            : <CircleAlert size={17} color={accent} />}
                          <Text style={[styles.incidentTitle, {color: colors.text}]}>
                            {record.title}
                          </Text>
                          <Text style={[styles.incidentFlag, {color: accent}]}>
                            {resolved ? 'RESOLVED' : 'OPEN'}
                          </Text>
                        </View>
                        <Text style={[styles.incidentAsset, {color: colors.text}]}>
                          {record.asset}
                        </Text>
                        <Text style={[styles.incidentDescription, {color: muted}]}>
                          {record.description}
                        </Text>
                        <Text style={[styles.incidentTimes, {color: muted}]}>
                          Started {record.startedAt} IST
                          {record.resolvedAt
                            ? ` · Resolved ${record.resolvedAt} IST`
                            : ' · Not yet resolved'}
                        </Text>
                      </View>
                    );
                  })
                )}
              </ScrollView>
            </View>
          )}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: SIDE_MARGIN,
    zIndex: 12,
    elevation: 12,
  },
  timeline: {
    height: TIMELINE_HEIGHT,
    borderRadius: 17,
    borderWidth: 1,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  dayHitArea: {
    position: 'absolute',
    top: 0,
    height: TIMELINE_HEIGHT,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 9,
  },
  dayNumber: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
    textAlign: 'center',
  },
  todayNumber: {fontWeight: '800'},
  liveGlow: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
  },
  loadingHead: {
    position: 'absolute',
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  modalRoot: {flex: 1, justifyContent: 'flex-end'},
  modalShade: {backgroundColor: 'rgba(0, 8, 12, 0.56)'},
  detailCard: {
    position: 'absolute',
    left: 12,
    right: 12,
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    overflow: 'hidden',
    elevation: 20,
  },
  detailHeader: {flexDirection: 'row', marginBottom: 10},
  detailCopy: {flex: 1},
  detailKicker: {fontSize: 9, fontWeight: '700', letterSpacing: 0.4},
  detailTitle: {fontSize: 16, fontWeight: '700', marginTop: 4},
  detailStatus: {fontSize: 12, fontWeight: '700', marginTop: 4},
  closeButton: {padding: 5, marginLeft: 12},
  noIncidentText: {fontSize: 12, lineHeight: 19, paddingVertical: 12},
  incidentItem: {paddingVertical: 10, borderTopWidth: 1},
  incidentTitleRow: {flexDirection: 'row', alignItems: 'center', gap: 6},
  incidentTitle: {flex: 1, fontSize: 12, fontWeight: '700'},
  incidentFlag: {fontSize: 9, fontWeight: '700'},
  incidentAsset: {fontSize: 12, fontWeight: '600', marginTop: 5},
  incidentDescription: {fontSize: 11, lineHeight: 16, marginTop: 4},
  incidentTimes: {fontSize: 10, marginTop: 7},
});
