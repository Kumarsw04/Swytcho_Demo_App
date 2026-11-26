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
  DebugBox,
  FilamentScene,
  FilamentView,
} from 'react-native-filament';

import {SWYTCHO_DEMO_BUILDING} from './buildingConfig';
import {generateBuildingGeometry} from './buildingGeometry';
import type {
  Building3DSceneHandle,
  BuildingOrbit,
} from '../components/Building3DScene';

// Generate once at module load. Camera movement does not recreate geometry.
const CONFIG = SWYTCHO_DEMO_BUILDING;
const GENERATED_BUILDING = generateBuildingGeometry(CONFIG);

const FLOOR_SLABS = GENERATED_BUILDING.parts
  .filter(part => part.type === 'floor')
  .map(part => ({
    id: part.id,
    translate: part.position,
    halfExtent: [
      part.scale[0] / 2,
      part.scale[1] / 2,
      part.scale[2] / 2,
    ] as [number, number, number],
  }));

// Stability test: start with 1, then test 2, then 4.
// Set to 0 to show only the previously verified outer outline.
const VISIBLE_FLOORS: 0 | 1 | 2 | 4 = 1;

const BUILDING_HEIGHT =
  CONFIG.floors * CONFIG.dimensions.floorHeight;

const TARGET: [number, number, number] = [
  0,
  BUILDING_HEIGHT / 2,
  0,
];

const HALF_EXTENT: [number, number, number] = [
  CONFIG.dimensions.width / 2,
  BUILDING_HEIGHT / 2,
  CONFIG.dimensions.depth / 2,
];

const INITIAL_ORBIT: BuildingOrbit = {
  yaw: 0.57,
  pitch: 0.4,
  distance: 42,
};

// Static debug geometry: does not rerender for camera state updates.
const StaticBuilding = memo(function StaticBuilding() {
  return (
    <>
      <DebugBox halfExtent={HALF_EXTENT} translate={TARGET} />

      {FLOOR_SLABS.slice(0, VISIBLE_FLOORS).map(slab => (
        <DebugBox
          key={slab.id}
          halfExtent={slab.halfExtent}
          translate={slab.translate}
        />
      ))}
    </>
  );
});

// Camera state stays in a separate child component.
const BuildingCamera = forwardRef<Building3DSceneHandle>(function BuildingCamera(_props, ref) {
  const [orbit, setOrbit] = useState<BuildingOrbit>(INITIAL_ORBIT);

  useImperativeHandle(
    ref,
    () => ({
      setOrbit(next: BuildingOrbit) {
        setOrbit(previous =>
          previous.yaw === next.yaw &&
          previous.pitch === next.pitch &&
          previous.distance === next.distance
            ? previous
            : {...next},
        );
      },
    }),
    [],
  );

  const cameraPosition = useMemo<[number, number, number]>(() => {
    const horizontal = orbit.distance * Math.cos(orbit.pitch);

    return [
      horizontal * Math.sin(orbit.yaw),
      TARGET[1] + orbit.distance * Math.sin(orbit.pitch),
      horizontal * Math.cos(orbit.yaw),
    ];
  }, [orbit.yaw, orbit.pitch, orbit.distance]);

  return (
    <Camera
      cameraPosition={cameraPosition}
      cameraTarget={TARGET}
      near={0.1}
      far={200}
    />
  );
});

const ProceduralBuildingWireframe = memo(
  forwardRef<Building3DSceneHandle>(
    function ProceduralBuildingWireframe(_props, ref) {
      return (
        <View style={styles.container}>
          <FilamentScene>
            <FilamentView style={styles.container}>
              <StaticBuilding />
              <BuildingCamera ref={ref} />
            </FilamentView>
          </FilamentScene>
        </View>
      );
    },
  ),
);

export default ProceduralBuildingWireframe;

const styles = StyleSheet.create({
  container: {flex: 1, backgroundColor: '#081D1B'},
});
