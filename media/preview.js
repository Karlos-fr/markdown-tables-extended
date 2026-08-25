(function () {
  const ENHANCED = "data-mte-enhanced";
  const FILTER_ICON = "\u25be";
  const SORT_NONE_ICON = "\u21c5";
  const SORT_ASC_ICON = "\u2191";
  const SORT_DESC_ICON = "\u2193";
  const MIN_COLUMN_WIDTH = 56;
  const MAX_RENDERED_FILTER_VALUES = 500;
  const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const normalizedCellCache = new WeakMap();

  let activePopover = null;
  let enhanceScheduled = false;
  let observer;
  let nextStateId = 1;
  const pendingEnhanceRoots = new Set();
  const TABLE_STATE_STORAGE_KEY = "markdownTablesExtended.tableStates";
  const tableStates = loadTableStates();

  function normalize(value) {
    return value.replace(/\s+/g, " ").trim();
  }

  function enhanceTables(root = document) {
    const tables = [];
    const claimedStateIds = new Set(
      Array.from(document.querySelectorAll("table[data-mte-state-id]"), (table) => table.dataset.mteStateId)
    );
    if (root instanceof Element && root.matches("table.mte-table")) {
      tables.push(root);
    }
    root.querySelectorAll?.("table.mte-table").forEach((table) => tables.push(table));

    tables.forEach((table) => {
      if (table.dataset.mteStateId) {
        claimedStateIds.add(table.dataset.mteStateId);
      }
      if (!table.hasAttribute(ENHANCED)) {
        const index = Array.from(document.querySelectorAll("table.mte-table")).indexOf(table);
        const resolvedState = resolveTableState(table, index, claimedStateIds);
        claimedStateIds.add(resolvedState.id);
        runWithoutObservation(() => enhanceTable(table, resolvedState));
      }
    });
  }

  function scheduleEnhanceTables(root = document) {
    pendingEnhanceRoots.add(root);
    if (enhanceScheduled) {
      return;
    }

    enhanceScheduled = true;
    requestAnimationFrame(() => {
      enhanceScheduled = false;
      const roots = Array.from(pendingEnhanceRoots);
      pendingEnhanceRoots.clear();
      if (roots.includes(document)) {
        enhanceTables(document);
      } else {
        roots.forEach((pendingRoot) => enhanceTables(pendingRoot));
      }
      const activeStateIds = new Set(
        Array.from(document.querySelectorAll("table[data-mte-state-id]"), (table) => table.dataset.mteStateId)
      );
      pruneTableStates(activeStateIds);
      saveTableStates();
    });
  }

  function runWithoutObservation(callback) {
    if (!observer) {
      return callback();
    }

    observer.disconnect();
    try {
      return callback();
    } finally {
      observer.takeRecords();
      observeDocument();
    }
  }

  function observeDocument() {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function enhanceTable(table, resolvedState) {
    const headers = Array.from(table.querySelectorAll("thead th"));
    const body = table.tBodies[0];

    if (!headers.length || !body) {
      table.setAttribute(ENHANCED, "true");
      return;
    }

    if (!table.parentElement || !table.parentElement.classList.contains("mte-table-wrapper")) {
      const wrapper = document.createElement("div");
      wrapper.className = "mte-table-wrapper";
      table.parentNode.insertBefore(wrapper, table);
      wrapper.appendChild(table);
    }

    ensureColumnGroup(table, headers.length);

    table.dataset.mteStateId = resolvedState.id;
    const state = {
      filters: cloneFilters(resolvedState.filters),
      columnValues: new Map(),
      descriptor: resolvedState.descriptor,
      originalRows: Array.from(body.rows),
      rows: Array.from(body.rows),
      sort: resolvedState.sort ? { ...resolvedState.sort } : null,
      tableKey: resolvedState.id
    };

    headers.forEach((header, columnIndex) => {
      const originalContent = Array.from(header.childNodes);
      const label = document.createElement("span");
      label.className = "mte-header-label";
      originalContent.forEach((node) => label.appendChild(node));

      const sortButton = document.createElement("button");
      sortButton.type = "button";
      sortButton.className = "mte-sort-button";
      sortButton.setAttribute("aria-label", "Trier cette colonne");
      sortButton.title = "Trier";
      sortButton.textContent = SORT_NONE_ICON;
      sortButton.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleSort(table, state, columnIndex);
      });

      const button = document.createElement("button");
      button.type = "button";
      button.className = "mte-filter-button";
      button.setAttribute("aria-label", "Filtrer cette colonne");
      button.title = "Filtrer";
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-expanded", "false");
      button.textContent = FILTER_ICON;
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        openFilterPopover(table, state, button, columnIndex);
      });

      const content = document.createElement("span");
      content.className = "mte-header";
      content.addEventListener("click", () => toggleSort(table, state, columnIndex));
      content.append(label, sortButton, button);
      header.appendChild(content);

      const resizeHandle = document.createElement("span");
      resizeHandle.className = "mte-resize-handle";
      resizeHandle.setAttribute("role", "separator");
      resizeHandle.setAttribute("aria-orientation", "vertical");
      resizeHandle.setAttribute("aria-label", "Redimensionner la colonne");
      resizeHandle.addEventListener("click", (event) => event.stopPropagation());
      resizeHandle.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        startColumnResize(table, columnIndex, event.clientX);
      });
      header.appendChild(resizeHandle);
    });

    table.setAttribute(ENHANCED, "true");

    if (state.sort || state.filters.size) {
      applyTableState(table, state, { persist: false });
    }
  }

  function openFilterPopover(table, state, button, columnIndex) {
    closePopover();

    const popover = document.createElement("div");
    popover.className = "mte-filter-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "Filtre de colonne");

    const search = document.createElement("input");
    search.type = "search";
    search.className = "mte-filter-search";
    search.placeholder = "Rechercher...";

    const valuesContainer = document.createElement("div");
    valuesContainer.className = "mte-filter-values";

    const values = getColumnValues(state, columnIndex);
    const searchableValues = new Map(values.map((value) => [value, value.toLocaleLowerCase()]));
    let selected = new Set(state.filters.get(columnIndex) || values);
    const getMatchingValues = () => {
      const query = normalize(search.value).toLocaleLowerCase();
      return values.filter((value) => searchableValues.get(value).includes(query));
    };

    const renderValues = () => {
      const matchingValues = getMatchingValues();
      const renderedValues = matchingValues.slice(0, MAX_RENDERED_FILTER_VALUES);
      valuesContainer.replaceChildren();

      renderedValues.forEach((value) => {
          const option = document.createElement("label");
          option.className = "mte-filter-option";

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
          text.title = value || "(vide)";

          option.append(checkbox, text);
          valuesContainer.appendChild(option);
        });

      if (matchingValues.length > renderedValues.length) {
        const more = document.createElement("div");
        more.className = "mte-filter-empty";
        more.textContent = matchingValues.length - renderedValues.length + " valeurs masquees. Affinez la recherche.";
        valuesContainer.appendChild(more);
      }

      if (!valuesContainer.childElementCount) {
        const empty = document.createElement("div");
        empty.className = "mte-filter-empty";
        empty.textContent = "Aucune valeur";
        valuesContainer.appendChild(empty);
      }
    };

    const toolbar = document.createElement("div");
    toolbar.className = "mte-filter-toolbar";

    const selectAllButton = createIconButton("Cocher les valeurs affichées", "M4 7.5 8 11.5 16 3.5 M4 13.5 8 17.5 20 5.5");
    selectAllButton.addEventListener("click", () => {
      selected = new Set(getMatchingValues());
      renderValues();
    });

    const selectNoneButton = createIconButton("Tout décocher", "M5 5 19 19 M19 5 5 19");
    selectNoneButton.addEventListener("click", () => {
      selected.clear();
      renderValues();
    });

    const clearButton = createIconButton("Effacer le filtre", "M4 6h16 M10 11v6 M14 11v6 M6 6l1 14h10l1-14 M9 6V4h6v2");
    clearButton.addEventListener("click", () => {
      state.filters.delete(columnIndex);
      applyTableState(table, state);
      closePopover();
    });

    const applyButton = createIconButton("Appliquer le filtre", "M4 12.5 9 17.5 20 6.5");
    applyButton.classList.add("primary");
    const applySelection = () => {
      const nextSelected = new Set(selected);
      if (nextSelected.size === values.length) {
        state.filters.delete(columnIndex);
      } else {
        state.filters.set(columnIndex, nextSelected);
      }
      applyTableState(table, state);
      closePopover();
    };
    applyButton.addEventListener("click", applySelection);

    toolbar.append(selectAllButton, selectNoneButton, clearButton, applyButton);

    const selectSearchResults = () => {
      selected = new Set(getMatchingValues());
      renderValues();
    };
    search.addEventListener("input", selectSearchResults);
    search.addEventListener("search", selectSearchResults);
    popover.append(search, toolbar, valuesContainer);
    document.body.appendChild(popover);
    positionPopover(popover, button);

    button.setAttribute("aria-expanded", "true");
    activePopover = { popover, button };
    renderValues();
    search.focus();

    function outsideClick(event) {
      if (!popover.contains(event.target) && event.target !== button) {
        closePopover();
      }
    }

    function onKeyDown(event) {
      if (event.key === "Enter" && event.target === search) {
        event.preventDefault();
        applySelection();
        return;
      }
      if (event.key === "Escape") {
        closePopover();
      }
    }

    activePopover.cleanup = () => {
      document.removeEventListener("click", outsideClick, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };

    setTimeout(() => document.addEventListener("click", outsideClick, true), 0);
    document.addEventListener("keydown", onKeyDown, true);
  }

  function createIconButton(label, pathData) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mte-icon-button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + pathData + '"></path></svg>';
    return button;
  }

  function getTableDescriptor(table, index) {
    const headers = Array.from(table.querySelectorAll("thead th"))
      .map((header) => normalize(header.textContent || ""));
    const rows = Array.from(table.tBodies[0]?.rows || [], (row) => {
      return Array.from(row.cells, (cell) => normalize(cell.textContent || ""));
    });
    const sampleRows = rows.length <= 6 ? rows : [...rows.slice(0, 3), ...rows.slice(-2)];
    return {
      columnCount: headers.length,
      headerSignature: hashValue(headers),
      sampleSignature: hashValue([headers, sampleRows, rows.length]),
      occurrence: index,
      sourceLine: Number(table.dataset.mteSourceLine) || 0
    };
  }

  function resolveTableState(table, index, claimedStateIds) {
    const descriptor = getTableDescriptor(table, index);
    const candidates = Array.from(tableStates, ([id, state]) => ({ id, state }))
      .filter((candidate) => {
        return !claimedStateIds.has(candidate.id) &&
          candidate.state.descriptor?.headerSignature === descriptor.headerSignature &&
          candidate.state.descriptor?.columnCount === descriptor.columnCount;
      });
    const exactSamples = candidates.filter((candidate) => {
      return candidate.state.descriptor.sampleSignature === descriptor.sampleSignature;
    });
    let match = exactSamples.length === 1 ? exactSamples[0] : findUniqueDescriptorMatch(descriptor, candidates);

    if (!match) {
      const id = createPreviewStateId();
      const state = { descriptor, filters: new Map(), misses: 0, sort: null };
      tableStates.set(id, state);
      match = { id, state };
    } else {
      match.state.descriptor = descriptor;
      match.state.misses = 0;
    }

    return {
      id: match.id,
      descriptor,
      filters: match.state.filters,
      sort: match.state.sort
    };
  }

  function findUniqueDescriptorMatch(descriptor, candidates) {
    const ranked = candidates.map((candidate) => {
      const previous = candidate.state.descriptor;
      const samplePenalty = previous.sampleSignature === descriptor.sampleSignature ? 0 : 100000;
      const sourcePenalty = previous.sourceLine && descriptor.sourceLine
        ? Math.abs(previous.sourceLine - descriptor.sourceLine)
        : 0;
      return {
        candidate,
        score: samplePenalty + sourcePenalty + Math.abs(previous.occurrence - descriptor.occurrence) * 10
      };
    }).sort((left, right) => left.score - right.score);
    if (!ranked.length || (ranked.length > 1 && ranked[0].score === ranked[1].score)) {
      return undefined;
    }
    return ranked[0].candidate;
  }

  function pruneTableStates(claimedStateIds) {
    tableStates.forEach((state, id) => {
      if (claimedStateIds.has(id)) {
        state.misses = 0;
        return;
      }
      state.misses = (state.misses || 0) + 1;
      if (state.misses >= 3) {
        tableStates.delete(id);
      }
    });
  }

  function createPreviewStateId() {
    const id = "preview-" + Date.now().toString(36) + "-" + nextStateId.toString(36);
    nextStateId += 1;
    return id;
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

  function saveTableState(state) {
    tableStates.set(state.tableKey, {
      descriptor: state.descriptor,
      filters: cloneFilters(state.filters),
      misses: 0,
      sort: state.sort ? { ...state.sort } : null
    });
    saveTableStates();
  }

  function cloneFilters(filters) {
    return new Map(Array.from(filters || [], ([columnIndex, values]) => [columnIndex, new Set(values)]));
  }

  function loadTableStates() {
    try {
      const stored = JSON.parse(sessionStorage.getItem(TABLE_STATE_STORAGE_KEY) || "[]");
      return new Map(stored.map(([tableKey, state]) => [
        tableKey,
        {
          descriptor: state.descriptor || getLegacyDescriptor(tableKey),
          filters: new Map((state.filters || []).map(([columnIndex, values]) => [Number(columnIndex), new Set(values)])),
          misses: state.misses || 0,
          sort: state.sort || null
        }
      ]));
    } catch {
      return new Map();
    }
  }

  function saveTableStates() {
    const serialized = Array.from(tableStates, ([tableKey, state]) => [
      tableKey,
      {
        descriptor: state.descriptor,
        filters: Array.from(state.filters, ([columnIndex, values]) => [columnIndex, Array.from(values)]),
        misses: state.misses || 0,
        sort: state.sort
      }
    ]);

    sessionStorage.setItem(TABLE_STATE_STORAGE_KEY, JSON.stringify(serialized));
  }

  function getLegacyDescriptor(tableKey) {
    const separator = tableKey.indexOf(":");
    const occurrence = Number(tableKey.slice(0, separator)) || 0;
    const headers = separator >= 0 ? tableKey.slice(separator + 1).split("\u001f") : [];
    return {
      columnCount: headers.length,
      headerSignature: hashValue(headers),
      sampleSignature: "",
      occurrence,
      sourceLine: 0
    };
  }

  function closePopover() {
    if (!activePopover) {
      return;
    }

    activePopover.button.setAttribute("aria-expanded", "false");
    activePopover.cleanup?.();
    activePopover.popover.remove();
    activePopover = null;
  }

  function positionPopover(popover, anchor) {
    const rect = anchor.getBoundingClientRect();
    const gap = 6;
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    const left = Math.max(gap, Math.min(rect.left, window.innerWidth - width - gap));
    const below = rect.bottom + gap;
    const top = below + height < window.innerHeight ? below : Math.max(gap, rect.top - height - gap);

    popover.style.left = left + "px";
    popover.style.top = top + "px";
  }

  function getNormalizedCell(row, columnIndex) {
    let values = normalizedCellCache.get(row);
    if (!values) {
      values = [];
      normalizedCellCache.set(row, values);
    }
    if (!Object.prototype.hasOwnProperty.call(values, columnIndex)) {
      values[columnIndex] = normalize(row.cells[columnIndex]?.textContent || "");
    }
    return values[columnIndex];
  }

  function getColumnValues(state, columnIndex) {
    if (!state.columnValues.has(columnIndex)) {
      const values = Array.from(
        new Set(state.originalRows.map((row) => getNormalizedCell(row, columnIndex)))
      ).sort(COLLATOR.compare);
      state.columnValues.set(columnIndex, values);
    }
    return state.columnValues.get(columnIndex);
  }

  function ensureColumnGroup(table, columnCount) {
    let columnGroup = table.querySelector("colgroup.mte-colgroup");

    if (!columnGroup) {
      columnGroup = document.createElement("colgroup");
      columnGroup.className = "mte-colgroup";
      table.insertBefore(columnGroup, table.firstChild);
    }

    while (columnGroup.children.length < columnCount) {
      columnGroup.appendChild(document.createElement("col"));
    }

    while (columnGroup.children.length > columnCount) {
      columnGroup.lastElementChild.remove();
    }
  }

  function startColumnResize(table, columnIndex, startX) {
    closePopover();

    const header = table.querySelectorAll("thead th")[columnIndex];
    const startWidth = header.getBoundingClientRect().width;

    table.classList.add("mte-resizing");

    function onMouseMove(event) {
      const nextWidth = Math.max(MIN_COLUMN_WIDTH, startWidth + event.clientX - startX);
      setColumnWidth(table, columnIndex, nextWidth);
    }

    function onMouseUp() {
      table.classList.remove("mte-resizing");
      document.removeEventListener("mousemove", onMouseMove, true);
      document.removeEventListener("mouseup", onMouseUp, true);
    }

    document.addEventListener("mousemove", onMouseMove, true);
    document.addEventListener("mouseup", onMouseUp, true);
  }

  function setColumnWidth(table, columnIndex, width) {
    const column = table.querySelectorAll("colgroup.mte-colgroup col")[columnIndex];
    if (!column) {
      return;
    }

    const pixelWidth = Math.round(width) + "px";
    column.style.width = pixelWidth;
  }

  function toggleSort(table, state, columnIndex) {
    if (!state.sort || state.sort.columnIndex !== columnIndex) {
      state.sort = { columnIndex, direction: "asc" };
    } else if (state.sort.direction === "asc") {
      state.sort = { columnIndex, direction: "desc" };
    } else {
      state.sort = null;
    }

    applyTableState(table, state);
  }

  function applyTableState(table, state, options = {}) {
    const shouldPersist = options.persist !== false;

    if (shouldPersist) {
      saveTableState(state);
    }

    applySort(table, state);
    applyFilters(state);
    applyHeaderState(table, state);
  }

  function applySort(table, state) {
    const body = table.tBodies[0];
    const rows = state.sort ? getSortedRows(state) : state.originalRows;

    runWithoutObservation(() => rows.forEach((row) => body.appendChild(row)));
    state.rows = rows;
  }

  function getSortedRows(state) {
    const { columnIndex, direction } = state.sort;
    const multiplier = direction === "asc" ? 1 : -1;

    return [...state.originalRows].sort((left, right) => {
      const leftValue = getNormalizedCell(left, columnIndex);
      const rightValue = getNormalizedCell(right, columnIndex);
      const comparison = COLLATOR.compare(leftValue, rightValue);

      return comparison * multiplier;
    });
  }

  function applyFilters(state) {
    state.rows.forEach((row) => {
      const isVisible = Array.from(state.filters.entries()).every(([columnIndex, allowed]) => {
        const value = getNormalizedCell(row, columnIndex);
        return allowed.has(value);
      });
      row.hidden = !isVisible;
    });
  }

  function applyHeaderState(table, state) {
    table.querySelectorAll("thead th").forEach((header, index) => {
      header.classList.toggle("mte-filtered", state.filters.has(index));
      header.classList.toggle("mte-sorted", state.sort?.columnIndex === index);

      const filterButton = header.querySelector(".mte-filter-button");
      if (filterButton) {
        const isFiltered = state.filters.has(index);
        filterButton.title = isFiltered ? "Filtre actif" : "Filtrer";
        filterButton.setAttribute("aria-label", isFiltered ? "Filtre actif sur cette colonne" : "Filtrer cette colonne");
      }

      const sortButton = header.querySelector(".mte-sort-button");
      if (!sortButton) {
        return;
      }

      const isSorted = state.sort?.columnIndex === index;
      sortButton.textContent = SORT_NONE_ICON;
      sortButton.textContent = isSorted && state.sort.direction === "asc" ? SORT_ASC_ICON : sortButton.textContent;
      sortButton.textContent = isSorted && state.sort.direction === "desc" ? SORT_DESC_ICON : sortButton.textContent;
      sortButton.setAttribute("aria-sort", isSorted ? state.sort.direction : "none");
      sortButton.title = isSorted ? "Tri " + (state.sort.direction === "asc" ? "ascendant" : "descendant") : "Trier";
    });
  }

  observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      if (mutation.target instanceof Element && mutation.target.closest("table[" + ENHANCED + "]")) {
        return;
      }
      mutation.addedNodes.forEach((node) => {
        if (!(node instanceof Element)) {
          return;
        }
        scheduleEnhanceTables(node);
      });
    });
  });
  if (document.body) {
    observeDocument();
  } else {
    document.addEventListener("DOMContentLoaded", () => {
      observeDocument();
      scheduleEnhanceTables();
    }, { once: true });
  }

  window.addEventListener("resize", closePopover);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => scheduleEnhanceTables(), { once: true });
  } else {
    scheduleEnhanceTables();
  }
})();
