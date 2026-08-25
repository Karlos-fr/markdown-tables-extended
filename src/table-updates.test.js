"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { diffTableSets, getTableMetadata, getTablePayload, prepareTables } = require("./table-updates");

function table(startLine, headers, rows) {
  return {
    title: "Table line " + startLine,
    startLine,
    endLine: startLine + rows.length + 1,
    headers,
    alignments: headers.map(() => null),
    rows
  };
}

test("keeps an id when text is inserted before a table", () => {
  const previous = prepareTables([table(2, ["A", "B"], [["1", "2"]])]);
  const next = prepareTables([table(12, ["A", "B"], [["1", "2"]])], previous);

  assert.equal(next[0].id, previous[0].id);
});

test("does not exchange ids for tables with equal headers", () => {
  const previous = prepareTables([
    table(2, ["A", "B"], [["first", "1"]]),
    table(10, ["A", "B"], [["second", "2"]])
  ]);
  const next = prepareTables([
    table(3, ["A", "B"], [["first", "updated"]]),
    table(11, ["A", "B"], [["second", "2"]])
  ], previous);

  assert.equal(next[0].id, previous[0].id);
  assert.equal(next[1].id, previous[1].id);
});

test("reports only changed and removed tables", () => {
  const previous = prepareTables([
    table(2, ["A"], [["one"]]),
    table(8, ["B"], [["two"]])
  ]);
  const next = prepareTables([
    table(2, ["A"], [["changed"]])
  ], previous);
  const diff = diffTableSets(previous, next);

  assert.deepEqual(diff.changedTables.map((entry) => entry.id), [previous[0].id]);
  assert.deepEqual(diff.removedIds, [previous[1].id]);
  assert.equal(diff.hasChanges, true);
});

test("detects no changes for an identical table set", () => {
  const previous = prepareTables([table(2, ["A"], [["one"]])]);
  const next = prepareTables([table(2, ["A"], [["one"]])], previous);

  assert.equal(diffTableSets(previous, next).hasChanges, false);
});

test("reports a line shift as metadata without retransmitting rows", () => {
  const previous = prepareTables([table(2, ["A"], [["one"]])]);
  const next = prepareTables([table(12, ["A"], [["one"]])], previous);
  const diff = diffTableSets(previous, next);

  assert.equal(diff.metadataChanged, true);
  assert.deepEqual(diff.changedTables, []);
});

test("keeps internal descriptors out of webview payloads", () => {
  const prepared = prepareTables([table(2, ["A"], [["one"]])])[0];

  assert.deepEqual(Object.keys(getTableMetadata(prepared)).sort(), [
    "alignments", "headers", "id", "signature", "startLine", "title"
  ]);
  assert.deepEqual(getTablePayload(prepared).rows, [["one"]]);
});
