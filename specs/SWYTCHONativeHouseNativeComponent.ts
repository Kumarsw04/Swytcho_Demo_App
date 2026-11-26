import type {HostComponent, ViewProps} from 'react-native';
import {codegenNativeComponent} from 'react-native';

export interface NativeProps extends ViewProps {
  cameraMode?: string;
}

export default codegenNativeComponent<NativeProps>(
  'SWYTCHONativeHouse',
) as HostComponent<NativeProps>;
