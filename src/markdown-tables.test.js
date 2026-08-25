"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { extractMarkdownTables, parseMarkdownRow } = require("./markdown-tables");

test("extracts standard tables and separator alignments", () => {
  const tables = extractMarkdownTables([
    "| Name | Score | Status |",
    "| :--- | ---: | :---: |",
    "| Ada | 42 | ready |"
  ].join("\n"));

  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0].headers, ["Name", "Score", "Status"]);
  assert.deepEqual(tables[0].alignments, ["left", "right", "center"]);
  assert.deepEqual(tables[0].rows, [["Ada", "42", "ready"]]);
});

test("keeps escaped pipes, code pipes, and unrelated backslashes", () => {
  const row = parseMarkdownRow("| a\\|b | `x|y` | C:\\temp | even\\\\|split |");

  assert.deepEqual(row.cells, ["a|b", "`x|y`", "C:\\temp", "even\\", "split"]);
});

test("ignores fenced and indented code tables", () => {
  const tables = extractMarkdownTables([
    "```md",
    "| fake | table |",
    "| --- | --- |",
    "| no | no |",
    "```",
    "",
    "    | fake | table |",
    "    | --- | --- |",
    "",
    "| real | table |",
    "| --- | --- |",
    "| yes | yes |"
  ].join("\n"));

  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0].headers, ["real", "table"]);
});

test("uses separator width for missing and extra cells", () => {
  const tables = extractMarkdownTables([
    "A | B",
    "--- | --- | ---",
    "one | two",
    "1 | 2 | 3 | ignored"
  ].join("\n"));

  assert.deepEqual(tables[0].headers, ["A", "B", ""]);
  assert.deepEqual(tables[0].rows, [
    ["one", "two", ""],
    ["1", "2", "3"]
  ]);
});

test("extracts multiple tables separated by text", () => {
  const tables = extractMarkdownTables([
    "A | B",
    "--- | ---",
    "1 | 2",
    "",
    "paragraph",
    "",
    "C | D",
    "--- | ---",
    "3 | 4"
  ].join("\n"));

  assert.equal(tables.length, 2);
  assert.deepEqual(tables.map((table) => table.startLine), [1, 7]);
});
