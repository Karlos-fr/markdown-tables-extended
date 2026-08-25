(function () {
  const ROW_HEIGHT = 30;
  const OVERSCAN = 16;
  const MAX_FILTER_VALUES = 500;
  const MIN_COLUMN_WIDTH = 64;
  const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const vscode = acquireVsCodeApi();

  let data = JSON.parse(document.getElementById("mte-data").textContent);
  const savedViewState = vscode.getState() || {};
  const tableSelect = document.getElementById("tableSelect");
  const summary = document.getElementById("summary");
  const header = document.getElementById("header");
  const viewport = document.getElementById("viewport");
  const spacer = document.getElementById("spacer");
  const rowsLayer = document.getElementById("rows");

  let currentTableIndex = findSavedTableIndex(savedViewState);
  let columnWidths = Array.isArray(savedViewState.columnWidths) ? savedViewState.columnWidths : [];
  let sort = savedViewState.sort || null;
  let filters = deserializeFilters(savedViewState.filters);
  let viewRows = [];
  let viewVersion = 0;
  let activePopover = null;
  let rowPool = [];
  let renderFrame = 0;
  let forceNextRender = true;
  let lastRenderedRange = { start: -1, end: -1, version: -1, template: "" };
  let lastScrollLeft = viewport.scrollLeft;
  let lastScrollTop = viewport.scrollTop;
  let renderedHeaderSignature = "";
  const tableCaches = new Map();

  tableSelect.addEventListener("change", () => {
    currentTableIndex = Number(tableSelect.value);
    columnWidths = [];
    sort = null;
    filters = new Map();
    closePopover();
    initializeTable();
  });

  viewport.addEventListener("scroll", () => {
    if (viewport.scrollLeft !== lastScrollLeft) {
      lastScrollLeft = viewport.scrollLeft;
      syncHeaderScroll();
    }
    if (viewport.scrollTop !== lastScrollTop) {
      lastScrollTop = viewport.scrollTop;
      scheduleRowsRender();
    }
  });
  window.addEventListener("resize", () => {
    syncHeaderScroll();
    scheduleRowsRender(true);
  });
  window.addEventListener("message", (event) => {
    if (event.data?.type === "tablesSnapshot") {
      applySnapshot(event.data);
    } else if (event.data?.type === "tablesPatch") {
      applyPatch(event.data);
    }
  });

  renderTableOptions();
  initializeTable();
  vscode.postMessage({ type: "webviewReady" });

  function initializeTable() {
    const table = getTable();
    if (!table) {
      renderEmptyState();
      return;
    }

    const existingWidths = columnWidths;
    columnWidths = table.headers.map((headerText, index) => {
      return existingWidths[index] || estimateColumnWidth(table, headerText, index);
    });

    reconcileStateWithTable(table);
    renderHeaderStructure(true);
    applyState();
  }

  function getTable() {
    return data.tables[currentTableIndex];
  }

  function getTableCache(table) {
    let cache = tableCaches.get(table.id);
    if (!cache || cache.signature !== table.signature) {
      cache = {
        signature: table.signature,
        rows: table.rows.map((row) => row.map((value) => String(value || ""))),
        columnValues: new Map()
      };
      tableCaches.set(table.id, cache);
    }
    return cache;
  }

  function getColumnValues(table, columnIndex) {
    const cache = getTableCache(table);
    if (!cache.columnValues.has(columnIndex)) {
      const values = Array.from(new Set(cache.rows.map((row) => row[columnIndex] || ""))).sort(COLLATOR.compare);
      cache.columnValues.set(columnIndex, values);
    }
    return cache.columnValues.get(columnIndex);
  }

  function renderTableOptions() {
    tableSelect.replaceChildren();

    data.tables.forEach((table, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = table.title + " - " + table.rows.length + " rows";
      tableSelect.appendChild(option);
    });

    currentTableIndex = Math.min(currentTableIndex, Math.max(0, data.tables.length - 1));
    tableSelect.value = String(currentTableIndex);
  }

  function applySnapshot(nextData) {
    if (Number.isInteger(data.version) && nextData.version < data.version) {
      return;
    }
    replaceData(nextData.tables, nextData, true);
  }

  function applyPatch(nextData) {
    if (Number.isInteger(data.version) && nextData.version <= data.version) {
      return;
    }
    const currentById = new Map(data.tables.map((table) => [table.id, table]));
    const changedById = new Map(nextData.changedTables.map((table) => [table.id, table]));
    const nextTables = nextData.metadata.map((metadata) => {
      return changedById.get(metadata.id) || { ...currentById.get(metadata.id), ...metadata };
    });
    nextData.removedIds.forEach((id) => tableCaches.delete(id));
    const activeTableId = getTable()?.id;
    replaceData(nextTables, nextData, changedById.has(activeTableId));
  }

  function replaceData(nextTables, nextData, contentChanged) {
    const previousWidths = columnWidths;
    const previousTable = getTable();
    const previousId = previousTable?.id;
    const previousStartLine = previousTable?.startLine;
    const previousIdentity = previousTable ? getTableIdentity(previousTable) : undefined;

    data = {
      updatedAt: nextData.updatedAt,
      version: nextData.version,
      tables: nextTables
    };

    let matchingIndex = data.tables.findIndex((table) => table.id === previousId);
    if (matchingIndex < 0) {
      matchingIndex = data.tables.findIndex((table) => table.startLine === previousStartLine);
    }
    if (matchingIndex < 0 && previousIdentity) {
      matchingIndex = data.tables.findIndex((table) => getTableIdentity(table) === previousIdentity);
    }
    currentTableIndex = matchingIndex >= 0 ? matchingIndex : Math.min(currentTableIndex, Math.max(0, data.tables.length - 1));
    closePopover();
    renderTableOptions();

    const table = getTable();
    if (!table) {
      renderEmptyState();
      return;
    }

    if (!contentChanged && table.id === previousId) {
      summary.textContent = viewRows.length + " visible rows / " + table.rows.length + " rows" + getRefreshLabel();
      persistViewState();
      return;
    }

    if (table.id !== previousId) {
      columnWidths = [];
      sort = null;
      filters = new Map();
    }
    const reusableWidths = table.id === previousId ? previousWidths : [];
    columnWidths = table.headers.map((headerText, index) => reusableWidths[index] || estimateColumnWidth(table, headerText, index));
    reconcileStateWithTable(table);
    renderHeaderStructure();
    applyState();
  }

  function getTableIdentity(table) {
    return table.headers.join("\u001f");
  }

  function findSavedTableIndex(savedState) {
    let index = data.tables.findIndex((table) => table.id === savedState.tableId);
    if (index < 0) {
      index = data.tables.findIndex((table) => table.startLine === savedState.tableStartLine);
    }
    if (index < 0 && savedState.tableIdentity) {
      index = data.tables.findIndex((table) => getTableIdentity(table) === savedState.tableIdentity);
    }
    if (index < 0 && Number.isInteger(savedState.currentTableIndex)) {
      index = savedState.currentTableIndex;
    }
    return Math.min(Math.max(index, 0), Math.max(0, data.tables.length - 1));
  }

  function deserializeFilters(serializedFilters) {
    if (!Array.isArray(serializedFilters)) {
      return new Map();
    }

    return new Map(serializedFilters.map(([columnIndex, values]) => [Number(columnIndex), new Set(values)]));
  }

  function persistViewState() {
    const table = getTable();
    if (!table) {
      return;
    }

    vscode.setState({
      currentTableIndex,
      tableId: table.id,
      tableStartLine: table.startLine,
      tableIdentity: getTableIdentity(table),
      columnWidths,
      sort,
      filters: Array.from(filters, ([columnIndex, values]) => [columnIndex, Array.from(values)])
    });
  }

  function estimateColumnWidth(table, headerText, index) {
    const contentLength = Math.max(
      headerText.length,
      ...getTableCache(table).rows.slice(0, 250).map((row) => (row[index] || "").length)
    );
    return Math.min(420, Math.max(110, contentLength * 8 + 42));
  }

  function reconcileStateWithTable(table) {
    if (sort && sort.columnIndex >= table.headers.length) {
      sort = null;
    }

    for (const columnIndex of Array.from(filters.keys())) {
      if (columnIndex >= table.headers.length) {
        filters.delete(columnIndex);
      }
    }
  }

  function renderEmptyState() {
    tableSelect.replaceChildren();
    header.replaceChildren();
    rowsLayer.replaceChildren();
    rowPool = [];
    renderedHeaderSignature = "";
    spacer.style.height = "0";
    summary.textContent = "No Markdown table found" + getRefreshLabel();
  }

  function getGridTemplate() {
    return columnWidths.map((width) => width + "px").join(" ");
  }

  function applyState() {
    const table = getTable();
    if (!table) {
      renderEmptyState();
      return;
    }

    const cache = getTableCache(table);
    viewRows = cache.rows.filter((row) => {
      for (const [columnIndex, allowed] of filters.entries()) {
        if (!allowed.has(row[columnIndex] || "")) {
          return false;
        }
      }
      return true;
    });

    if (sort) {
      const multiplier = sort.direction === "asc" ? 1 : -1;
      viewRows = [...viewRows].sort((left, right) => {
        return COLLATOR.compare(left[sort.columnIndex] || "", right[sort.columnIndex] || "") * multiplier;
      });
    }

    viewVersion += 1;
    spacer.style.height = viewRows.length * ROW_HEIGHT + "px";
    summary.textContent = viewRows.length + " visible rows / " + table.rows.length + " rows" + getRefreshLabel();
    updateGridLayout();
    updateHeaderState();
    syncHeaderScroll();
    scheduleRowsRender(true);
    persistViewState();
  }

  function renderHeaderStructure(force = false) {
    const table = getTable();
    const signature = table ? table.headers.join("\u001f") : "";
    if (!force && signature === renderedHeaderSignature) {
      return;
    }

    header.replaceChildren();
    renderedHeaderSignature = signature;
    table.headers.forEach((label, columnIndex) => {
      const cell = document.createElement("div");
      cell.className = "headerCell";

      const text = document.createElement("span");
      text.className = "headerLabel";
      text.textContent = label;
      text.title = label;
      text.addEventListener("click", () => toggleSort(columnIndex));

      const sortButton = document.createElement("button");
      sortButton.className = "sortButton";
      sortButton.dataset.columnIndex = String(columnIndex);
      sortButton.addEventListener("click", () => toggleSort(columnIndex));

      const filterButton = document.createElement("button");
      filterButton.className = "filterButton";
      filterButton.dataset.columnIndex = String(columnIndex);
      filterButton.textContent = "\u25be";
      filterButton.addEventListener("click", (event) => openFilter(columnIndex, filterButton, event));

      const resizeHandle = document.createElement("span");
      resizeHandle.className = "resizeHandle";
      resizeHandle.addEventListener("mousedown", (event) => startResize(columnIndex, event));

      cell.append(text, sortButton, filterButton, resizeHandle);
      header.appendChild(cell);
    });
    updateGridLayout();
    updateHeaderState();
  }

  function updateHeaderState() {
    header.querySelectorAll(".sortButton").forEach((button) => {
      const columnIndex = Number(button.dataset.columnIndex);
      const isSorted = sort?.columnIndex === columnIndex;
      button.textContent = isSorted ? (sort.direction === "asc" ? "\u2191" : "\u2193") : "\u21c5";
      button.title = isSorted ? "Tri " + (sort.direction === "asc" ? "ascendant" : "descendant") : "Trier";
      button.setAttribute("aria-label", button.title);
    });

    header.querySelectorAll(".filterButton").forEach((button) => {
      const columnIndex = Number(button.dataset.columnIndex);
      const isFiltered = filters.has(columnIndex);
      button.classList.toggle("active", isFiltered);
      button.title = isFiltered ? "Filtre actif" : "Filtrer";
      button.setAttribute("aria-label", isFiltered ? "Filtre actif sur cette colonne" : "Filtrer cette colonne");
    });
  }

  function updateGridLayout() {
    const width = columnWidths.reduce((total, value) => total + value, 0) + "px";
    header.style.gridTemplateColumns = getGridTemplate();
    header.style.width = width;
    rowsLayer.style.width = width;
    forceNextRender = true;
  }

  function syncHeaderScroll() {
    header.style.transform = "translateX(" + -viewport.scrollLeft + "px)";
  }

  function scheduleRowsRender(force = false) {
    forceNextRender = forceNextRender || force;
    if (renderFrame) {
      return;
    }
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      renderRows(forceNextRender);
      forceNextRender = false;
    });
  }

  function renderRows(force = false) {
    const viewportHeight = viewport.clientHeight;
    const scrollTop = viewport.scrollTop;
    const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const end = Math.min(viewRows.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);
    const template = getGridTemplate();
    if (!force &&
        start === lastRenderedRange.start &&
        end === lastRenderedRange.end &&
        viewVersion === lastRenderedRange.version &&
        template === lastRenderedRange.template) {
      return;
    }

    const table = getTable();
    const requiredRows = Math.max(0, end - start);
    ensureRowPool(requiredRows, table?.headers.length || 0);

    rowPool.forEach((rowElement, poolIndex) => {
      if (poolIndex >= requiredRows) {
        rowElement.hidden = true;
        rowElement.style.display = "none";
        return;
      }
      const rowIndex = start + poolIndex;
      const values = viewRows[rowIndex];
      rowElement.hidden = false;
      rowElement.style.removeProperty("display");
      rowElement.style.top = rowIndex * ROW_HEIGHT + "px";
      rowElement.style.gridTemplateColumns = template;
      Array.from(rowElement.children).forEach((cell, columnIndex) => {
        const value = values[columnIndex] || "";
        const alignment = table.alignments?.[columnIndex];
        cell.style.justifyContent = alignment === "right" ? "flex-end" : alignment === "center" ? "center" : "flex-start";
        if (cell.textContent !== value) {
          cell.textContent = value;
          cell.title = value;
        }
      });
    });

    lastRenderedRange = { start, end, version: viewVersion, template };
  }

  function ensureRowPool(requiredRows, columnCount) {
    while (rowPool.length < requiredRows) {
      const row = document.createElement("div");
      row.className = "row";
      rowsLayer.appendChild(row);
      rowPool.push(row);
    }
    rowPool.forEach((row) => {
      if (row.children.length === columnCount) {
        return;
      }
      row.replaceChildren();
      for (let index = 0; index < columnCount; index += 1) {
        const cell = document.createElement("div");
        cell.className = "cell";
        row.appendChild(cell);
      }
    });
  }

  function toggleSort(columnIndex) {
    if (!sort || sort.columnIndex !== columnIndex) {
      sort = { columnIndex, direction: "asc" };
    } else if (sort.direction === "asc") {
      sort = { columnIndex, direction: "desc" };
    } else {
      sort = null;
    }

    applyState();
  }

  function openFilter(columnIndex, anchor, event) {
    event.stopPropagation();
    closePopover();

    const table = getTable();
    const values = getColumnValues(table, columnIndex);
    let selected = new Set(filters.get(columnIndex) || values);
    const getMatches = () => {
      const query = search.value.trim().toLocaleLowerCase();
      return values.filter((value) => value.toLocaleLowerCase().includes(query));
    };

    const popover = document.createElement("div");
    popover.className = "filterPopover";

    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Rechercher...";

    const list = document.createElement("div");
    list.className = "filterValues";

    const renderValues = () => {
      const matches = getMatches();
      list.replaceChildren();

      matches.slice(0, MAX_FILTER_VALUES).forEach((value) => {
        const label = document.createElement("label");
        label.className = "filterOption";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = selected.has(value);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) {
            selected.add(value);
          } else {
            selected.delete(value);
          }
        });

        const text = document.createElement("span");
        text.textContent = value || "(vide)";
        label.append(checkbox, text);
        list.appendChild(label);
      });
    };

    const toolbar = document.createElement("div");
    toolbar.className = "filterToolbar";

    const selectAll = createIconButton("Cocher les valeurs affichées", "M4 7.5 8 11.5 16 3.5 M4 13.5 8 17.5 20 5.5");
    selectAll.addEventListener("click", () => {
      selected = new Set(getMatches());
      renderValues();
    });

    const selectNone = createIconButton("Tout décocher", "M5 5 19 19 M19 5 5 19");
    selectNone.addEventListener("click", () => {
      selected.clear();
      renderValues();
    });

    const clear = createIconButton("Effacer le filtre", "M4 6h16 M10 11v6 M14 11v6 M6 6l1 14h10l1-14 M9 6V4h6v2");
    clear.addEventListener("click", () => {
      filters.delete(columnIndex);
      closePopover();
      applyState();
    });

    const apply = createIconButton("Appliquer le filtre", "M4 12.5 9 17.5 20 6.5");
    apply.classList.add("primary");
    const applySelection = () => {
      const nextSelected = new Set(selected);
      if (nextSelected.size === values.length) {
        filters.delete(columnIndex);
      } else {
        filters.set(columnIndex, nextSelected);
      }
      closePopover();
      applyState();
    };
    apply.addEventListener("click", applySelection);

    toolbar.append(selectAll, selectNone, clear, apply);
    const selectSearchResults = () => {
      selected = new Set(getMatches());
      renderValues();
    };
    search.addEventListener("input", selectSearchResults);
    search.addEventListener("search", selectSearchResults);
    search.addEventListener("keydown", (keyboardEvent) => {
      if (keyboardEvent.key === "Enter") {
        keyboardEvent.preventDefault();
        applySelection();
      }
    });
    popover.append(search, toolbar, list);
    document.body.appendChild(popover);

    const rect = anchor.getBoundingClientRect();
    popover.style.left = Math.max(6, Math.min(rect.left, window.innerWidth - popover.offsetWidth - 6)) + "px";
    popover.style.top = Math.min(rect.bottom + 6, window.innerHeight - popover.offsetHeight - 6) + "px";

    activePopover = popover;
    renderValues();
    search.focus();
  }

  function createIconButton(label, pathData) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "iconButton";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + pathData + '"></path></svg>';
    return button;
  }

  function getRefreshLabel() {
    if (!data.updatedAt) {
      return "";
    }

    return " - Actualisation auto : " + new Date(data.updatedAt).toLocaleTimeString();
  }

  function closePopover() {
    activePopover?.remove();
    activePopover = null;
  }

  function startResize(columnIndex, event) {
    event.preventDefault();
    event.stopPropagation();

    const startX = event.clientX;
    const startWidth = columnWidths[columnIndex];

    function onMouseMove(moveEvent) {
      columnWidths[columnIndex] = Math.max(MIN_COLUMN_WIDTH, startWidth + moveEvent.clientX - startX);
      updateGridLayout();
      scheduleRowsRender(true);
    }

    function onMouseUp() {
      document.removeEventListener("mousemove", onMouseMove, true);
      document.removeEventListener("mouseup", onMouseUp, true);
      persistViewState();
    }

    document.addEventListener("mousemove", onMouseMove, true);
    document.addEventListener("mouseup", onMouseUp, true);
  }

  document.addEventListener("click", (event) => {
    if (activePopover && !activePopover.contains(event.target)) {
      closePopover();
    }
  });
})();
