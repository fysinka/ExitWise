const assert = require('node:assert/strict');
const test = require('node:test');
const Engine = require('../src/simulation-engine');
const Sim = require('../src/simulation-runner');

function simulate(width) {
  const project = {
    format: 'evacuation-simulator',
    settings: {
      scenario: 'fire',
      pxPerMeter: 25,
      walkSpeed: 1.25,
      specificFlow: 1.3,
      populationProfiles: { children: 0, older: 0, limited: 0 }
    },
    floors: [{
      id: 'floor',
      items: [
        { id: 'hall', type: 'corridor', x: 100, y: 100, w: 300, h: 100 },
        { id: 'group', type: 'people', x: 370, y: 150, count: 1000 },
        { id: 'exit', type: 'exit', x: 400, y: 150, width }
      ]
    }]
  };
  const model = Engine.buildModel(project);
  const simulation = Sim.createSimulation(model, { preMovement: 0 });
  let state;
  for (let step = 0; step < 48; step += 1) state = simulation.advance(0.25);
  return state;
}

test('a narrow exit queues more of 1000 occupants than a wide exit', context => {
  context.mock.method(Math, 'random', () => 0.5);
  const narrow = simulate(0.5);
  const wide = simulate(3);
  for (const state of [narrow, wide]) {
    assert.equal(state.total, 1000);
    assert.equal(Object.values(state.counts).reduce((sum, count) => sum + count, 0), state.total);
    assert.equal(state.noRoute, 0);
  }
  assert.ok(narrow.safe > 0);
  assert.ok(wide.safe > narrow.safe);
  assert.ok(narrow.counts.queued > wide.counts.queued);
});
