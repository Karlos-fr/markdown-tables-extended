"use strict";

function applyMetadataOnlyChange(state, event) {
  if (event.document.version !== state.documentVersion + 1 || !event.contentChanges.length) {
    return undefined;
  }

  for (const change of event.contentChanges) {
    const removedText = state.lastText.slice(change.rangeOffset, change.rangeOffset + change.rangeLength);
    if (/[|`~]/.test(change.text) || /[|`~]/.test(removedText)) {
      return undefined;
    }
    const startLine = change.range.start.line + 1;
    const endLine = change.range.end.line + 1;
    if (state.tables.some((table) => startLine <= table.endLine && endLine >= table.startLine)) {
      return undefined;
    }
  }

  const tables = state.tables.map((table) => {
    const lineDelta = event.contentChanges.reduce((total, change) => {
      const changeEndLine = change.range.end.line + 1;
      if (changeEndLine >= table.startLine) {
        return total;
      }
      return total + countNewlines(change.text) - (change.range.end.line - change.range.start.line);
    }, 0);
    if (!lineDelta) {
      return table;
    }
    const startLine = table.startLine + lineDelta;
    return {
      ...table,
      startLine,
      endLine: table.endLine + lineDelta,
      title: "Table line " + startLine
    };
  });

  return {
    tables,
    lastText: event.document.getText(),
    documentVersion: event.document.version
  };
}

function countNewlines(text) {
  return (text.match(/\n/g) || []).length;
}

module.exports = {
  applyMetadataOnlyChange
};
