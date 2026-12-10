
import React from 'react';
import type {CodegenTypes, StyleProp, ViewStyle} from 'react-native';

import SWYTCHONativeHouse from '../../../../specs/SWYTCHONativeHouseNativeComponent';

export type HouseObjectSelection = {
  assetKey: string;
  nodeName: string;
  category: string;
  floor: number;
};

type Props = {
  cameraMode?: 'front' | 'top';
  selectedFloor?: number;
  modelPath?: string;

  // NEW: Shared TypeScript electrical state.
  flowStateJson?: string;

  onFloorSelected?: (floor: number) => void;
  onObjectSelected?: (selection: HouseObjectSelection) => void;
  style?: StyleProp<ViewStyle>;
};

export default function NativeHouseRenderer({
  cameraMode = 'front',
  selectedFloor = -1,
  modelPath,

  // NEW
  flowStateJson,

  onFloorSelected,
  onObjectSelected,
  style,
}: Props) {
  return (
    <SWYTCHONativeHouse
      style={style}
      cameraMode={cameraMode}
      selectedFloor={selectedFloor as CodegenTypes.Int32}
      modelPath={modelPath}

      // NEW: Forward the payload to Kotlin.
      flowStateJson={flowStateJson}

      onFloorSelected={event =>
        onFloorSelected?.(event.nativeEvent.floor)
      }
      onObjectSelected={event =>
        onObjectSelected?.(event.nativeEvent)
      }
    />
  );
}
