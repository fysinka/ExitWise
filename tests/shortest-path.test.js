const assert = require('node:assert/strict');
const test = require('node:test');
const { shortestPath } = require('../src/simulation-engine');

test('weighted route reconstruction returns forward steps and skips blocked exits', () => {
  const edges = [
    { a: 'start', b: 'door', distance: 4, speedFactor: 0.5 },
    { a: 'door', b: 'exit', distance: 2, speedFactor: 1 },
    { a: 'start', b: 'blocked', distance: 1, speedFactor: 1, blocked: true }
  ];
  const model = {
    nodes: new Map(['start', 'door', 'exit', 'blocked'].map(id => [id, {}])),
    adjacency: new Map([['start', [0, 2]], ['door', [0, 1]], ['exit', [1]], ['blocked', [2]]]),
    edges,
    walkSpeed: 2
  };
  const result = shortestPath(model, 'start', ['blocked', 'exit']);
  assert.deepEqual(result.path, ['start', 'door', 'exit']);
  assert.deepEqual(result.steps, [
    { from: 'start', to: 'door', edge: edges[0] },
    { from: 'door', to: 'exit', edge: edges[1] }
  ]);
  assert.equal(result.distance, 6);
  assert.equal(result.travelTime, 5);
  assert.equal(result.cost, 10);
  assert.equal(shortestPath(model, 'start', ['blocked']), null);
});
