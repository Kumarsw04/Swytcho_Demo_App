
import {codegenNativeComponent} from 'react-native';
import type {CodegenTypes, HostComponent, ViewProps} from 'react-native';

type FloorSelectedEvent = Readonly<{
  floor: CodegenTypes.Int32;
}>;

type ObjectSelectedEvent = Readonly<{
  assetKey: string;
  nodeName: string;
  category: string;
  floor: CodegenTypes.Int32;
}>;

export interface NativeProps extends ViewProps {
  cameraMode?: string;
  selectedFloor?: CodegenTypes.Int32;
  // Increment to restore the canonical overview without reloading the model.
  cameraResetKey?: CodegenTypes.Int32;
  flowStateJson?: string;

  // Absolute local path to an extracted GLB file.
  modelPath?: string;

  onFloorSelected?:
    | CodegenTypes.BubblingEventHandler<FloorSelectedEvent>
    | null;

  onObjectSelected?:
    | CodegenTypes.BubblingEventHandler<ObjectSelectedEvent>
    | null;

  onModelPackLoaded?: CodegenTypes.BubblingEventHandler<
      Readonly<{
        modelId: string;
        electricalNetworkJson: string;
      }>
    >;
}

export default codegenNativeComponent<NativeProps>(
  'SWYTCHONativeHouse',
) as HostComponent<NativeProps>;
