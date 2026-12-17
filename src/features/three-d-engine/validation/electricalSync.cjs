// Standalone preflight: no React Native runtime or Jest configuration needed.
const assert = require('node:assert/strict');
const path = require('node:path');
const build = path.resolve(process.argv[2]);
const {parseElectricalNetwork} = require(path.join(build, 'core/electrical/electricalNetwork.js'));
const {startElectricalSync, applyElectricalUpdate, disconnectElectricalSync} = require(path.join(build, 'bridge/electricalStateSync.js'));
const fixture = require('../__tests__/fixtures/house_002_electrical_network.json');
const network = parseElectricalNetwork(fixture, 'house_002');
const normal = network.simulationPresets.find(p => p.id === 'normal');
let count = 0;
function test(name, fn) { fn(); ++count; console.log('PASS: ' + name); }
const initial = startElectricalSync(network, 'stream-a');
const full = {
  schemaVersion: 1, modelId: network.modelId, streamId: 'stream-a', revision: 0,
  availableSources: normal.availableSources, closedSwitches: normal.closedSwitches,
};
const accepted = applyElectricalUpdate(initial, full);
const on = accepted.session;
const off = {...full, revision: 1, availableSources: [], closedSwitches: []};
function rejected(session, update, reason) {
  const result = applyElectricalUpdate(session, update);
  assert.equal(result.accepted, false); assert.equal(result.reason, reason); assert.equal(result.session, session);
}
test('new stream starts unknown, with no active overlays', () => {
  assert.equal(initial.status, 'awaiting'); assert.equal(initial.activeConnections, 0);
  assert.equal(initial.revision, -1); assert.equal(JSON.parse(initial.json).cables.length, 10);
});
test('valid snapshot energizes expected six connections', () => {
  assert.equal(accepted.accepted, true); assert.equal(on.activeConnections, 6);
  assert.equal(on.status, 'synchronized'); assert.equal(on.revision, 0);
  assert.deepEqual(JSON.parse(on.json).cables.filter(c => c.energized).map(c => c.connectionId).sort(), [...normal.expectedEnergizedEdges].sort());
});
test('next full snapshot clears all connections', () => {
  const result = applyElectricalUpdate(on, off); assert.equal(result.accepted, true);
  assert.equal(result.session.activeConnections, 0); assert.equal(result.session.status, 'synchronized');
  assert(JSON.parse(result.session.json).cables.every(c => !c.energized && c.pulseSpeed === 0));
});
test('duplicate revision rejected', () => rejected(on, full, 'stale'));
test('out-of-order revision rejected', () => rejected(applyElectricalUpdate(on, off).session, full, 'stale'));
test('different model rejected', () => rejected(on, {...off, modelId: 'other'}, 'wrong-model'));
test('old subscription rejected', () => rejected(on, {...off, streamId: 'old'}, 'wrong-stream'));
test('unknown source rejected atomically', () => rejected(on, {...off, availableSources: ['not-found']}, 'invalid'));
test('unknown switch rejected atomically', () => rejected(on, {...off, closedSwitches: ['not-found']}, 'invalid'));
test('duplicate IDs rejected', () => rejected(on, {...off, availableSources: ['grid','grid']}, 'invalid'));
test('bad schema and partial snapshots rejected', () => {rejected(on, {...off, schemaVersion: 2}, 'invalid'); rejected(on, {modelId: network.modelId}, 'invalid');});
test('invalid revisions rejected', () => {for (const revision of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1, '1']) rejected(on, {...off, revision}, 'invalid');});
test('disconnect stops overlays without labelling an outage', () => {
  const lost = disconnectElectricalSync(on); assert.equal(lost.activeConnections, 0); assert.equal(lost.status, 'disconnected');
  rejected(lost, off, 'disconnected');
});
test('reconnect requires new stream, accepts revision reset', () => {
  const next = startElectricalSync(network, 'stream-b'); rejected(next, off, 'wrong-stream');
  assert.equal(applyElectricalUpdate(next, {...full, streamId: 'stream-b'}).session.activeConnections, 6);
});
test('all declared fixture presets preserve expected graph results', () => {
  let session = initial;
  for (const p of network.simulationPresets) {
    const r = applyElectricalUpdate(session, {...full, revision: session.revision+1, availableSources:p.availableSources, closedSwitches:p.closedSwitches});
    assert.equal(r.accepted,true); session = r.session;
    if (p.expectedEnergizedEdges) assert.deepEqual(JSON.parse(session.json).cables.filter(c=>c.energized).map(c=>c.connectionId).sort(), [...p.expectedEnergizedEdges].sort());
  }
});
test('1000 alternating full snapshots maintain current revision and state', () => {
  let session = initial;
  for(let revision=0; revision<1000;revision++) {
    const r=applyElectricalUpdate(session, {...(revision%2===0?full:off),revision});
    assert.equal(r.accepted,true); session=r.session;
    assert.equal(session.activeConnections,revision%2===0?6:0);
  }
  assert.equal(session.revision,999);
});
console.log(`${count}/${count} synchronization tests passed`);
