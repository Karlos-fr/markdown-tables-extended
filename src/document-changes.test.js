"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { applyMetadataOnlyChange } = require("./document-changes");

const source = ["intro", "", "A | B", "--- | ---", "1 | 2", "", "end"].join("\n");
const table = { title: "Table line 3", startLine: 3, endLine: 5 };

function event(version, text, change) {
  return {
    document: { version, getText: () => text },
    contentChanges: [change]
  };
}

test("keeps table data untouched for an ordinary edit outside tables", () => {
  const result = applyMetadataOnlyChange(
    { documentVersion: 1, lastText: source, tables: [table] },
    event(2, source.replace("intro", "introduction"), {
      rangeOffset: 0,
      rangeLength: 5,
      range: { start: { line: 0 }, end: { line: 0 } },
      text: "introduction"
    })
  );

  assert.equal(result.tables[0], table);
});

test("shifts metadata when lines are inserted before a table", () => {
  const result = applyMetadataOnlyChange(
    { documentVersion: 1, lastText: source, tables: [table] },
    event(2, "new\n" + source, {
      rangeOffset: 0,
      rangeLength: 0,
      range: { start: { line: 0 }, end: { line: 0 } },
      text: "new\n"
    })
  );

  assert.equal(result.tables[0].startLine, 4);
  assert.equal(result.tables[0].endLine, 6);
});

test("requires a full parse for table and Markdown syntax changes", () => {
  const tableEdit = applyMetadataOnlyChange(
    { documentVersion: 1, lastText: source, tables: [table] },
    event(2, source, {
      rangeOffset: source.indexOf("1 | 2"),
      rangeLength: 1,
      range: { start: { line: 4 }, end: { line: 4 } },
      text: "9"
    })
  );
  const syntaxEdit = applyMetadataOnlyChange(
    { documentVersion: 1, lastText: source, tables: [table] },
    event(2, source, {
      rangeOffset: 0,
      rangeLength: 0,
      range: { start: { line: 0 }, end: { line: 0 } },
      text: "```"
    })
  );

  assert.equal(tableEdit, undefined);
  assert.equal(syntaxEdit, undefined);
});
