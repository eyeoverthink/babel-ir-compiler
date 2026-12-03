export {
  tokenize,
  parseTokens,
  evalAst,
  emitC99,
  emitStackBytecode,
  runStackVm,
  compileArithmetic,
} from './arith-compiler.js';

export {
  OP_ENTITY,
  OP_RELATION,
  OP_HALT,
  encodeKnowledgeGraph,
  decodeKnowledgeGraph,
  emitPolyglotManifest,
} from './binary-ir.js';

export {
  verifyAgainstOracle,
  runRepairLoop,
} from './repair-loop.js';
