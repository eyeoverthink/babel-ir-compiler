// Zero-dependency Lexer -> Recursive-Descent Parser -> AST -> Multi-target IEEE-754 double Compiler.
// Fixes Babel-Transmuter-Repl-Live bugs:
//   1. Standard precedence: ^ binds tighter than unary - (-2^2 == -4, (-2)^2 == 4, 2^3^2 == 512)
//   2. Unified IEEE-754 double semantics across evaluator, C99 emission, and stack bytecode VM
//   3. Supports decimal ints, floats (3.14), hex literals (0x20), and fails closed on empty input

export function tokenize(source) {
  const s = String(source ?? '');
  const tokens = [];
  let i = 0;

  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }

    if (ch === '0' && (s[i + 1] === 'x' || s[i + 1] === 'X')) {
      const start = i;
      i += 2;
      let hex = '';
      while (i < s.length && /[0-9a-fA-F]/.test(s[i])) hex += s[i++];
      if (!hex) throw new SyntaxError(`Lexer Error: Invalid hex literal at position ${start}`);
      tokens.push({ type: 'NUMBER', value: Number.parseInt(hex, 16), pos: start });
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(s[i + 1] || ''))) {
      const start = i;
      let numStr = '';
      let seenDot = false;
      while (i < s.length && (/[0-9]/.test(s[i]) || (s[i] === '.' && !seenDot))) {
        if (s[i] === '.') seenDot = true;
        numStr += s[i++];
      }
      if (s[i] === '.') throw new SyntaxError(`Lexer Error: Unexpected '.' at position ${i}`);
      const val = Number(numStr);
      if (!Number.isFinite(val)) throw new SyntaxError(`Lexer Error: Invalid number '${numStr}' at position ${start}`);
      tokens.push({ type: 'NUMBER', value: val, pos: start });
      continue;
    }

    const sym = { '+': 'PLUS', '-': 'MINUS', '*': 'STAR', '/': 'SLASH', '^': 'CARET', '(': 'LPAREN', ')': 'RPAREN' }[ch];
    if (sym) {
      tokens.push({ type: sym, value: ch, pos: i++ });
      continue;
    }
    throw new SyntaxError(`Lexer Error: Invalid character '${ch}' at position ${i}`);
  }
  tokens.push({ type: 'EOF', value: null, pos: s.length });
  return tokens;
}

export function parseTokens(tokens) {
  let idx = 0;
  const peek = () => tokens[idx];
  const consume = () => tokens[idx++];

  function parseAdditive() {
    let node = parseMultiplicative();
    while (peek().type === 'PLUS' || peek().type === 'MINUS') {
      const op = consume().value;
      node = { kind: 'Binary', op, left: node, right: parseMultiplicative() };
    }
    return node;
  }

  function parseMultiplicative() {
    let node = parseUnary();
    while (peek().type === 'STAR' || peek().type === 'SLASH') {
      const op = consume().value;
      node = { kind: 'Binary', op, left: node, right: parseUnary() };
    }
    return node;
  }

  // Standard mathematical precedence: unary +/- binds looser than exponentiation ^ (-2^2 == -(2^2) = -4).
  function parseUnary() {
    if (peek().type === 'PLUS') {
      consume();
      return parseUnary();
    }
    if (peek().type === 'MINUS') {
      consume();
      return { kind: 'UnaryNeg', arg: parseUnary() };
    }
    return parsePower();
  }

  // Exponentiation ^ is right-associative (2^3^2 == 2^(3^2) = 512).
  function parsePower() {
    const base = parsePrimary();
    if (peek().type === 'CARET') {
      consume();
      return { kind: 'Binary', op: '^', left: base, right: parseUnary() };
    }
    return base;
  }

  function parsePrimary() {
    const t = peek();
    if (t.type === 'NUMBER') {
      consume();
      return { kind: 'Literal', value: t.value };
    }
    if (t.type === 'LPAREN') {
      consume();
      const inner = parseAdditive();
      if (peek().type !== 'RPAREN') {
        throw new SyntaxError(`Parser Error: Expected ')' at position ${peek().pos}`);
      }
      consume();
      return inner;
    }
    if (t.type === 'EOF') throw new SyntaxError('Parser Error: Empty or incomplete expression');
    throw new SyntaxError(`Parser Error: Unexpected token ${t.type} at position ${t.pos}`);
  }

  const ast = parseAdditive();
  if (peek().type !== 'EOF') {
    throw new SyntaxError(`Parser Error: Unexpected trailing token ${peek().type} at position ${peek().pos}`);
  }
  return ast;
}

