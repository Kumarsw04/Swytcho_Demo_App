import React from 'react';
import {
  Circle,
  Ellipse,
  G,
  Image as SvgImage,
  Line,
  Path,
  Polygon,
  Rect,
  Text as SvgText,
} from 'react-native-svg';

import type {
  AssetKind,
  GridAsset,
  OperationalStatus,
} from '../data/gridDemoNetwork';

// These match the connection endpoints and visible bounds in GridNetworkTree.
// Keep icon artwork inside this 128 x 60 SVG hit area.
export const ASSET_NODE_WIDTH = 128;
export const ASSET_NODE_HEIGHT = 60;
export const ASSET_SYMBOL_OFFSET_X = -42;
export const ASSET_SYMBOL_EDGE_Y = 21;

export type GridAssetNodePalette = {
  node: string;
  selected: string;
  border: string;
  text: string;
  muted: string;
  energized: string;
  fault: string;
  off: string;
};

type Props = {
  asset: GridAsset;
  status: OperationalStatus;
  loadKw: number;
  selected: boolean;
  expanded: boolean;
  hasChildren: boolean;
  palette: GridAssetNodePalette;
  night: boolean;
  zoom?: number;
  onPress: () => void;
};

// Category colors identify the equipment; they NEVER change on a fault.
// Electrical condition is indicated separately by the small status dot/line.
const EQUIPMENT_ACCENTS: Record<AssetKind, string> = {
  substation: '#60DCCB',
  feeder: '#8EB6F5',
  transformer: '#E0BC68',
  building: '#85B8EB',
  house: '#98D3A1',
  pump: '#6DBEE8',
  ev: '#B6A3F2',
  dg: '#E6AB72',
  solar: '#EACF69',
  appliance: '#A3BAC9',
};

// Bundled WebP files: identical asset types reuse the same image resource.
// Requires below are static so Metro includes the files at build time.
const ISOMETRIC_IMAGES: Record<AssetKind, number> = {
  substation: require('../../../assets/gridEquipment/substation.webp'),
  feeder: require('../../../assets/gridEquipment/feeder.webp'),
  transformer: require('../../../assets/gridEquipment/transformer.webp'),
  building: require('../../../assets/gridEquipment/building.webp'),
  house: require('../../../assets/gridEquipment/house.webp'),
  pump: require('../../../assets/gridEquipment/pump.webp'),
  ev: require('../../../assets/gridEquipment/ev.webp'),
  dg: require('../../../assets/gridEquipment/dg.webp'),
  solar: require('../../../assets/gridEquipment/solar.webp'),
  appliance: require('../../../assets/gridEquipment/appliance.webp'),
};

// Some demo appliance nodes represent lighting, washing machines, etc.
// Don't show an AC outdoor unit for equipment that isn't an AC.
const illustrationFor = (asset: GridAsset): number | null => {
  if (asset.kind === 'appliance') {
    if (asset.id === 'ac') return ISOMETRIC_IMAGES.appliance;
    if (asset.id === 'ev01') return ISOMETRIC_IMAGES.ev;
    return null; // use the generic plug symbol instead
  }
  return ISOMETRIC_IMAGES[asset.kind];
};

