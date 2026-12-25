STEP 13 - Metro import fix for House 2 electrical state bridge

Extract this ZIP at C:\dev\SwytchoMobile (the React Native project root).
Files in this ZIP:
 - src/features/home/components/HousePreviewSection.tsx
 - src/features/three-d-engine/core/electrical/fixtures/house_002_electrical_network.json

Back up the existing HousePreviewSection.tsx before extracting.

This corrects the House 2 fixture import to a runtime location and includes
the required JSON file. It changes no Kotlin or ModelPack binaries.

After extracting:
  Test-Path 'src\features\three-d-engine\core\electrical\fixtures\house_002_electrical_network.json'
  Select-String -Path 'src\features\home\components\HousePreviewSection.tsx' -Pattern 'import house2ElectricalJson'
  npx tsc --noEmit

If Metro still reports the OLD import path, the screen source was not replaced
or Metro needs to be stopped and restarted with --reset-cache.