export function evalAst(node) {
  switch (node.kind) {
    case 'Literal': return node.value;
    case 'UnaryNeg': return -evalAst(node.arg);
    case 'Binary': {
      const l = evalAst(node.left);
      const r = evalAst(node.right);
      switch (node.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/':
          if (r === 0) throw new RangeError('Eval Error: Division by zero');
          return l / r;
        case '^': return Math.pow(l, r);
        default: throw new Error(`Unknown op: ${node.op}`);
      }
    }
    default: throw new Error(`Unknown AST node: ${node.kind}`);
  }
}

export function emitC99(node) {
  const fmt = (n) => (Number.isInteger(n) ? `${n}.0` : String(n));
  switch (node.kind) {
    case 'Literal': return fmt(node.value);
    case 'UnaryNeg': return `(-${emitC99(node.arg)})`;
    case 'Binary':
      if (node.op === '^') return `pow(${emitC99(node.left)}, ${emitC99(node.right)})`;
      return `(${emitC99(node.left)} ${node.op} ${emitC99(node.right)})`;
    default: throw new Error(`Unknown AST node: ${node.kind}`);
  }
}

export function emitStackBytecode(ast) {
  const instrs = [];
  function walk(node) {
    if (node.kind === 'Literal') { instrs.push({ op: 'PUSH_F64', arg: node.value }); return; }
    if (node.kind === 'UnaryNeg') { walk(node.arg); instrs.push({ op: 'NEG' }); return; }
    if (node.kind === 'Binary') {
      walk(node.left);
      walk(node.right);
      const map = { '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '^': 'POW' };
      instrs.push({ op: map[node.op] });
      return;
    }
    throw new Error(`Unknown AST node: ${node.kind}`);
  }
  walk(ast);
  instrs.push({ op: 'HALT' });
  return instrs;
}

export function runStackVm(instrs) {
  const stack = [];
  for (const ins of instrs) {
    switch (ins.op) {
      case 'PUSH_F64': stack.push(ins.arg); break;
      case 'NEG': stack.push(-stack.pop()); break;
      case 'ADD': { const b = stack.pop(), a = stack.pop(); stack.push(a + b); break; }
      case 'SUB': { const b = stack.pop(), a = stack.pop(); stack.push(a - b); break; }
      case 'MUL': { const b = stack.pop(), a = stack.pop(); stack.push(a * b); break; }
      case 'DIV': {
        const b = stack.pop(), a = stack.pop();
        if (b === 0) throw new RangeError('VM Error: Division by zero');
        stack.push(a / b);
        break;
      }
      case 'POW': { const b = stack.pop(), a = stack.pop(); stack.push(Math.pow(a, b)); break; }
      case 'HALT':
        if (stack.length !== 1) throw new Error(`VM stack invariant violated (size=${stack.length})`);
        return stack[0];
      default: throw new Error(`Unknown VM opcode: ${ins.op}`);
    }
  }
  throw new Error('VM Error: Missing HALT instruction');
}

export function compileArithmetic(source) {
  try {
    const tokens = tokenize(source);
    const ast = parseTokens(tokens);
    const value = evalAst(ast);
    const c99 = `double result = ${emitC99(ast)};`;
    const bytecode = emitStackBytecode(ast);
    const vmValue = runStackVm(bytecode);
    return { ok: true, tokens, ast, value, c99, bytecode, vmValue };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
