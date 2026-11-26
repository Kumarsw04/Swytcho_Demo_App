
import React, {
  forwardRef,
  memo,
  useCallback,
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

const BUILDING_MODEL = require(
  '../assets/models/SWYTCHO_Gplus3_concept.glb',
);

export type BuildingOrbit = {
  yaw: number;
  pitch: number;
  distance: number;
};

export type Building3DSceneHandle = {
  setOrbit: (orbit: BuildingOrbit) => void;
};

type Props = {};

const INITIAL_ORBIT: BuildingOrbit = {
  yaw: 0.57,
  pitch: 0.4,
  distance: 42,
};

// Target position for the G+3 building.
const TARGET: [number, number, number] = [0, 6.7, 0];

const Building3DScene = memo(
  forwardRef<Building3DSceneHandle, Props>(
    function Building3DScene(_props, ref) {
      const [orbit, setOrbit] =
        useState<BuildingOrbit>(INITIAL_ORBIT);

      const updateOrbit = useCallback(
        (next: BuildingOrbit) => {
          setOrbit(previous => {
            if (
              previous.yaw === next.yaw &&
              previous.pitch === next.pitch &&
              previous.distance === next.distance
            ) {
              return previous;
            }

            return next;
          });
        },
        [],
      );

      useImperativeHandle(
        ref,
        () => ({
          setOrbit: updateOrbit,
        }),
        [updateOrbit],
      );

      const cameraPosition = useMemo<
        [number, number, number]
      >(() => {
        const horizontal =
          orbit.distance * Math.cos(orbit.pitch);

        return [
          horizontal * Math.sin(orbit.yaw),
          TARGET[1] +
            orbit.distance * Math.sin(orbit.pitch),
          horizontal * Math.cos(orbit.yaw),
        ];
      }, [
        orbit.yaw,
        orbit.pitch,
        orbit.distance,
      ]);

      return (
        <View style={styles.container}>
          <FilamentScene>
            <FilamentView style={styles.container}>
              <Light
                type="directional"
                intensity={10000}
                colorKelvin={6500}
                castShadows={true}
              />

              <Model
                source={BUILDING_MODEL}
                rotate={[-Math.PI / 2, 0, 0]}
              />

              <Camera
                cameraPosition={cameraPosition}
                cameraTarget={TARGET}
                near={0.1}
                far={200}
              />
            </FilamentView>
          </FilamentScene>
        </View>
      );
    },
  ),
);

export default Building3DScene;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#081D1B',
  },
});
