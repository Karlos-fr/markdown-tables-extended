"use strict";

function extractMarkdownTables(text) {
  const lines = text.split(/\r?\n/);
  const tables = [];
  let fence = null;
  let index = 0;

  while (index < lines.length - 1) {
    const fenceMarker = getFenceMarker(lines[index]);
    if (fence) {
      if (isClosingFence(fenceMarker, fence)) {
        fence = null;
      }
      index += 1;
      continue;
    }
    if (fenceMarker) {
      fence = fenceMarker;
      index += 1;
      continue;
    }
    if (isIndentedCode(lines[index])) {
      index += 1;
      continue;
    }

    const header = parseMarkdownRow(lines[index]);
    const separator = parseSeparatorRow(lines[index + 1]);
    if (!header.hasDelimiter || !separator) {
      index += 1;
      continue;
    }

    const columnCount = separator.alignments.length;
    const startLine = index + 1;
    const rows = [];
    index += 2;

    while (index < lines.length) {
      if (getFenceMarker(lines[index]) || isIndentedCode(lines[index])) {
        break;
      }
      const row = parseMarkdownRow(lines[index]);
      if (!row.hasDelimiter || !lines[index].trim()) {
        break;
      }
      rows.push(normalizeRowLength(row.cells, columnCount));
      index += 1;
    }

    tables.push({
      title: "Table line " + startLine,
      startLine,
      endLine: index,
      headers: normalizeRowLength(header.cells, columnCount),
      alignments: separator.alignments,
      rows
    });
  }

  return tables;
}

function parseSeparatorRow(line) {
  const row = parseMarkdownRow(line);
  if (!row.hasDelimiter || !row.cells.length) {
    return undefined;
  }

  const alignments = [];
  for (const cell of row.cells) {
    const value = cell.trim();
    if (!/^:?-{3,}:?$/.test(value)) {
      return undefined;
    }
    const left = value.startsWith(":");
    const right = value.endsWith(":");
    alignments.push(left && right ? "center" : right ? "right" : left ? "left" : null);
  }
  return { alignments };
}

function parseMarkdownRow(line) {
  const text = line.trim();
  const cells = [];
  let current = "";
  let delimiterCount = 0;
  let codeDelimiterLength = 0;
  let index = 0;

  while (index < text.length) {
    const char = text[index];
    if (char === "`") {
      const runLength = countRun(text, index, "`");
      if (!codeDelimiterLength) {
        codeDelimiterLength = runLength;
      } else if (runLength === codeDelimiterLength) {
        codeDelimiterLength = 0;
      }
      current += text.slice(index, index + runLength);
      index += runLength;
      continue;
    }

    if (char === "\\" && !codeDelimiterLength) {
      const runLength = countRun(text, index, "\\");
      const nextIndex = index + runLength;
      if (text[nextIndex] === "|") {
        current += "\\".repeat(Math.floor(runLength / 2));
        if (runLength % 2 === 1) {
          current += "|";
          index = nextIndex + 1;
          continue;
        }
        index = nextIndex;
        continue;
      }
      current += text.slice(index, nextIndex);
      index = nextIndex;
      continue;
    }

    if (char === "|" && !codeDelimiterLength) {
      cells.push(current.trim());
      current = "";
      delimiterCount += 1;
      index += 1;
      continue;
    }

    current += char;
    index += 1;
  }

  cells.push(current.trim());
  if (delimiterCount && cells[0] === "") {
    cells.shift();
  }
  if (delimiterCount && cells[cells.length - 1] === "") {
    cells.pop();
  }

  return {
    cells,
    hasDelimiter: delimiterCount > 0
  };
}

function countRun(text, start, character) {
  let end = start;
  while (text[end] === character) {
    end += 1;
  }
  return end - start;
}

function normalizeRowLength(cells, length) {
  const row = cells.slice(0, length);
  while (row.length < length) {
    row.push("");
  }
  return row;
}

function getFenceMarker(line) {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) {
    return undefined;
  }
  return {
    character: match[1][0],
    length: match[1].length,
    trailing: match[2]
  };
}

function isClosingFence(candidate, openFence) {
  return Boolean(
    candidate &&
    candidate.character === openFence.character &&
    candidate.length >= openFence.length &&
    candidate.trailing.trim() === ""
  );
}

function isIndentedCode(line) {
  return /^(?: {4}|\t)/.test(line);
}

module.exports = {
  extractMarkdownTables,
  parseMarkdownRow
};
