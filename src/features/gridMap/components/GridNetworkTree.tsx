import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import type {ScrollViewInstance} from 'react-native';
import Svg, {Circle, G, Path} from 'react-native-svg';
import GridAssetNode, {
  ASSET_NODE_WIDTH,
  ASSET_NODE_HEIGHT,
  ASSET_SYMBOL_OFFSET_X,
  ASSET_SYMBOL_EDGE_Y,
} from './GridAssetNode';

import {useDayNightTheme} from '../../../theme/DayNightTheme';
import GridNodeInspector from './GridNodeInspector';
import GridMiniMap from './GridMiniMap';
import {
  ASSET_BY_ID,
  GRID_ASSETS,
  GRID_HEIGHT,
  GRID_WIDTH,
  childrenOf,
  descendantsOf,
  downstreamLoadKw,
  effectiveStatus,
  visibleAssets,
} from '../data/gridDemoNetwork';
import type {
  GridAsset,
  ManualState,
  ManualStates,
  OperationalStatus,
} from '../data/gridDemoNetwork';

// 1. Sizes of the diagram's existing asset cards.
const NODE_W = ASSET_NODE_WIDTH;
const NODE_H = ASSET_NODE_HEIGHT;
const BOUNDS_PADDING = 26;

// 2. Responsive outer canvas. Root = compact, level 5 = maximum height.
const MIN_VIEW_HEIGHT = 135;
const HEIGHT_PER_LEVEL = 92;
const MAX_VIEW_HEIGHT = 500;
const MIN_VIEW_WIDTH = 148;
const REFERENCE_ZOOM = 0.85;

const MIN_ZOOM = 0.45;
const MAX_ZOOM = 2.15;
const ZOOM_STEP = 0.2;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const depthOf = (asset: GridAsset): number => {
  let depth = 0;
  let parentId = asset.parentId;
  while (parentId) {
    depth += 1;
    parentId = ASSET_BY_ID[parentId]?.parentId;
  }
  return depth;
};

