(function () {
  const ROW_HEIGHT = 30;
  const OVERSCAN = 16;
  const MAX_FILTER_VALUES = 500;
  const MIN_COLUMN_WIDTH = 64;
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
  let activePopover = null;

  tableSelect.addEventListener("change", () => {
    currentTableIndex = Number(tableSelect.value);
    columnWidths = [];
    sort = null;
    filters = new Map();
    closePopover();
    initializeTable();
  });

  viewport.addEventListener("scroll", () => {
    syncHeaderScroll();
    renderRows();
  });
  window.addEventListener("resize", () => {
    syncHeaderScroll();
    renderRows();
  });
  window.addEventListener("message", (event) => {
    if (event.data?.type === "tablesUpdated") {
      updateData(event.data);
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
    applyState();
  }

  function getTable() {
    return data.tables[currentTableIndex];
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

  function updateData(nextData) {
    const previousWidths = columnWidths;
    const previousTable = getTable();
    const previousStartLine = previousTable?.startLine;
    const previousIdentity = previousTable ? getTableIdentity(previousTable) : undefined;

    data = {
      fileName: nextData.fileName,
      updatedAt: nextData.updatedAt,
      revision: nextData.revision,
      tables: nextData.tables
    };

    let matchingIndex = data.tables.findIndex((table) => table.startLine === previousStartLine);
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

    columnWidths = table.headers.map((headerText, index) => previousWidths[index] || estimateColumnWidth(table, headerText, index));
    reconcileStateWithTable(table);
    applyState();
  }

  function getTableIdentity(table) {
    return table.headers.join("\u001f");
  }

  function findSavedTableIndex(savedState) {
    let index = data.tables.findIndex((table) => table.startLine === savedState.tableStartLine);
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
      ...table.rows.slice(0, 250).map((row) => String(row[index] || "").length)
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

    viewRows = table.rows.filter((row) => {
      for (const [columnIndex, allowed] of filters.entries()) {
        if (!allowed.has(String(row[columnIndex] || ""))) {
          return false;
        }
      }
      return true;
    });

    if (sort) {
      const multiplier = sort.direction === "asc" ? 1 : -1;
      viewRows = [...viewRows].sort((left, right) => {
        return String(left[sort.columnIndex] || "").localeCompare(String(right[sort.columnIndex] || ""), undefined, {
          numeric: true,
          sensitivity: "base"
        }) * multiplier;
      });
    }

    spacer.style.height = viewRows.length * ROW_HEIGHT + "px";
    rowsLayer.style.width = columnWidths.reduce((total, width) => total + width, 0) + "px";
    summary.textContent = viewRows.length + " visible rows / " + table.rows.length + " rows" + getRefreshLabel();
    renderHeader();
    syncHeaderScroll();
    renderRows();
    persistViewState();
  }

  function renderHeader() {
    const table = getTable();
    header.replaceChildren();
    header.style.gridTemplateColumns = getGridTemplate();
    header.style.width = columnWidths.reduce((total, width) => total + width, 0) + "px";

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
      sortButton.textContent = sort?.columnIndex === columnIndex ? (sort.direction === "asc" ? "\u2191" : "\u2193") : "\u21c5";
      sortButton.title = "Sort";
      sortButton.addEventListener("click", () => toggleSort(columnIndex));

      const filterButton = document.createElement("button");
      filterButton.className = "filterButton";
      filterButton.textContent = "\u25be";
      const isFiltered = filters.has(columnIndex);
      filterButton.classList.toggle("active", isFiltered);
      filterButton.title = isFiltered ? "Filtre actif" : "Filtrer";
      filterButton.setAttribute("aria-label", isFiltered ? "Filtre actif sur cette colonne" : "Filtrer cette colonne");
      filterButton.addEventListener("click", (event) => openFilter(columnIndex, filterButton, event));

      const resizeHandle = document.createElement("span");
      resizeHandle.className = "resizeHandle";
      resizeHandle.addEventListener("mousedown", (event) => startResize(columnIndex, event));

      cell.append(text, sortButton, filterButton, resizeHandle);
      header.appendChild(cell);
    });

    syncHeaderScroll();
  }

  function syncHeaderScroll() {
    header.style.transform = "translateX(" + -viewport.scrollLeft + "px)";
  }

  function renderRows() {
    const viewportHeight = viewport.clientHeight;
    const scrollTop = viewport.scrollTop;
    const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const end = Math.min(viewRows.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);
    const template = getGridTemplate();

    rowsLayer.replaceChildren();

    for (let index = start; index < end; index += 1) {
      const row = document.createElement("div");
      row.className = "row";
      row.style.top = index * ROW_HEIGHT + "px";
      row.style.gridTemplateColumns = template;

      viewRows[index].forEach((value) => {
        const cell = document.createElement("div");
        cell.className = "cell";
        cell.textContent = value;
        cell.title = value;
        row.appendChild(cell);
      });

      rowsLayer.appendChild(row);
    }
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
    const values = Array.from(new Set(table.rows.map((row) => String(row[columnIndex] || ""))))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    const selected = new Set(filters.get(columnIndex) || values);
    const getMatches = () => {
      const query = search.value.trim().toLocaleLowerCase();
      return values.filter((value) => value.toLocaleLowerCase().includes(query));
    };

    const popover = document.createElement("div");
    popover.className = "filterPopover";

    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Search...";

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
        text.textContent = value || "(empty)";
        label.append(checkbox, text);
        list.appendChild(label);
      });
    };

    const toolbar = document.createElement("div");
    toolbar.className = "filterToolbar";

    const selectAll = createIconButton("Cocher les valeurs affichées", "M4 7.5 8 11.5 16 3.5 M4 13.5 8 17.5 20 5.5");
    selectAll.addEventListener("click", () => {
      getMatches().forEach((value) => selected.add(value));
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
    apply.addEventListener("click", () => {
      const nextSelected = getAppliedSelection(search, selected, values, getMatches);
      if (nextSelected.size === values.length) {
        filters.delete(columnIndex);
      } else {
        filters.set(columnIndex, nextSelected);
      }
      closePopover();
      applyState();
    });

    toolbar.append(selectAll, selectNone, clear, apply);
    search.addEventListener("input", renderValues);
    popover.append(search, toolbar, list);
    document.body.appendChild(popover);

    const rect = anchor.getBoundingClientRect();
    popover.style.left = Math.min(rect.left, window.innerWidth - 320) + "px";
    popover.style.top = rect.bottom + 6 + "px";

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

  function getAppliedSelection(search, selected, values, getMatches) {
    if (!search.value.trim()) {
      return new Set(selected);
    }

    return new Set(getMatches().filter((value) => selected.has(value)));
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
      renderHeader();
      renderRows();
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
