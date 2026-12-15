// Fastest Nested JSON Flattener to Dotted CSV (Node 22, standard library only).
//
// Reads the one file in /input (a JSON array of objects), flattens nested
// plain objects into dotted column names, and writes the CSV table to
// /output/<id>.out: columns sorted in JavaScript's default string order,
// rows in input order, arrays as compact JSON, null/missing as empty,
// fields quoted only when they hold a comma, quote, LF or CR. Locally,
// MAKEFUN_INPUT_DIR and MAKEFUN_OUTPUT_DIR stand in for /input and /output.
//
// Design, shaped by the kit's own timings (JSON.parse shapes beat text and
// byte scanners by a wide margin; null-prototype objects as maps and
// writing in pieces was the fastest shape timed) and by local benchmarks
// on inputs shaped like the hidden tests:
//  - JSON.parse does the decoding natively; no scanner in JavaScript.
//  - Column paths live in a trie keyed by path segment, so a dotted name
//    is concatenated once per distinct path, not once per cell. A leaf
//    trie node caches its column index; a dotted key ("a.b") and the same
//    nested path merge through a null-prototype name-to-column map, which
//    also keeps keys like __proto__ and constructor safe.
//  - Cells are stored once, as flat parallel arrays of column index and
//    finished CSV field text (quoting decided while the value is in
//    hand), with a row-start offset per row. No per-row Map or object.
//    Array fields skip the general quote scan: JSON.stringify text holds
//    no literal LF or CR, and two or more items mean a comma is present.
//  - Output has two shapes. Dense tables reuse one cell array: drop the
//    row's fields in at their sorted ranks, let the native join build the
//    line, then clear just the touched slots. Wide sparse tables (many
//    more columns than fields per row) instead sort each row's few cells
//    by rank and join value pieces with prebuilt comma runs, so empty
//    columns cost no per-cell work at all.

import { closeSync, openSync, readdirSync, readFileSync, writeSync } from 'node:fs';

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const files = readdirSync(inputDir);
const name = files.find((f) => f.endsWith('.in')) ?? files[0];
const rows = JSON.parse(readFileSync(inputDir + '/' + name, 'utf8'));

const names = []; // column index -> dotted name, in discovery order
const colOfName = Object.create(null); // dotted name -> column index
const pairCol = []; // flat cells: column index per cell
const pairVal = []; // flat cells: finished CSV field text per cell
const rowStart = new Int32Array(rows.length + 1);

// A trie node is [childrenOrNull, columnIndexOrMinusOne, dottedName].
const root = [Object.create(null), -1, ''];

const NEEDS_QUOTE = /[,"\n\r]/;
function quote(s) {
  if (!NEEDS_QUOTE.test(s)) return s;
  // Most quoted fields hold no quote character; wrapping them directly
  // skips a replaceAll scan that would change nothing.
  return s.indexOf('"') < 0 ? '"' + s + '"' : '"' + s.replaceAll('"', '""') + '"';
}
function quoteArray(s, length) {
  if (s.indexOf('"') < 0) {
    return length >= 2 || s.indexOf(',') >= 0 ? '"' + s + '"' : s;
  }
  return '"' + s.replaceAll('"', '""') + '"';
}

function walk(obj, node) {
  const children = node[0];
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const v = obj[key];
    let child = children[key];
    if (child === undefined) {
      child = [null, -1, node[2] === '' ? key : node[2] + '.' + key];
      children[key] = child;
    }
    const t = typeof v;
    if (t === 'object' && v !== null && !Array.isArray(v)) {
      if (child[0] === null) child[0] = Object.create(null);
      walk(v, child);
      continue;
    }
    let col = child[1];
    if (col < 0) {
      col = colOfName[child[2]];
      if (col === undefined) {
        col = names.length;
        colOfName[child[2]] = col;
        names.push(child[2]);
      }
      child[1] = col;
    }
    pairCol.push(col);
    if (v === null) pairVal.push('');
    else if (t === 'string') pairVal.push(quote(v));
    else if (t === 'number') pairVal.push(String(v));
    else if (t === 'boolean') pairVal.push(v ? 'true' : 'false');
    else pairVal.push(quoteArray(JSON.stringify(v), v.length));
  }
}

for (let r = 0; r < rows.length; r++) {
  rowStart[r] = pairCol.length;
  walk(rows[r], root);
}
rowStart[rows.length] = pairCol.length;

const sorted = names.slice().sort();
const columns = sorted.length;
const rank = new Int32Array(names.length);
for (let i = 0; i < columns; i++) rank[colOfName[sorted[i]]] = i;
const header = sorted.map(quote).join(',');
const totalCells = rowStart[rows.length];

// Write in pieces, flushing a joined chunk at a time, so the whole
// output is never copied into one string first.
const fd = openSync(outputDir + '/' + name.replace(/\.in$/, '.out'), 'w');
let pieces = [header, '\n'];
function flush() {
  if (pieces.length > 8192) {
    writeSync(fd, pieces.join(''));
    pieces = [];
  }
}

if (rows.length > 0 && columns > 12 * (totalCells / rows.length)) {
  // Wide sparse table: sort each row's cells by rank, join with comma runs.
  for (let p = 0; p < totalCells; p++) pairCol[p] = rank[pairCol[p]];
  const commas = [''];
  for (let i = 1; i <= columns; i++) commas.push(commas[i - 1] + ',');
  for (let r = 0; r < rows.length; r++) {
    const a = rowStart[r];
    const b = rowStart[r + 1];
    for (let i = a + 1; i < b; i++) {
      const rc = pairCol[i];
      const rv = pairVal[i];
      let j = i - 1;
      while (j >= a && pairCol[j] > rc) {
        pairCol[j + 1] = pairCol[j];
        pairVal[j + 1] = pairVal[j];
        j--;
      }
      pairCol[j + 1] = rc;
      pairVal[j + 1] = rv;
    }
    let prev = -1;
    for (let p = a; p < b; p++) {
      const rc = pairCol[p];
      pieces.push(commas[prev < 0 ? rc : rc - prev], pairVal[p]);
      prev = rc;
    }
    pieces.push(prev < 0 ? commas[columns > 0 ? columns - 1 : 0] : commas[columns - 1 - prev], '\n');
    flush();
  }
} else {
  const cells = new Array(columns).fill('');
  for (let r = 0; r < rows.length; r++) {
    const end = rowStart[r + 1];
    for (let p = rowStart[r]; p < end; p++) cells[rank[pairCol[p]]] = pairVal[p];
    pieces.push(cells.join(','), '\n');
    for (let p = rowStart[r]; p < end; p++) cells[rank[pairCol[p]]] = '';
    flush();
  }
}
writeSync(fd, pieces.join(''));
closeSync(fd);
