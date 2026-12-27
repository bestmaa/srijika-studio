import { performance } from 'node:perf_hooks';

const samples = Array.from({ length: 21 }, (_, i) => {
  const start = performance.now();
  const values = Array.from({ length: 500 }, (_, id) => (id * 37 + i) % 1000);
  const prices = values.filter((amount) => amount >= 250).sort((a, b) => a - b);
  const durationMs = performance.now() - start;
  if (!prices.length || prices[0]! < 250) throw Error('Invalid prices');
  return { operation: 'prices.filter', phase: i ? 'warm' : 'cold', durationMs };
});
console.log(JSON.stringify({ version: 1, target: 'typescript', samples }));
