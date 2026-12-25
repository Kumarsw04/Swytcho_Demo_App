# V21A – JSON-driven visual placement preview

The platform-neutral planner evaluates a validated catalogue and inventory against a
geometry-derived building context. No React Native or Filament imports are required.
The offline composer extracts actual coplanar wall triangles and solid mesh bounds
from the unmodified building ModelPack, then attaches each normalized reusable asset
to its assigned floor group in the output GLB. Asset vertex buffers are shared per
catalogue ID; multiple instances get separate mount-root transforms.

## Placement policy
- Choose only unassigned, unverified wall candidates; never preassign an appliance type.
- Respect a requested floor, catalogue height band and positive explicit calibration.
- Require a sampled wall clearance footprint and floor/ceiling space.
- Align +Z of appliance to candidate outward wall normal.
- Reject overlapping occupied points and visual bounding volumes; more constrained
  instances are assigned first, with deterministic ranking and explicit unplaced reasons.
- For small solid geometry containing a candidate line endpoint, a bounded visual
  standoff (at most 0.10 m) may clear that geometry. The original solids remain, and
  all other solid bounds are rechecked. This is not a statement of electrical purpose.
- Preserve all original building geometry, floor identities, candidate positions and line paths.
  Only assigned preview candidate status changes in the composed variant.
- Keep electricalConnectionId null; no wires are energized or real topology inferred.

The scale is explicitly **unverified**: the sample assumes 3.0 m floor-to-floor
between Ground and First. The AC/TV sizes are V20 illustrative dimensions. Support
is sampled and clearance uses conservative mesh AABBs; these are visual-only
heuristics, not exact collision, room identification, installation clearance or proof
of physical mounting. V21A supports the current simple axis-aligned static building
and untextured wall-mounted catalogue assets; other geometries need expanded import
and placement rules.

## Run the demo composer
From the React Native repo root (Node 22.13+), download the original material/
orientation-corrected `house_007_v3.modelpack`. Edit the demo inventory and calibration
if needed, then run:

```powershell
$base = "$HOME\Downloads\house_007_v3.modelpack"
$out = "$HOME\Downloads\house_007_placement_v21.modelpack"
node --experimental-strip-types src/features/three-d-engine/tools/composePlacementPreview.cjs "$base" src/features/home/data/flatDemoInventory.json src/features/home/data/flatDemoCalibration.json "$out" src/features/home/data/flatDemoPlacementPlan.json
node --experimental-strip-types src/features/three-d-engine/validation/appliancePlacementAudit.cjs "$base" "$out"
```

The audit's fixture assertions expect the supplied 90-point two-appliance example.
For modified inventories, adjust those fixture expectations and run the generic
validation as part of the next phase.

Upload the composed variant to the same Supabase bucket. For this initial release
the app uses a distinct PLACED DEMO selector and the companion plan JSON. If the
inventory is changed and recomposed, publish the resulting variant with a versioned
filename/cache key and keep the companion plan JSON synchronized.

This is **offline composition**, not on-device live placement. Existing floor
rendering, building-only preview, appliance library, iOS and build caches remain
unchanged. The runtime composition interface and appliance picking will be a
separate development step.