// Trim unused space around all currently visible nodes.
// Original asset coordinates remain unchanged: simulation and minimap can still use them.
const boundsFor = (nodes: GridAsset[]) => {
  const left = Math.max(
    0,
    Math.min(...nodes.map(n => n.x - NODE_W / 2)) - BOUNDS_PADDING,
  );
  const top = Math.max(
    0,
    Math.min(...nodes.map(n => n.y - NODE_H / 2)) - BOUNDS_PADDING,
  );
  const right = Math.min(
    GRID_WIDTH,
    Math.max(...nodes.map(n => n.x + NODE_W / 2)) + BOUNDS_PADDING,
  );
  const bottom = Math.min(
    GRID_HEIGHT,
    Math.max(...nodes.map(n => n.y + NODE_H / 2)) + BOUNDS_PADDING,
  );
  return {
    minX: left,
    minY: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
};

const curve = (source: GridAsset, target: GridAsset) => {
  // Connect directly to each asset's symbol rather than an invisible card edge.
  const startX = source.x + ASSET_SYMBOL_OFFSET_X;
  const endX = target.x + ASSET_SYMBOL_OFFSET_X;
  const startY = source.y + ASSET_SYMBOL_EDGE_Y;
  const endY = target.y - ASSET_SYMBOL_EDGE_Y;
  const middleY = (startY + endY) / 2;
  return {
    path: `M ${startX} ${startY} C ${startX} ${middleY}, ${endX} ${middleY}, ${endX} ${endY}`,
    p0: {x: startX, y: startY},
    p1: {x: startX, y: middleY},
    p2: {x: endX, y: middleY},
    p3: {x: endX, y: endY},
  };
};

const bezierPoint = (c: ReturnType<typeof curve>, t: number) => {
  const q = 1 - t;
  return {
    x: q * q * q * c.p0.x + 3 * q * q * t * c.p1.x +
      3 * q * t * t * c.p2.x + t * t * t * c.p3.x,
    y: q * q * q * c.p0.y + 3 * q * q * t * c.p1.y +
      3 * q * t * t * c.p2.y + t * t * t * c.p3.y,
  };
};

export default function GridNetworkTree() {
  const {mode, colors} = useDayNightTheme();
  const night = mode === 'night';
  const {width: screenWidth} = useWindowDimensions();

  // Start with only the supply node: the canvas is initially small.
  const [selectedId, setSelectedId] = useState('supply');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [overrides, setOverrides] = useState<ManualStates>({});
  const [zoom, setZoom] = useState(REFERENCE_ZOOM);
  const [scrollPosition, setScrollPosition] = useState({x: 0, y: 0});
  const [flowPhase, setFlowPhase] = useState(0);

  const horizontalRef = useRef<ScrollViewInstance>(null);
  const verticalRef = useRef<ScrollViewInstance>(null);
  const scrollRef = useRef({x: 0, y: 0});
  const pendingFocusRef = useRef<string | null>(null);

  // These drive the grow/shrink animation of the OUTER canvas itself.
  const canvasHeightAnim = useRef(new Animated.Value(MIN_VIEW_HEIGHT)).current;
  const canvasWidthAnim = useRef(new Animated.Value(MIN_VIEW_WIDTH)).current;

  const palette = {
    background: night ? '#09161B' : '#F2E9DC',
    node: night ? '#14282F' : '#FFFAF1',
    selected: night ? '#20413C' : '#E8F2DE',
    border: night ? '#36555C' : '#C7D7C3',
    text: night ? '#EDF8F3' : '#263D20',
    muted: night ? '#9CBDB8' : '#627461',
    energized: '#35C994',
    fault: '#EA606E',
    off: '#8999A8',
  };

  // 3. Derive bounds from what's actually expanded, not the full dataset.
  const visible = useMemo(() => visibleAssets(expanded), [expanded]);
  const ids = useMemo(() => new Set(visible.map(node => node.id)), [visible]);
  const visibleDepth = useMemo(
    () => Math.max(0, ...visible.map(depthOf)),
    [visible],
  );
  const bounds = useMemo(() => boundsFor(visible), [visible]);

  // Outer frame grows for levels 1–5, then stops. Inner SVG can keep growing.
  const canvasHeight = Math.min(
    MAX_VIEW_HEIGHT,
    MIN_VIEW_HEIGHT + HEIGHT_PER_LEVEL * visibleDepth,
  );
  const usableWidth = Math.max(MIN_VIEW_WIDTH, screenWidth - 28);
  const canvasWidth = Math.min(
    usableWidth,
    Math.max(MIN_VIEW_WIDTH, bounds.width * REFERENCE_ZOOM),
  );
  const contentWidth = bounds.width * zoom;
  const contentHeight = bounds.height * zoom;

  useEffect(() => {
    const animation = Animated.parallel([
      Animated.timing(canvasWidthAnim, {
        toValue: canvasWidth,
        duration: 290,
        useNativeDriver: false,
      }),
      Animated.timing(canvasHeightAnim, {
        toValue: canvasHeight,
        duration: 290,
        useNativeDriver: false,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [canvasWidth, canvasHeight, canvasWidthAnim, canvasHeightAnim]);

  const statuses = useMemo(() => {
    const output: Record<string, OperationalStatus> = {};
    for (const node of GRID_ASSETS) {
      output[node.id] = effectiveStatus(node.id, overrides);
    }
    return output;
  }, [overrides]);

  const currentLoads = useMemo(() => {
    const output: Record<string, number> = {};
    for (const node of GRID_ASSETS) {
      output[node.id] = downstreamLoadKw(node.id, overrides);
    }
    return output;
  }, [overrides]);

  const edges = useMemo(
    () => visible
      .filter(node => node.parentId && ids.has(node.parentId))
      .map(node => ({child: node, parent: ASSET_BY_ID[node.parentId!]})),
    [visible, ids],
  );

  // Viewport culling: leave the full network in the data model and minimap,
  // but draw only SVG assets/segments near the visible scroll region.
  // The padding prevents icons from popping out as users pan.
  const viewportMargin = 130;
  const drawableNodes = useMemo(() => visible.filter(node => {
    const x = (node.x - bounds.minX) * zoom;
    const y = (node.y - bounds.minY) * zoom;
    return x >= scrollPosition.x - viewportMargin &&
      x <= scrollPosition.x + canvasWidth + viewportMargin &&
      y >= scrollPosition.y - viewportMargin &&
      y <= scrollPosition.y + canvasHeight + viewportMargin;
  }), [visible, bounds, zoom, scrollPosition, canvasWidth, canvasHeight]);

  const drawableEdges = useMemo(() => edges.filter(({parent, child}) => {
    const left = (Math.min(parent.x, child.x) - bounds.minX) * zoom;
    const right = (Math.max(parent.x, child.x) - bounds.minX) * zoom;
    const top = (Math.min(parent.y, child.y) - bounds.minY) * zoom;
    const bottom = (Math.max(parent.y, child.y) - bounds.minY) * zoom;
    return right >= scrollPosition.x - viewportMargin &&
      left <= scrollPosition.x + canvasWidth + viewportMargin &&
      bottom >= scrollPosition.y - viewportMargin &&
      top <= scrollPosition.y + canvasHeight + viewportMargin;
  }), [edges, bounds, zoom, scrollPosition, canvasWidth, canvasHeight]);

  // Existing animated supply-flow simulation is preserved.
  useEffect(() => {
    const timer = setInterval(() => setFlowPhase(p => (p + 0.026) % 1), 60);
    return () => clearInterval(timer);
  }, []);

  const selected = ASSET_BY_ID[selectedId] ?? GRID_ASSETS[0];
  const selectedChildren = childrenOf(selected.id);
  const descendants = descendantsOf(selected.id);

  const scrollToAsset = (id: string, animated = true) => {
    const asset = ASSET_BY_ID[id];
    if (!asset) return;
    const x = clamp(
      (asset.x - bounds.minX) * zoom - canvasWidth / 2,
      0,
      Math.max(0, contentWidth - canvasWidth),
    );
    const y = clamp(
      (asset.y - bounds.minY) * zoom - canvasHeight / 2,
      0,
      Math.max(0, contentHeight - canvasHeight),
    );
    horizontalRef.current?.scrollTo({x, animated});
    verticalRef.current?.scrollTo({y, animated});
  };

  const toggleBranch = (id: string) => {
    const children = childrenOf(id);
    if (children.length === 0) return;
    const willExpand = !expanded.has(id);
    pendingFocusRef.current = willExpand ? children[0].id : id;
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // After relayout, move toward the newly revealed branch (inside the capped view).
  useEffect(() => {
    const focusId = pendingFocusRef.current;
    if (!focusId) return;
    const timer = setTimeout(() => {
      scrollToAsset(focusId);
      pendingFocusRef.current = null;
    }, 310);
    return () => clearTimeout(timer);
  // Only expansion/collapse should trigger this, not every flow animation frame.
  }, [visible]);

  const selectOrToggle = (id: string) => {
    if (selectedId === id) toggleBranch(id);
    else setSelectedId(id);
  };

  const changeState = (state: ManualState) => {
    setOverrides(previous => {
      const next = {...previous};
      if (state === 'normal') delete next[selected.id];
      else next[selected.id] = state;
      return next;
    });
  };

  const centerMap = () => scrollToAsset('supply');

  const adjustZoom = (direction: 1 | -1) => {
    const next = clamp(
      Math.round((zoom + direction * ZOOM_STEP) * 100) / 100,
      MIN_ZOOM,
      MAX_ZOOM,
    );
    if (next === zoom) return;

    // Preserve the same world point at the center of the visible canvas.
    const worldCenterX = (scrollRef.current.x + canvasWidth / 2) / zoom;
    const worldCenterY = (scrollRef.current.y + canvasHeight / 2) / zoom;
    setZoom(next);
    requestAnimationFrame(() => {
      horizontalRef.current?.scrollTo({
        x: clamp(
          worldCenterX * next - canvasWidth / 2,
          0,
          Math.max(0, bounds.width * next - canvasWidth),
        ),
        animated: false,
      });
      verticalRef.current?.scrollTo({
        y: clamp(
          worldCenterY * next - canvasHeight / 2,
          0,
          Math.max(0, bounds.height * next - canvasHeight),
        ),
        animated: false,
      });
    });
  };

  const legend = [
    ['Energized', palette.energized],
    ['Fault point', palette.fault],
    ['OFF / no power', palette.off],
  ];
  const showMinimap = canvasWidth >= 290 && canvasHeight >= 310;
  const showLegend = canvasWidth >= 270 && canvasHeight >= 310;

  return (
    <View style={styles.wrapper}>
      <View style={styles.toolbar}>
        <View style={{flex: 1}}>
          <Text style={[styles.heading, {color: colors.text}]}>Distribution Network</Text>
          <Text style={[styles.subheading, {color: colors.secondaryText}]}>
            Level {visibleDepth + 1} · {visibleDepth >= 4 ? 'Pan inside to explore deeper' : 'Canvas grows as you expand'}
          </Text>
        </View>
        <View style={styles.zoomControls}>
          <Pressable onPress={() => adjustZoom(-1)} disabled={zoom <= MIN_ZOOM}
            style={styles.zoomButton} accessibilityRole="button" accessibilityLabel="Zoom out">
            <Text style={styles.zoomText}>−</Text>
          </Pressable>
          <Text style={[styles.zoomPercent, {color: colors.text}]}>{Math.round(zoom * 100)}%</Text>
          <Pressable onPress={() => adjustZoom(1)} disabled={zoom >= MAX_ZOOM}
            style={styles.zoomButton} accessibilityRole="button" accessibilityLabel="Zoom in">
            <Text style={styles.zoomText}>+</Text>
          </Pressable>
        </View>
      </View>

      <Animated.View
        style={[
          styles.canvas,
          {
            width: canvasWidthAnim,
            height: canvasHeightAnim,
            backgroundColor: palette.background,
            borderColor: palette.border,
          },
        ]}>
        <ScrollView
          ref={horizontalRef}
          horizontal
          nestedScrollEnabled
          bounces={false}
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={event => {
            const x = event.nativeEvent.contentOffset.x;
            scrollRef.current.x = x;
            setScrollPosition(p => p.x === x ? p : {...p, x});
          }}>
          <ScrollView
            ref={verticalRef}
            nestedScrollEnabled
            bounces={false}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            style={{width: contentWidth, height: canvasHeight}}
            onScroll={event => {
              const y = event.nativeEvent.contentOffset.y;
              scrollRef.current.y = y;
              setScrollPosition(p => p.y === y ? p : {...p, y});
            }}>
            <Svg
              width={contentWidth}
              height={contentHeight}
              viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}>
              {drawableEdges.map(({parent, child}, index) => {
                const c = curve(parent, child);
                const status = statuses[child.id];
                const energized = status === 'energized';
                const load = currentLoads[child.id];
                const intensity = clamp(load / 12, 0, 1);
                const color = status === 'fault' ? palette.fault
                  : energized ? palette.energized : palette.off;
                const point = bezierPoint(c, (flowPhase + index * 0.17) % 1);
                return (
                  <G key={child.id}>
                    {energized && (
                      <Path d={c.path} stroke={color} fill="none"
                        strokeWidth={5 + 5 * intensity} opacity={0.07 + 0.2 * intensity}/>
                    )}
                    <Path d={c.path} stroke={color} fill="none"
                      strokeWidth={2 + 1.7 * intensity} strokeLinecap="round"
                      opacity={energized ? 0.54 + 0.43 * intensity : 0.82}/>
                    {energized && load > 0.01 && (
                      <>
                        <Circle cx={point.x} cy={point.y} r={2.6 + 3 * intensity}
                          fill="#9AFFD3" opacity={0.6 + 0.38 * intensity}/>
                        {load > 5 && (() => {
                          const p = bezierPoint(c, (flowPhase + index * 0.17 + 0.48) % 1);
                          return <Circle cx={p.x} cy={p.y} r={2.2 + 2 * intensity}
                            fill="#C4FFE7" opacity={0.7}/>;
                        })()}
                      </>
                    )}
                  </G>
                );
              })}

              {drawableNodes.map(node => (
                <GridAssetNode
                  key={node.id}
                  asset={node}
                  status={statuses[node.id]}
                  loadKw={currentLoads[node.id]}
                  selected={selectedId === node.id}
                  expanded={expanded.has(node.id)}
                  hasChildren={childrenOf(node.id).length > 0}
                  palette={palette}
                  night={night}
                  zoom={zoom}
                  onPress={() => selectOrToggle(node.id)}
                />
              ))}
            </Svg>
          </ScrollView>
        </ScrollView>

        {/* In compact mode, controls stay out of the way of the lone node. */}
        {showMinimap && (
          <View pointerEvents="none" style={styles.miniMap}>
            <GridMiniMap
              nodes={visible}
              statuses={statuses}
              selectedId={selectedId}
              scrollX={scrollPosition.x + bounds.minX * zoom}
              scrollY={scrollPosition.y + bounds.minY * zoom}
              viewWidth={canvasWidth}
              viewHeight={canvasHeight}
              zoom={zoom}/>
          </View>
        )}
        {showLegend && (
          <View pointerEvents="none" style={styles.legend}>
            {legend.map(([label, color]) => (
              <View key={label} style={styles.legendItem}>
                <View style={{width: 7, height: 7, borderRadius: 7, backgroundColor: color}}/>
                <Text style={styles.legendText}>{label}</Text>
              </View>
            ))}
          </View>
        )}
      </Animated.View>

      <View style={styles.recenterRow}>
        <Text style={{color: colors.secondaryText, fontSize: 11, flexShrink: 1}}>
          Expand a branch · Pan deeper · Use + / − to zoom
        </Text>
        <Pressable onPress={centerMap} accessibilityRole="button"
          style={[styles.centerButton, {borderColor: colors.border}]}>
          <Text style={{color: colors.primary, fontWeight: '700', fontSize: 11}}>Center</Text>
        </Pressable>
      </View>

      <GridNodeInspector
        asset={selected}
        status={statuses[selected.id]}
        loadKw={currentLoads[selected.id]}
        childrenCount={selectedChildren.length}
        faultsDownstream={descendants.filter(a => overrides[a.id] === 'fault').length}
        shutdownsDownstream={descendants.filter(a => overrides[a.id] === 'off').length}
        isExpanded={expanded.has(selected.id)}
        onToggleBranch={() => toggleBranch(selected.id)}
        onChangeState={changeState}/>

      <Text style={[styles.disclaimer, {color: colors.secondaryText}]}>
        DEMONSTRATION ONLY · Brightness reflects simulated downstream demand, not measured current.
        No real utility switching is performed.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {width: '100%', gap: 10},
  toolbar: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8},
  heading: {fontSize: 17, fontWeight: '800'},
  subheading: {fontSize: 10, marginTop: 4, lineHeight: 15},
  zoomControls: {flexDirection: 'row', alignItems: 'center', gap: 5},
  zoomButton: {backgroundColor: '#2F503C', width: 30, height: 30, borderRadius: 8,
    alignItems: 'center', justifyContent: 'center'},
  zoomText: {color: '#FFFFFF', fontSize: 19, fontWeight: '700', lineHeight: 23},
  zoomPercent: {fontSize: 11, fontWeight: '700', minWidth: 36, textAlign: 'center'},
  canvas: {alignSelf: 'center', borderRadius: 15, borderWidth: 1,
    overflow: 'hidden', position: 'relative'},
  miniMap: {position: 'absolute', right: 9, bottom: 46},
  legend: {position: 'absolute', bottom: 7, left: 7, right: 7,
    flexDirection: 'row', justifyContent: 'center', gap: 10,
    backgroundColor: 'rgba(10,25,30,0.87)', padding: 7, borderRadius: 9},
  legendItem: {flexDirection: 'row', gap: 4, alignItems: 'center'},
  legendText: {color: '#E5F5EF', fontSize: 8},
  recenterRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 5},
  centerButton: {paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderRadius: 8},
  disclaimer: {textAlign: 'center', fontSize: 10, lineHeight: 15, marginVertical: 6},
});
