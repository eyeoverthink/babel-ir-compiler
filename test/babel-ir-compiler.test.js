import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileArithmetic,
  decodeKnowledgeGraph,
  emitPolyglotManifest,
  encodeKnowledgeGraph,
  runRepairLoop,
} from '../src/index.js';

test('compileArithmetic enforces standard precedence (-2^2 == -4), IEEE-754 double parity, hex/floats, and fails closed on empty input', () => {
  const cases = [
    ['-2^2', -4],
    ['(-2)^2', 4],
    ['2^3^2', 512],
    ['2^-2', 0.25],
    ['0x20 + 1', 33],
    ['3.14 * 2', 6.28],
    ['100 / 10 / 2', 5],
    ['-7 / 2', -3.5],
  ];

  for (const [expr, expected] of cases) {
    const res = compileArithmetic(expr);
    assert.equal(res.ok, true, `Failed on "${expr}": ${res.error}`);
    assert.ok(Math.abs(res.value - expected) < 1e-12, `${expr} expected ${expected}, got ${res.value}`);
    assert.equal(res.vmValue, res.value, `AST vs Stack VM mismatch on ${expr}`);
    assert.ok(res.c99.startsWith('double result = '));
  }

  assert.equal(compileArithmetic('').ok, false);
  assert.equal(compileArithmetic('   ').ok, false);
  assert.equal(compileArithmetic('10 / 0').ok, false);
  assert.equal(compileArithmetic('(2 + 3').ok, false);
});

test('encodeKnowledgeGraph & decodeKnowledgeGraph round-trip UTF-8 & 0x20/0xFF payloads without framing collisions', () => {
  const graph = {
    entities: [
      { name: 'Node A \u0020 0x20 \u00FF', kind: 'service' },
      { name: 'Gateway ☃', kind: 'proxy' },
    ],
    relations: [
      { src: 'Node A \u0020 0x20 \u00FF', rel: 'CALLS_VIA_0x20', dst: 'Gateway ☃' },
    ],
  };

  const bytes = encodeKnowledgeGraph(graph);
  const decoded = decodeKnowledgeGraph(bytes);
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.entities, graph.entities);
  assert.deepEqual(decoded.relations, graph.relations);

  const manifests = emitPolyglotManifest(decoded);
  assert.ok(manifests.js.includes('export const GRAPH'));
  assert.ok(manifests.python.includes('RELATIONS ='));
  assert.ok(manifests.c99.includes('#define GRAPH_RELATION_COUNT 1'));

  // Truncated frame must fail closed
  assert.equal(decodeKnowledgeGraph(bytes.subarray(0, bytes.length - 4)).ok, false);

  // Unknown opcode must fail closed
  const badOp = new Uint8Array(bytes);
  badOp[0] = 0x7e;
  assert.equal(decodeKnowledgeGraph(badOp).ok, false);
});

test('runRepairLoop repairs broken syntax/precedence into verified oracle pass and fails closed when exhausted', () => {
  const fixed = runRepairLoop({
    initialSource: '(-2^2',
    expected: -4,
    repairFn: (cur, err, attempt) => {
      if (attempt === 0 && cur.startsWith('(')) return cur.slice(1);
      return cur;
    },
    maxRetries: 3,
  });
  assert.equal(fixed.ok, true);
  assert.equal(fixed.finalSource, '-2^2');
  assert.equal(fixed.value, -4);
  assert.equal(fixed.attempts, 2);

  const exhausted = runRepairLoop({
    initialSource: '10 / 0',
    expected: 5,
    repairFn: () => '2 + 2',
    maxRetries: 2,
  });
  assert.equal(exhausted.ok, false);
  assert.equal(exhausted.attempts, 3);
});
