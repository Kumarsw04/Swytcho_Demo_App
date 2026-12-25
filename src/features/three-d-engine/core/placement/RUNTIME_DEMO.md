# V22 Android custom inventory + simulated branch flow

Prerequisite: V21A applied, V20 catalogue bundled, and unmodified `house_007_v3.modelpack`
already available at the existing public Supabase URL. No new ModelPack upload
and no iOS changes. The successful fast-build GitHub Actions configuration is
retained verbatim (no cache invalidation or workflow edit).

## Test
1. Build/install Android once (native source changes). Select **CUSTOM DEMO**.
   The initial inventory is empty.
2. Select GROUND and add AC, then FIRST and add TV. Press APPLY INVENTORY.
   The building is loaded from the same cached base; the two reusable appliance
   ModelPacks are composed in memory. Use View floor, rotate and pinch to zoom.
   Tap an appliance to check its instance key and floor. Check the visible model,
   not just the installation count.
3. Toggle AC OFF while TV remains ON. Only the TV branch should pulse. Turn the
   demo supply OFF to stop both branches, then ON to restore enabled appliances.
   These switches change the existing flow payload, not the GLB.
4. Remove AC and apply again. Its geometry and branch are removed. Add a second
   TV or change floor to exercise the planner. Any unplaceable instance is reported.

## Scope and contracts
- The draft inventory is normal TypeScript/JSON data, not persisted to Supabase.
  Up to 12 entries, floor explicitly requested or AUTO. A separate Apply action
  avoids composing a scene on every tap. Applied ID is revisioned to prevent stale
  model-loaded events. Individual electrical switches never change the model path.
- `flatRuntimeContext.json` is a generated geometry-derived sidecar for this
  exact base pack. It contains wall triangles, floor bands, original points,
  bounds and SHA-256 hashes of all three base files. The native worker rejects
  changed base data and invalid asset hashes. For future buildings generate a
  corresponding context from their own models. The placement planner is shared
  TypeScript, not hardcoded locations, and the runtime composer uses the
  existing static embedded GLB catalogue on Android.
- For this Android-only experiment, the internal `runtime-modelpack:` transport
  over modelPath describes the plan and stable base URL; it is not a filesystem
  path and is not a public package API. No Fabric codegen changes.
- Source paths are inferred line geometry. The native composer creates an
  independent simulated source/load branch for each occupied point, traverses
  its existing line in the direction of the terminal, and appends a small
  connection to the appliance mount. Four green, unlit, distance-ordered pulse
  meshes use the existing phase renderer. Unused lines remain unmodified. No
  measured current, verified panel topology, actual wiring or electrical safety
  claim. All physical dimensions are still demonstration assumptions.
- The main camera's overview limits are unchanged; runtime floor inspection
  has a shallower starting angle, wider rotation and more zoom for thin TV meshes.
  Explicit AC/TV roots are selectable. Legacy models and the static placement
  preview remain independently accessible.

## Offline audit (Node 24)
```powershell
node --experimental-strip-types src/features/three-d-engine/validation/runtimePlacementAudit.cjs
```
Optional positional inputs are original ModelPack path and native fixture directory.
The audit covers deterministic planning for seven inventories, including no fit.
A JVM test of the Java composer used temporary JSON API shims because this
environment lacks Android SDK classes. Actual Android Gradle build and GPU/device
visual validation remain necessary; no iOS runtime placement is implemented.
