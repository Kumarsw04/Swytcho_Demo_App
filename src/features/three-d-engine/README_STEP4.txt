SWYTCHO Shared Electrical Core — Step 4
======================================
Source: electrical_network.json extracted from the existing
house_002_visible_wires.modelpack supplied in this conversation.

Copy the ZIP contents to C:\dev\SwytchoMobile (merge, do not replace existing files).
These new TypeScript files DO NOT change native Android code or the current UI.

In VS Code PowerShell:
  cd C:\dev\SwytchoMobile
  npx jest --runInBand --runTestsByPath src/features/three-d-engine/__tests__/electricalNetwork.test.ts
  npx tsc --noEmit

The graph is a directed DEMONSTRATION supply model, not a verified physical
wiring map. Energized means supplied/reachable; it does NOT mean measured current.
The native Filament bridge and moving pulses are NOT implemented by this ZIP.
