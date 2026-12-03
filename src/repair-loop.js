// Deterministic Compile -> Execute -> Differential Test-Oracle Repair Loop.
// Replaces non-mathematical Weyl frac(v * phi) >= 0.618 guards with empirical verification.

import { compileArithmetic } from './arith-compiler.js';

/**
 * Evaluate candidate code against deterministic differential test cases (JS AST vs Stack VM vs oracle).
 */
export function verifyAgainstOracle(source, testCases = []) {
  const compiled = compileArithmetic(source);
  if (!compiled.ok) return { ok: false, stage: 'compile', error: compiled.error };
  if (Math.abs(compiled.value - compiled.vmValue) > 1e-12) {
    return { ok: false, stage: 'vm_parity', error: `AST (${compiled.value}) != VM (${compiled.vmValue})` };
  }

  for (let i = 0; i < testCases.length; i++) {
    const tc = testCases[i];
    const tol = tc.tolerance ?? 1e-9;
    const expr = tc.source || source;
    const r = compileArithmetic(expr);
    if (!r.ok) return { ok: false, stage: `testcase_${i}`, error: r.error };
    if (Math.abs(r.value - tc.expected) > tol) {
      return {
        ok: false,
        stage: `testcase_${i}`,
        error: `Expected ${tc.expected}, got ${r.value} for "${expr}"`,
      };
    }
  }
  return { ok: true, compiled };
}

/**
 * Iteratively repair a candidate expression using an external/synthesized repair callback
 * until 100% of oracle assertions pass, or fail closed at maxRetries.
 */
export function runRepairLoop({ initialSource, expected, testCases = [], repairFn, maxRetries = 5 } = {}) {
  const effectiveCases = testCases.length > 0 ? testCases : [{ expected }];
  let current = String(initialSource ?? '');
  const history = [];

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const check = verifyAgainstOracle(current, effectiveCases);
    history.push({
      attempt,
      source: current,
      ok: check.ok,
      error: check.error || null,
    });
    if (check.ok) {
      return {
        ok: true,
        attempts: attempt + 1,
        finalSource: current,
        value: check.compiled.value,
        c99: check.compiled.c99,
        history,
      };
    }
    if (attempt === maxRetries || typeof repairFn !== 'function') break;
    current = String(repairFn(current, check.error, attempt));
  }

  return {
    ok: false,
    attempts: history.length,
    finalSource: current,
    reason: 'Exceeded maxRetries without passing deterministic test oracle',
    history,
  };
}