// All symbols are drawn around (0, 0), within a ~40 x 44 area.
// Native SVG only: no remote images, custom fonts, or new icon dependency.
function EquipmentSymbol({
  kind,
  accent,
  fill,
}: {
  kind: AssetKind;
  accent: string;
  fill: string;
}) {
  const strokeProps = {
    stroke: accent,
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  switch (kind) {
    case 'substation':
      return (
        <G>
          <Polygon points="-18,-12 0,-21 18,-12 18,12 0,21 -18,12"
            fill={fill} {...strokeProps} />
          <Path d="M 2 -13 L -8 2 H 0 L -4 13 L 10 -4 H 2 Z"
            fill={accent} />
        </G>
      );

    case 'feeder':
      return (
        <G>
          <Rect x={-19} y={-11} width={38} height={22} rx={11}
            fill={fill} {...strokeProps} />
          <Line x1={-13} y1={0} x2={11} y2={0} {...strokeProps} />
          <Path d="M 5 -6 L 12 0 L 5 6" fill="none" {...strokeProps} />
          <Circle cx={-13} cy={0} r={3} fill={accent} />
        </G>
      );

    case 'transformer':
      return (
        <G>
          <Path d="M -16 -12 V 13 A 16 6 0 0 0 16 13 V -12"
            fill={fill} {...strokeProps} />
          <Ellipse cx={0} cy={-12} rx={16} ry={6} fill={fill} {...strokeProps} />
          <Path d="M -10 2 C -7 -4 -3 -4 0 2 C 3 8 7 8 10 2"
            fill="none" {...strokeProps} />
          <Line x1={-8} y1={15} x2={-8} y2={19} {...strokeProps} />
          <Line x1={8} y1={15} x2={8} y2={19} {...strokeProps} />
        </G>
      );

    case 'building':
      return (
        <G>
          <Path d="M -16 19 V -18 H 9 V -7 H 17 V 19 Z"
            fill={fill} {...strokeProps} />
          {[-10, 0].map(x =>
            [-11, -2, 7].map(y => (
              <Rect key={`${x}-${y}`} x={x} y={y} width={5} height={5}
                rx={1} fill={accent} opacity={0.85} />
            )),
          )}
          <Rect x={8} y={6} width={5} height={13} fill={accent} opacity={0.7} />
        </G>
      );

    case 'house':
      return (
        <G>
          <Path d="M -19 -2 L 0 -19 L 19 -2 H 15 V 18 H -15 V -2 Z"
            fill={fill} {...strokeProps} />
          <Rect x={-4} y={4} width={8} height={14} rx={1}
            fill="none" {...strokeProps} />
          <Rect x={-12} y={1} width={5} height={6} rx={1} fill={accent} />
        </G>
      );

    case 'pump':
      return (
        <G>
          <Circle cx={0} cy={0} r={18} fill={fill} {...strokeProps} />
          <Path d="M 0 -15 C -3 -9 -10 -2 -10 5 A 10 10 0 0 0 10 5 C 10 -2 3 -9 0 -15 Z"
            fill="none" {...strokeProps} />
          <Path d="M -5 6 Q 0 11 5 5" fill="none" {...strokeProps} />
        </G>
      );

    case 'ev':
      return (
        <G>
          <Rect x={-15} y={-20} width={27} height={40} rx={6}
            fill={fill} {...strokeProps} />
          <Rect x={-10} y={-14} width={17} height={11} rx={2}
            fill="none" {...strokeProps} />
          <Path d="M 1 0 L -6 9 H -1 L -4 15 L 6 5 H 1 Z" fill={accent} />
          <Path d="M 12 -8 H 17 V 6" fill="none" {...strokeProps} />
        </G>
      );

    case 'dg':
      return (
        <G>
          <Polygon points="-9,-19 9,-19 19,-9 19,9 9,19 -9,19 -19,9 -19,-9"
            fill={fill} {...strokeProps} />
          <Circle cx={0} cy={0} r={11} fill="none" {...strokeProps} />
          <Circle cx={0} cy={0} r={3} fill={accent} />
          {[0, 60, 120].map(deg => (
            <Line key={deg} x1={-8} y1={0} x2={8} y2={0}
              transform={`rotate(${deg})`} {...strokeProps} />
          ))}
        </G>
      );

    case 'solar':
      return (
        <G>
          <Polygon points="-18,-11 13,-17 19,12 -13,18"
            fill={fill} {...strokeProps} />
          <Path d="M -8 -13 L -3 16 M 3 -15 L 9 14 M -16 0 L 16 -6 M -14 9 L 18 3"
            fill="none" stroke={accent} strokeWidth={1.4} />
          <Line x1={0} y1={18} x2={0} y2={22} {...strokeProps} />
        </G>
      );

    case 'appliance':
      return (
        <G>
          <Rect x={-17} y={-18} width={34} height={36} rx={8}
            fill={fill} {...strokeProps} />
          <Path d="M -8 -5 V 2 A 8 8 0 0 0 8 2 V -5 M -4 -11 V -5 M 4 -11 V -5 M 0 10 V 15"
            fill="none" {...strokeProps} />
        </G>
      );
  }
}

const displayName = (asset: GridAsset): string => {
  const name = asset.kind === 'transformer'
    ? asset.label.replace(/^Transformer/i, 'TR')
    : asset.label;
  return name.length > 17 ? `${name.slice(0, 16)}…` : name;
};

export default function GridAssetNode({
  asset,
  status,
  loadKw,
  selected,
  expanded,
  hasChildren,
  palette,
  night,
  onPress,
}: Props) {
  const accent = EQUIPMENT_ACCENTS[asset.kind];
  const statusColor = status === 'fault'
    ? palette.fault
    : status === 'energized'
      ? palette.energized
      : palette.off;
  const iconFill = selected ? palette.selected : (night ? '#14282F' : '#F9F5E9');
  const iconX = asset.x + ASSET_SYMBOL_OFFSET_X;
  const labelX = asset.x - 18;
  const artwork = illustrationFor(asset);

  return (
    <G onPress={onPress}>
      {/* Large transparent hit target includes the symbol and text. */}
      <Rect x={asset.x - ASSET_NODE_WIDTH / 2}
        y={asset.y - ASSET_NODE_HEIGHT / 2}
        width={ASSET_NODE_WIDTH} height={ASSET_NODE_HEIGHT}
        fill="#FFFFFF" opacity={0.002} />

      {/* Selection glow reflects power state, NOT equipment category. */}
      {selected && (
        <Circle cx={iconX} cy={asset.y} r={25}
          fill={statusColor} opacity={0.19} />
      )}

      {/* Always display the same isometric artwork at every zoom level.
          The parent SVG scales it automatically, including at 45% zoom.
          Generic SVG symbols remain a fallback for assets without WebP artwork. */}
      <G transform={`translate(${iconX},${asset.y})`}>
        {artwork !== null ? (
          <SvgImage x={-26} y={-26} width={52} height={52}
            preserveAspectRatio="xMidYMid meet" href={artwork} />
        ) : (
          <EquipmentSymbol kind={asset.kind} accent={accent} fill={iconFill} />
        )}
      </G>

      <SvgText x={labelX} y={asset.y - 13} fontSize={8}
        fontWeight="600" fill={palette.muted}>
        {asset.kind.toUpperCase()}
      </SvgText>
      <SvgText x={labelX} y={asset.y + 2} fontSize={9.5}
        fontWeight="700" fill={palette.text}>
        {displayName(asset)}
      </SvgText>
      <SvgText x={labelX} y={asset.y + 18} fontSize={8.5}
        fill={statusColor}>
        {status === 'energized'
          ? `${loadKw.toFixed(2)} kW`
          : status === 'fault'
            ? 'FAULT'
            : status === 'off'
              ? 'OFF'
              : 'NO POWER'}
      </SvgText>

      {/* Independent, recognizable electrical-status signal. */}
      <Circle cx={asset.x + 54} cy={asset.y - 17} r={3.5}
        fill={statusColor} />
      <Line x1={asset.x - 17} y1={asset.y + 24}
        x2={asset.x + 58} y2={asset.y + 24}
        stroke={selected ? statusColor : palette.border}
        strokeWidth={selected ? 2.5 : 1}
        opacity={selected ? 1 : 0.7}
        strokeLinecap="round" />

      {hasChildren && (
        <SvgText x={asset.x + 53} y={asset.y + 19}
          fontSize={15} fontWeight="800" fill={palette.text}
          textAnchor="middle">
          {expanded ? '−' : '+'}
        </SvgText>
      )}
    </G>
  );
}
