# Fastest Nested JSON Flattener to Dotted CSV

[![make.fun](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/kansudo/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/kansudo/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

Entry for the [make.fun bounty](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce):
read a JSON array of objects from `/input/<id>.in`, flatten nested plain
objects into dotted column names, and write the CSV table to
`/output/<id>.out` — columns sorted in JavaScript's default string order,
rows in input order, arrays as compact JSON, null and missing fields as
empty cells, and fields quoted only when they hold a comma, a quote, an LF
or a CR. Node 22, standard library only: `main.ts` loads `main.mjs`.

## Method

The kit's own timings show `JSON.parse` shapes beating text and byte
scanners by a wide margin, so decoding stays native and the work is in
avoiding per-cell overhead around it:

- **Path trie** — column paths are cached in a trie keyed by path
  segment, so each dotted name is concatenated once per distinct path,
  not once per cell. A leaf node caches its column index, and a dotted
  key (`a.b`) merges with the same nested path through a
  null-prototype name-to-column map (which also keeps `__proto__` and
  `constructor` keys safe).
- **Flat cell storage** — cells are stored once as parallel arrays of
  column index and finished CSV field text, with a row-start offset per
  row. No per-row `Map` or object. Quoting is decided while the value is
  in hand; array fields skip the general scan because `JSON.stringify`
  text holds no literal LF or CR and two or more items mean a comma.
- **Two output shapes** — dense tables reuse one cell array, drop each
  row's fields in at their sorted ranks, and let the native join build
  the line, clearing only the touched slots. Wide sparse tables sort
  each row's few cells by rank and join value pieces with prebuilt comma
  runs, so hundreds of empty columns cost no per-cell work.

Verified byte-for-byte against all five public examples (including the
0.8 MB practice test) and against a straightforward oracle on 300
randomized inputs covering dotted keys, `__proto__`, quoting, empty
objects, nested arrays and wide sparse shapes. On synthetic inputs
shaped like the ten hidden tests plus the practice test, it runs roughly
1.7x faster than the kit's reference shape (recursive walk into a `Map`
per row) measured in-process.
