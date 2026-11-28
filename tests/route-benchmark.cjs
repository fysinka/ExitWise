const { performance } = require('node:perf_hooks');
const { shortestPath } = require('../src/simulation-engine');
const assert = require('node:assert/strict');

const size = 30000;
const nodes = new Map();
const adjacency = new Map();
const edges = [];
for (let index = 0; index < size; index += 1) {
  nodes.set(index, {});
  const adjacent = [];
  if (index > 0) adjacent.push(index - 1);
  if (index + 1 < size) {
    adjacent.push(index);
    edges.push({ a: index, b: index + 1, distance: 1, speedFactor: 1 });
  }
  adjacency.set(index, adjacent);
}
const model = { nodes, adjacency, edges, walkSpeed: 1 };
const samples = [];
for (let sample = 0; sample < 11; sample += 1) {
  const started = performance.now();
  const result = shortestPath(model, 0, [size - 1]);
  const elapsed = performance.now() - started;
  assert.equal(result.steps.length, size - 1);
  assert.equal(result.distance, size - 1);
  assert.equal(result.travelTime, size - 1);
  if (sample > 0) samples.push(elapsed);
}
samples.sort((a, b) => a - b);
console.log(JSON.stringify({ nodes: size, medianMs: +((samples[4] + samples[5]) / 2).toFixed(2) }));
