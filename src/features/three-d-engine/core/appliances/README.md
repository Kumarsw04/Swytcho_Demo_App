# V20 reusable appliance catalogue

This folder is the platform-independent catalogue and inventory contract, not a renderer.

- **applianceCatalog.json**: versioned asset metadata.
- **applianceCatalogCore.ts**: pure validators and lookup for catalogue and inventory. Distinct basename prevents the Metro resolver selecting the JSON data instead of the TypeScript module.
- **../../tools/build-demo-appliances.mjs**: reproducible initial AC/TV pack builder using the original supplied GLBs.
- **Android asset folder**: `android/app/src/main/assets/v20-appliances/`, one independent ModelPack per asset.
- **Demo inventory**: `src/features/home/data/flatDemoInventory.json`, not a real customer inventory.

## Conventions
The original GLB vertex/index buffers are unchanged. A parent transform moves the centre of the rear face to local (0,0,0), uniformly scales the source model into demo metres, and keeps +Y up and +Z towards the room. Each canonical pack has an identity-transform root named `appliance_mount_root`. Any future wall orientation is applied to that root, not to the original mesh nodes. All normalized bounds match the catalogue.

The source GLBs do not specify verified product dimensions or a verified building scale. For this visual test, AC width is assumed 0.90 m and TV width 1.10 m. Remaining dimensions come from uniform source proportions. The AC front is inferred from its beveled geometry; the TV forward face is assumed +Z. Clearance and preferred height are visual placement heuristics, NOT actual installation requirements.

All catalogue appliances have unassigned electrical connections. The inventory describes requested appliances and optional floor assignment; it does not assign placement points, circuits or power state. A subsequent placement engine must validate the actual building's scale, wall/room geometry, orientation, clearance and point availability before displaying appliances. Unknown size, orientation or insufficient fitting space must not silently produce a physically verified layout.

## Add another appliance
Prepare a distinct ModelPack with the same wall-mount frame and metadata contract, add an entry to the catalogue JSON, and place the pack in the Android asset folder. The Android test selector reads the catalogue list, so no extra appliance-specific UI or native code is needed. V20 supports wall-mounted assets only; future mount types require an extended contract. The included small builder is for the supplied simple GLBs only; arbitrary transformed, textured, floor-mounted, or animated models require a broader conversion pipeline.

## Test and rebuild
From project root:
```powershell
node --experimental-strip-types src/features/three-d-engine/validation/applianceCatalogAudit.cjs
npx react-native run-android
```

To regenerate the two initial demo packs from the original files in a directory:
```powershell
node src/features/three-d-engine/tools/build-demo-appliances.mjs "C:\path\to\Appliances" .
```
The generated assets use demo material choices and dimensions. Re-run the audit after changes. When asset content changes, version the catalogue ID and ModelPack filename/ID to prevent stale native cache reuse.

V19C.2 front-camera metadata support is required to preview from +Z. iOS, existing building registry, electrical network and fast-build workflow are unchanged. No extra Supabase upload is necessary for V20.
