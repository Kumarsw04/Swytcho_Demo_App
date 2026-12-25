# SWYTCHO V23 — one ModelPack per building

Use Node 22.13+ with type stripping. Upload house_007_universal_v23.modelpack to the root of swytcho-models. Leave the earlier packs in place. Run the native Android app, open MY HOME, choose Ground and Left section, name it Bedroom and add an AC. Open the floor, tap the AC and toggle its switch. Turning off supply should stop all pulses while the AC stays visible. Repeat on a physical iPhone after the existing fast iOS device build. The GitHub Actions caches and build flags are unchanged.

## Integrating onboarding

Render UniversalHomeViewer from the home components folder or pass its props as the home prop of HousePreviewSection. For each signed-in user, read their own inventory and the chosen building URL, then mount the viewer. Use a new component key when the account changes. Supply a versioned URL for new building revisions. For example, the following inventory refers to the demo after the user confirms a room name.

```tsx
const inventory: HomeInventory = {
  schemaVersion: 1,
  buildingModelId: 'house_007',
  roomNames: {area_0_ground_left: 'Bedroom'},
  appliances: [
    {instanceId: 'unit_18', applianceId: 'ac_wall_split_v1',
      floorId: 'ground', roomName: 'Bedroom', enabled: true},
  ],
};
<UniversalHomeViewer
  key={accountId}
  modelId={inventory.buildingModelId}
  modelUrl={selectedBuilding.url}
  inventory={inventory}
  onInventoryChange={saveUserInventory}
  onSelectAppliance={handleApplianceTap}
/>
```

HomeInventory is exported by core/universal/homeEngine.ts. Use stable unique instance IDs. Match by roomId when possible. A supplied roomName must match after case and whitespace normalization. Supply a floor or a room ID for repeated names. Explicit mismatches stay unplaced. With no room specified the planner selects a free compatible point. Requests with fewer possible placements go first. The greedy planner checks clearance and favors wired mounts. It does not guarantee a globally optimal layout.

The tap callback supplies the inventory instance ID as assetKey plus nodeName, category, floor ordinal, applianceId and roomName. Connect the save callback to private per-user storage in the host app. MY HOME keeps data in memory while its selector remains mounted. No user data belongs in the shared ModelPack.

## Preparing another building

Run these commands at repository root. The first reproduces the demonstration from its original four-file building pack. The second checks the demo and a synthetic graph. Use the third to audit other electrically enabled packs.

```powershell
$engine = 'src/features/three-d-engine'
node --experimental-strip-types "$engine/tools/prepareUniversal.cjs" house_007_v3.modelpack src/features/home/data/flatDemoCalibration.json house_007_universal_v23.modelpack
node --experimental-strip-types "$engine/validation/universalAudit.cjs" house_007_universal_v23.modelpack
node --experimental-strip-types "$engine/validation/modelPackAudit.cjs" house_007_universal_v23.modelpack
```

Replace the three file arguments of prepareUniversal with a base ModelPack, a JSON options file and a new output path. Optional trailing arguments select a catalogue JSON and asset folder. No user inventory is needed at preparation time. Geometry is shared across eligible slot instances. Rebuild the pack after changing the library or geometry. Inventory edits only change visibility and electrical state.

Example options for a model authored in metres, facing +Z, with an existing switched connection.

```json
{
  "buildingModelId": "studio",
  "status": "visual_demo_unverified",
  "metersPerModelUnit": 1,
  "frontYawDegrees": 180,
  "rooms": [
    {"id":"r1","floorId":"loft","name":"Bedroom","pointIds":["wall_2"]}
  ],
  "pointConnections": {"wall_2":"bedroom_branch"}
}
```

- Use schema 2 config and node metadata, unique node names, identity transforms on building meshes/groups and static wall geometry. Floors need id, groupNodeName, floorSurfaceY and ceilingY. Each config.spatialPlacement.placementPoints entry needs a unique id, floorId, gltfNodeName, position, wallNodeName, wallNormal, wallSurfacePosition, mountSurface and unassigned occupancy. Optional allowedApplianceIds limits compatible types. Mounting currently supports axis-aligned walls and the static, untextured appliance format accepted by the V21 composer. Placement is a visual estimate.
- Rooms can also be stored under config.spatialPlacement.rooms using pointIds or corresponding point.roomId values. Areas without room annotations can be named by the user. Front yaw defaults to the model's +Z face. Set 0 for −Z or 90 for +X. The importer reads camera.frontYawDegrees from config unless overridden in options.
- For authored wiring use a five-file ModelPack with a valid electrical_network.json, anchor nodes, base meshes and four phase meshes per edge following the existing wire naming convention. Link points via electricalConnectionId or pointConnections. Give each terminal its own switch. Put the upstream switches and active sources into the normal preset. Without it primary supply nodes are available and upstream switches default open. Power is simulated reachability to enabled loads. Shared feeders animate once.
- For unverified drawings omit pointConnections and use a four-file pack with nodes.linePaths. Each eligible point needs sourcePathId and sourceEndpointIndex referring to a unique floor-local LINE_STRIP primitive ending at its position. The importer infers independent branches. An unlinked appliance has no animated current. House 007 has no confirmed room or electrical topology. Actual current measurements require separate telemetry.
- The shared viewer reads placementProfile from electrical_network.json. Earlier packs without the profile keep their existing preset behavior in the demo. Arbitrary GLBs require metadata preparation. The grid is a touch-transparent screen overlay fading toward the middle.
