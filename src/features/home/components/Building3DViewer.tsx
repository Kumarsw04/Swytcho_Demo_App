import React, {
  forwardRef,
  memo,
  useImperativeHandle,
  useMemo,
  useState,
} from 'react';
import {StyleSheet, View} from 'react-native';
import {
  Camera,
  FilamentScene,
  FilamentView,
  Light,
  Model,
} from 'react-native-filament';

// Keep the original GLB in Home assets. Nothing is loaded from Android's
// separate assets directory and no WebP is required for this scene.
const BUILDING_MODEL = require('../assets/models/SWYTCHO_Gplus3_concept.glb');

export type BuildingOrbit = {
  yaw: number;
  pitch: number;
  distance: number;
};

export type Building3DSceneHandle = {
  setOrbit: (orbit: BuildingOrbit) => void;
};

type Props = {
  // Optional for compatibility with the old, separate Building3DViewer.
  orbit?: BuildingOrbit;
};

const INITIAL_ORBIT: BuildingOrbit = {
  yaw: 0.57,
  pitch: 0.4,
  distance: 42,
};

const CAMERA_TARGET: [number, number, number] = [0, 6.7, 0];

// The model is Z-up. After a -90 degree X rotation, positive Y is up.
// Explicit directions matter: a zero/default direction leaves faces dark.
// Light rays travel from positive X/Y/Z towards the building.
const SUN_DIRECTION: [number, number, number] = [-0.46, -0.78, -0.42];
const FILL_POSITION: [number, number, number] = [-9, 18, 16];

// Constant objects/arrays are important: don't recreate native lighting
// configuration on every camera update.
const DYNAMIC_RESOLUTION = {
  enabled: true,
  homogeneousScaling: true,
  minScale: [0.65, 0.65] as [number, number],
  maxScale: [1, 1] as [number, number],
  quality: 'LOW' as const,
};

// The building mesh and lights never change while the camera moves.
// Memoizing this part avoids repeated model/light setup work.
const StaticBuilding = memo(function StaticBuilding() {
  return (
    <>
      <Light
        type="directional"
        direction={SUN_DIRECTION}
        intensity={90_000}
        colorKelvin={6_200}
        castShadows={false}
      />
      {/* Modest, non-shadow-casting fill for the otherwise dark floors. */}
      <Light
        type="point"
        position={FILL_POSITION}
        intensity={9_000}
        falloffRadius={48}
        colorKelvin={6_500}
        castShadows={false}
      />
      <Model
        source={BUILDING_MODEL}
        rotate={[-Math.PI / 2, 0, 0]}
      />
    </>
  );
});

const Building3DScene = memo(
  forwardRef<Building3DSceneHandle, Props>(function Building3DScene(
    {orbit: externallyControlledOrbit},
    ref,
  ) {
    // Camera state is local to the 3D component. Home's FlatList, glass layer
    // and analytics no longer rerender during every camera movement.
    const [localOrbit, setLocalOrbit] = useState<BuildingOrbit>(INITIAL_ORBIT);

    useImperativeHandle(ref, () => ({setOrbit: setLocalOrbit}), []);

    const orbit = externallyControlledOrbit ?? localOrbit;
    const cameraPosition = useMemo<[number, number, number]>(() => {
      const horizontal = orbit.distance * Math.cos(orbit.pitch);
      return [
        horizontal * Math.sin(orbit.yaw),
        CAMERA_TARGET[1] + orbit.distance * Math.sin(orbit.pitch),
        horizontal * Math.cos(orbit.yaw),
      ];
    }, [orbit.yaw, orbit.pitch, orbit.distance]);

    return (
      <View style={styles.container}>
        <FilamentScene
          shadowing={false}
          dynamicResolutionOptions={DYNAMIC_RESOLUTION}>
          <FilamentView style={styles.container}>
            <StaticBuilding />
            <Camera
              cameraPosition={cameraPosition}
              cameraTarget={CAMERA_TARGET}
              near={0.5}
              far={150}
            />
          </FilamentView>
        </FilamentScene>
      </View>
    );
  }),
);

export default Building3DScene;

const styles = StyleSheet.create({
  container: {flex: 1, backgroundColor: '#081D1B'},
});
