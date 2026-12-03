// Explicit-length Knowledge Graph Binary IR Encoder/Decoder & Polyglot Manifest Emitter.
// Frame format: [opcode: u8][payloadLen: u16 BE][payload bytes...], terminated by 0xFF [len=0].
// Fixes unframed delimiter collision bugs on arbitrary UTF-8 or 0x20 / 0xFF embedded bytes.

const te = new TextEncoder();
const td = new TextDecoder('utf-8', { fatal: true });

export const OP_ENTITY = 0x10;
export const OP_RELATION = 0x20;
export const OP_HALT = 0xff;

function encodeLenPrefixedStrings(parts) {
  const encodedParts = parts.map((p) => te.encode(String(p)));
  const totalBytes = encodedParts.reduce((acc, b) => acc + 2 + b.length, 0);
  if (totalBytes > 0xffff) throw new RangeError('Record payload exceeds 64 KB frame limit');
  const buf = new Uint8Array(totalBytes);
  const view = new DataView(buf.buffer);
  let off = 0;
  for (const b of encodedParts) {
    view.setUint16(off, b.length, false);
    off += 2;
    buf.set(b, off);
    off += b.length;
  }
  return buf;
}

function decodeLenPrefixedStrings(payload, expectedCount) {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  let off = 0;
  const out = [];
  for (let i = 0; i < expectedCount; i++) {
    if (off + 2 > payload.byteLength) throw new Error('Truncated string length header');
    const len = view.getUint16(off, false);
    off += 2;
    if (off + len > payload.byteLength) throw new Error('Truncated UTF-8 string payload');
    out.push(td.decode(payload.subarray(off, off + len)));
    off += len;
  }
  if (off !== payload.byteLength) throw new Error('Unexpected trailing bytes inside frame');
  return out;
}

export function encodeKnowledgeGraph({ entities = [], relations = [] } = {}) {
  const frames = [];
  for (const e of entities) {
    const payload = encodeLenPrefixedStrings([e.name, e.kind || 'entity']);
    const frame = new Uint8Array(3 + payload.length);
    frame[0] = OP_ENTITY;
    new DataView(frame.buffer).setUint16(1, payload.length, false);
    frame.set(payload, 3);
    frames.push(frame);
  }
  for (const r of relations) {
    const payload = encodeLenPrefixedStrings([r.src, r.rel, r.dst]);
    const frame = new Uint8Array(3 + payload.length);
    frame[0] = OP_RELATION;
    new DataView(frame.buffer).setUint16(1, payload.length, false);
    frame.set(payload, 3);
    frames.push(frame);
  }
  frames.push(new Uint8Array([OP_HALT, 0x00, 0x00]));

  const total = frames.reduce((acc, f) => acc + f.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const f of frames) {
    out.set(f, pos);
    pos += f.length;
  }
  return out;
}

export function decodeKnowledgeGraph(bytes) {
  if (!(bytes instanceof Uint8Array)) return { ok: false, error: 'Input must be a Uint8Array' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entities = [];
  const relations = [];
  let off = 0;
  let halted = false;

  try {
    while (off < bytes.byteLength) {
      if (off + 3 > bytes.byteLength) return { ok: false, error: 'Truncated frame header' };
      const op = bytes[off];
      const len = view.getUint16(off + 1, false);
      off += 3;
      if (off + len > bytes.byteLength) return { ok: false, error: 'Truncated frame payload' };
      const payload = bytes.subarray(off, off + len);
      off += len;

      if (op === OP_ENTITY) {
        const [name, kind] = decodeLenPrefixedStrings(payload, 2);
        entities.push({ name, kind });
      } else if (op === OP_RELATION) {
        const [src, rel, dst] = decodeLenPrefixedStrings(payload, 3);
        relations.push({ src, rel, dst });
      } else if (op === OP_HALT) {
        if (len !== 0) return { ok: false, error: 'OP_HALT must have zero payload length' };
        halted = true;
        break;
      } else {
        return { ok: false, error: `Unknown IR opcode 0x${op.toString(16)}` };
      }
    }
    if (!halted) return { ok: false, error: 'Missing required OP_HALT (0xFF) frame' };
    if (off !== bytes.byteLength) return { ok: false, error: 'Trailing bytes after OP_HALT' };
    return { ok: true, entities, relations };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export function emitPolyglotManifest(graph) {
  const esc = (s) => JSON.stringify(String(s));
  const js = `export const GRAPH = ${JSON.stringify({ entities: graph.entities, relations: graph.relations }, null, 2)};`;
  const python = [
    `ENTITIES = [${graph.entities.map((e) => `(${esc(e.name)}, ${esc(e.kind)})`).join(', ')}]`,
    `RELATIONS = [${graph.relations.map((r) => `(${esc(r.src)}, ${esc(r.rel)}, ${esc(r.dst)})`).join(', ')}]`,
  ].join('\n');
  const c99 = [
    `#define GRAPH_ENTITY_COUNT ${graph.entities.length}`,
    `#define GRAPH_RELATION_COUNT ${graph.relations.length}`,
  ].join('\n');
  return { js, python, c99 };
}
