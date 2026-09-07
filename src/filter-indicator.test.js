const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const { JSDOM } = require("jsdom");

const ACTIVE_FILTER_COLOR = "rgb(255, 204, 0)";

test("Fast View keeps the active filter triangle visibly yellow across themes", () => {
  const css = fs.readFileSync("media/fast-view.css", "utf8");
  const dom = new JSDOM(`<!doctype html><html><head><style>
    :root { --vscode-notificationsWarningIcon-foreground: rgb(120, 120, 120); }
    ${css}
  </style></head><body>
    <script id="mte-data" type="application/json"></script>
    <select id="tableSelect"></select><span id="summary"></span>
    <div id="header"></div>
    <div id="viewport"><div id="spacer"></div><div id="rows"></div></div>
  </body></html>`, { runScripts: "outside-only", pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  const { document } = window;

  document.getElementById("mte-data").textContent = JSON.stringify({
    version: 1,
    updatedAt: Date.now(),
    tables: [{
      id: "table-1",
      signature: "test",
      title: "Test",
      headers: ["Symbol"],
      rows: [["LoadData"], ["WinMain"]]
    }]
  });
  window.acquireVsCodeApi = () => ({ getState: () => ({}), setState: () => {}, postMessage: () => {} });
  window.requestAnimationFrame = (callback) => callback();
  window.eval(fs.readFileSync("media/fast-view.js", "utf8"));

  applyFilter(window, ".filterButton", ".filterPopover", "Data");

  const button = document.querySelector(".filterButton.active");
  assert.ok(button, "the filtered column should expose its active state");
  assert.equal(window.getComputedStyle(button).color, ACTIVE_FILTER_COLOR);
});

test("Markdown preview keeps the active filter triangle visibly yellow across themes", () => {
  const css = fs.readFileSync("media/preview.css", "utf8");
  const dom = new JSDOM(`<!doctype html><html><head><style>
    :root { --vscode-notificationsWarningIcon-foreground: rgb(120, 120, 120); }
    ${css}
  </style></head><body class="markdown-body">
    <table class="mte-table">
      <thead><tr><th>Symbol</th></tr></thead>
      <tbody><tr><td>LoadData</td></tr><tr><td>WinMain</td></tr></tbody>
    </table>
  </body></html>`, { runScripts: "outside-only", pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  const { document } = window;

  window.requestAnimationFrame = (callback) => callback();
  window.eval("var sessionStorage = window.sessionStorage;\n" + fs.readFileSync("media/preview.js", "utf8"));
  document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));

  applyFilter(window, ".mte-filter-button", ".mte-filter-popover", "Data");

  const button = document.querySelector("th.mte-filtered .mte-filter-button");
  assert.ok(button, "the filtered column should expose its active state");
  assert.equal(window.getComputedStyle(button).color, ACTIVE_FILTER_COLOR);
});

function applyFilter(window, buttonSelector, popoverSelector, query) {
  const { document } = window;
  document.querySelector(buttonSelector).click();
  const popover = document.querySelector(popoverSelector);
  const search = popover.querySelector('input[type="search"]');
  search.value = query;
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  popover.querySelector('button[aria-label="Appliquer le filtre"]').click();
}
