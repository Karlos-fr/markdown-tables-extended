"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { serializeWebviewPayload } = require("./webview-payload");

test("preserves cell text while making script terminators inert", () => {
  const value = {
    cells: ["A & B", "<strong>value</strong>", "</script><script>alert(1)</script>"]
  };
  const serialized = serializeWebviewPayload(value);

  assert.equal(serialized.includes("</script>"), false);
  assert.deepEqual(JSON.parse(serialized), value);
});

test("escapes JavaScript line separators without changing their values", () => {
  const value = { cell: "left\u2028middle\u2029right" };
  const serialized = serializeWebviewPayload(value);

  assert.equal(serialized.includes("\\u2028"), true);
  assert.equal(serialized.includes("\\u2029"), true);
  assert.deepEqual(JSON.parse(serialized), value);
});
