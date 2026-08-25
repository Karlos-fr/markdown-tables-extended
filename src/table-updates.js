"use strict";

let nextTableId = 1;

function prepareTables(tables, previousTables = []) {
  const prepared = tables.map((table) => ({ ...table, ...createTableDescriptor(table) }));
  const unmatchedPrevious = new Set(previousTables);

  prepared.forEach((table) => {
    const exact = findUniqueBestMatch(
      table,
      Array.from(unmatchedPrevious).filter((candidate) => candidate.signature === table.signature),
      (next, candidate) => Math.abs(next.startLine - candidate.startLine)
    );
    if (exact) {
      table.id = exact.id;
      unmatchedPrevious.delete(exact);
    }
  });

  prepared.forEach((table) => {
    if (table.id) {
      return;
    }
    const candidates = Array.from(unmatchedPrevious).filter((candidate) => {
      return candidate.headerSignature === table.headerSignature && candidate.columnCount === table.columnCount;
    });
    const match = findUniqueBestMatch(table, candidates, getMatchScore);
    if (match) {
      table.id = match.id;
      unmatchedPrevious.delete(match);
    } else {
      table.id = createTableId();
    }
  });

  return prepared;
}

function createTableDescriptor(table) {
  const headerSignature = hashValue(table.headers);
  const sampleRows = table.rows.length <= 6
    ? table.rows
    : [...table.rows.slice(0, 3), ...table.rows.slice(-2)];
  return {
    columnCount: table.headers.length,
    headerSignature,
    sampleSignature: hashValue([table.headers, sampleRows, table.rows.length]),
    signature: hashValue([table.headers, table.alignments, table.rows])
  };
}

function getMatchScore(table, candidate) {
  const samplePenalty = table.sampleSignature === candidate.sampleSignature ? 0 : 100000;
  const rowPenalty = Math.abs(table.rows.length - candidate.rows.length) * 100;
  return samplePenalty + rowPenalty + Math.abs(table.startLine - candidate.startLine);
}

function findUniqueBestMatch(table, candidates, score) {
  if (!candidates.length) {
    return undefined;
  }
  const ranked = candidates
    .map((candidate) => ({ candidate, score: score(table, candidate) }))
    .sort((left, right) => left.score - right.score);
  if (ranked.length > 1 && ranked[0].score === ranked[1].score) {
    return undefined;
  }
  return ranked[0].candidate;
}

function diffTableSets(previousTables, nextTables) {
  const previousById = new Map(previousTables.map((table) => [table.id, table]));
  const nextIds = new Set(nextTables.map((table) => table.id));
  const changedTables = nextTables.filter((table) => {
    const previous = previousById.get(table.id);
    return !previous || previous.signature !== table.signature;
  });
  const removedIds = previousTables
    .filter((table) => !nextIds.has(table.id))
    .map((table) => table.id);
  const metadataChanged = previousTables.length !== nextTables.length || nextTables.some((table, index) => {
    const previous = previousTables[index];
    return !previous ||
      previous.id !== table.id ||
      previous.startLine !== table.startLine ||
      previous.endLine !== table.endLine ||
      previous.title !== table.title ||
      previous.rows.length !== table.rows.length;
  });

  return {
    changedTables,
    removedIds,
    metadataChanged,
    hasChanges: Boolean(changedTables.length || removedIds.length || metadataChanged)
  };
}

function getTableMetadata(table) {
  return {
    id: table.id,
    title: table.title,
    startLine: table.startLine,
    headers: table.headers,
    alignments: table.alignments,
    signature: table.signature
  };
}

function getTablePayload(table) {
  return {
    ...getTableMetadata(table),
    rows: table.rows
  };
}

function hashValue(value) {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function createTableId() {
  const id = "table-" + nextTableId.toString(36);
  nextTableId += 1;
  return id;
}

module.exports = {
  diffTableSets,
  getTableMetadata,
  getTablePayload,
  prepareTables
};
