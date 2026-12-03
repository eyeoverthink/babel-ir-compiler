# Babel IR Compiler (`v1.0.0`)

**Zero-dependency IEEE-754 arithmetic expression compiler, explicit-length binary knowledge-graph IR encoder/decoder, and differential test-oracle repair loop.**

Upgrades `module-compiler-repair` from `YELLOW` to verified **`GREEN`** by resolving three defects in earlier prototypes:
1. **Standard Mathematical Precedence & Unified IEEE-754 `double` Targets:** `-2^2 = -4` (`^` binds tighter than unary `-`), right-associative `2^3^2 = 512`, `0x20` hex + float literals, fail-closed empty input handling, and identical double-precision evaluation across AST evaluator, emitted C99, and the stack bytecode VM.
2. **Explicit-Length Binary Knowledge-Graph IR (`src/binary-ir.js`):** Replaces unframed `0x20` delimiters with length-prefixed `[opcode: u8][payloadLen: u16 BE][payload...]` frames terminated by `0xFF HALT`, preventing delimiter collisions on UTF-8/arbitrary bytes.
3. **Deterministic Test-Oracle Repair Loop (`src/repair-loop.js`):** Replaces the probabilistic `PhiResonance` heuristic with compile -> stack-VM differential parity -> unit-test oracle verification.

## Quick Start

```bash
npm test
```
