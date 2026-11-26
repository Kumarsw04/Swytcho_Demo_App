import React from 'react';
import type {StyleProp, ViewStyle} from 'react-native';
import SWYTCHONativeHouse from '../../../../specs/SWYTCHONativeHouseNativeComponent';

type NativeHouseRendererProps = {
  cameraMode?: 'front' | 'top';
  style?: StyleProp<ViewStyle>;
};

/** Thin Fabric wrapper: touch orbit and rendering remain on Android. */
export default function NativeHouseRenderer({
  cameraMode = 'front',
  style,
}: NativeHouseRendererProps) {
  return <SWYTCHONativeHouse style={style} cameraMode={cameraMode} />;
}
