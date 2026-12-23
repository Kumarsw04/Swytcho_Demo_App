
import React from 'react';
import {StyleSheet, View} from 'react-native';
import ViewerGrid from './ViewerGrid';
import type {
  CodegenTypes,
  StyleProp,
  ViewStyle,
} from 'react-native';

import SWYTCHONativeHouse from '../../../../specs/SWYTCHONativeHouseNativeComponent';

export type HouseObjectSelection = {
  assetKey: string;
  nodeName: string;
  category: string;
  floor: number;
};

// NEW: ModelPack information received from Kotlin.
export type HouseModelPackLoaded = {
  modelId: string;
  electricalNetworkJson: string;
};

type Props = {
  cameraMode?: 'front' | 'top';
  selectedFloor?: number;
  cameraResetKey?: number;
  modelPath?: string;
  flowStateJson?: string;

  onFloorSelected?: (floor: number) => void;

  onObjectSelected?: (
    selection: HouseObjectSelection
  ) => void;

  // NEW: Notify the parent when a ModelPack loads.
  onModelPackLoaded?: (
    result: HouseModelPackLoaded
  ) => void;

  style?: StyleProp<ViewStyle>;
};

export default function NativeHouseRenderer({
  cameraMode = 'front',
  selectedFloor = -1,
  cameraResetKey = 0,
  modelPath,
  flowStateJson,
  onFloorSelected,
  onObjectSelected,
  onModelPackLoaded,
  style,
}: Props) {
  return (
    <View style={style}>
    <SWYTCHONativeHouse
      style={StyleSheet.absoluteFill}
      cameraMode={cameraMode}
      selectedFloor={selectedFloor as CodegenTypes.Int32}
      cameraResetKey={cameraResetKey as CodegenTypes.Int32}
      modelPath={modelPath}
      flowStateJson={flowStateJson}

      onFloorSelected={event => {
        onFloorSelected?.(event.nativeEvent.floor);
      }}

      onObjectSelected={event => {
        onObjectSelected?.(event.nativeEvent);
      }}

      onModelPackLoaded={event => {
        onModelPackLoaded?.({
          modelId: event.nativeEvent.modelId,
          electricalNetworkJson:
            event.nativeEvent.electricalNetworkJson,
        });
      }}
    />
    <ViewerGrid />
    </View>
  );
}
