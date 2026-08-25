"use strict";

const vscode = require("vscode");
const path = require("path");
const { applyMetadataOnlyChange } = require("./document-changes");
const { extractMarkdownTables } = require("./markdown-tables");
const { diffTableSets, getTableMetadata, getTablePayload, prepareTables } = require("./table-updates");
const { serializeWebviewPayload } = require("./webview-payload");

const FAST_VIEW_REFRESH_DELAY = 400;
const fastViewSessions = new Map();

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand("markdownTablesExtended.openPreview", async (uri) => {
      const targetUri = uri || vscode.window.activeTextEditor?.document.uri;
      if (!targetUri) {
        await vscode.window.showWarningMessage("Open a Markdown file before launching the enhanced preview.");
        return;
      }
      await vscode.commands.executeCommand("markdown.showPreviewToSide", targetUri);
    }),
    vscode.commands.registerCommand("markdownTablesExtended.openFastTableView", async (uri) => {
      await openFastTableView(context, uri);
    })
  );

  return {
    extendMarkdownIt(md) {
      const defaultTableOpen =
        md.renderer.rules.table_open ||
        ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));

      md.renderer.rules.table_open = (tokens, idx, options, env, self) => {
        const token = tokens[idx];
        token.attrJoin("class", "mte-table");
        if (Array.isArray(token.map)) {
          token.attrSet("data-mte-source-line", String(token.map[0] + 1));
        }
        return defaultTableOpen(tokens, idx, options, env, self);
      };
      return md;
    }
  };
}

async function openFastTableView(context, uri) {
  const document = await getMarkdownDocument(uri);
  if (!document) {
    await vscode.window.showWarningMessage("Open a Markdown file before launching the fast table view.");
    return;
  }

  const key = document.uri.toString();
  let session = fastViewSessions.get(key);
  if (!session) {
    const tables = prepareTables(extractMarkdownTables(document.getText()));
    if (!tables.length) {
      await vscode.window.showInformationMessage("No Markdown table found in this file.");
      return;
    }
    session = createFastViewSession(document, tables);
    fastViewSessions.set(key, session);
  }

  const panel = vscode.window.createWebviewPanel(
    "markdownTablesExtended.fastTableView",
    "Fast Table View",
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "media")]
    }
  );

  panel.webview.html = getFastTableHtml(context, panel.webview, session);
  attachFastTablePanel(panel, session);
}

async function getMarkdownDocument(uri) {
  if (uri) {
    return vscode.workspace.openTextDocument(uri);
  }
  const activeDocument = vscode.window.activeTextEditor?.document;
  return activeDocument?.languageId === "markdown" ? activeDocument : undefined;
}

function getFastTableHtml(context, webview, session) {
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "media", "fast-view.js"));
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "media", "fast-view.css"));
  const nonce = getNonce();
  const payload = serializeWebviewPayload({
    updatedAt: session.updatedAt,
    version: session.version,
    tables: session.tables.map(getTablePayload)
  });

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
    <link rel="stylesheet" href="${styleUri}">
    <title>Fast Table View</title>
  </head>
  <body>
    <script id="mte-data" type="application/json">${payload}</script>
    <main class="app">
      <header class="toolbar">
        <select id="tableSelect" aria-label="Table"></select>
        <span id="summary"></span>
      </header>
      <section class="gridShell">
        <div id="header" class="header"></div>
        <div id="viewport" class="viewport">
          <div id="spacer" class="spacer"></div>
          <div id="rows" class="rows"></div>
        </div>
      </section>
    </main>
    <script nonce="${nonce}" src="${scriptUri}"></script>
  </body>
</html>`;
}

function createFastViewSession(document, tables) {
  const session = {
    key: document.uri.toString(),
    uri: document.uri,
    tables,
    publishedTables: tables,
    lastText: document.getText(),
    documentVersion: document.version,
    version: 0,
    updatedAt: Date.now(),
    panels: new Set(),
    panelSubscriptions: new Map(),
    subscriptions: [],
    refreshTimer: undefined,
    refreshInProgress: false,
    refreshRequested: false,
    needsFullRefresh: false,
    changeSequence: 0
  };

  session.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.toString() !== session.key) {
        return;
      }
      handleDocumentChange(session, event);
    }),
    vscode.workspace.onDidSaveTextDocument((savedDocument) => {
      if (savedDocument.uri.toString() === session.key) {
        session.changeSequence += 1;
        session.needsFullRefresh = true;
        queueSessionRefresh(session, 0);
      }
    })
  );

  const fileWatcher = createFastViewFileWatcher(document.uri);
  if (fileWatcher) {
    fileWatcher.onDidChange(() => {
      session.changeSequence += 1;
      session.needsFullRefresh = true;
      queueSessionRefresh(session);
    });
    fileWatcher.onDidCreate(() => {
      session.changeSequence += 1;
      session.needsFullRefresh = true;
      queueSessionRefresh(session);
    });
    fileWatcher.onDidDelete(() => {
      session.changeSequence += 1;
      session.needsFullRefresh = true;
      queueSessionRefresh(session);
    });
    session.subscriptions.push(fileWatcher);
  }
  return session;
}

function attachFastTablePanel(panel, session) {
  session.panels.add(panel);
  const messageSubscription = panel.webview.onDidReceiveMessage((message) => {
    if (message?.type === "webviewReady") {
      postSessionSnapshot(panel, session);
    }
  });
  session.panelSubscriptions.set(panel, messageSubscription);

  panel.onDidDispose(() => {
    session.panels.delete(panel);
    session.panelSubscriptions.get(panel)?.dispose();
    session.panelSubscriptions.delete(panel);
    if (!session.panels.size) {
      disposeFastViewSession(session);
    }
  });
}

function handleDocumentChange(session, event) {
  session.changeSequence += 1;
  if (!session.needsFullRefresh) {
    const metadataChange = applyMetadataOnlyChange(session, event);
    if (metadataChange) {
      session.tables = metadataChange.tables;
      session.lastText = metadataChange.lastText;
      session.documentVersion = metadataChange.documentVersion;
      queueSessionRefresh(session);
      return;
    }
  }
  session.needsFullRefresh = true;
  queueSessionRefresh(session);
}

function queueSessionRefresh(session, delay = FAST_VIEW_REFRESH_DELAY) {
  clearTimeout(session.refreshTimer);
  session.refreshTimer = setTimeout(() => refreshFastViewSession(session), delay);
}

async function refreshFastViewSession(session) {
  if (session.refreshInProgress) {
    session.refreshRequested = true;
    return;
  }
  session.refreshInProgress = true;
  const refreshSequence = session.changeSequence;
  try {
    if (session.needsFullRefresh) {
      const latestDocument = vscode.workspace.textDocuments.find((candidate) => candidate.uri.toString() === session.key);
      const text = latestDocument ? latestDocument.getText() : await readWorkspaceFile(session.uri);
      if (text === undefined) {
        return;
      }
      if (text !== session.lastText) {
        session.tables = prepareTables(extractMarkdownTables(text), session.tables);
        session.lastText = text;
      }
      session.documentVersion = latestDocument?.version ?? session.documentVersion + 1;
      session.needsFullRefresh = false;
      if (refreshSequence !== session.changeSequence) {
        session.needsFullRefresh = true;
        session.refreshRequested = true;
      }
    }
    publishSessionChanges(session);
  } finally {
    session.refreshInProgress = false;
    if (session.refreshRequested) {
      session.refreshRequested = false;
      queueSessionRefresh(session, 0);
    }
  }
}

function publishSessionChanges(session) {
  const diff = diffTableSets(session.publishedTables, session.tables);
  if (!diff.hasChanges) {
    return;
  }

  session.version += 1;
  session.updatedAt = Date.now();
  const message = {
    type: "tablesPatch",
    version: session.version,
    updatedAt: session.updatedAt,
    metadata: session.tables.map(getTableMetadata),
    changedTables: diff.changedTables.map(getTablePayload),
    removedIds: diff.removedIds
  };
  session.panels.forEach((panel) => panel.webview.postMessage(message));
  session.publishedTables = session.tables;
}

function postSessionSnapshot(panel, session) {
  panel.webview.postMessage({
    type: "tablesSnapshot",
    version: session.version,
    updatedAt: session.updatedAt,
    tables: session.tables.map(getTablePayload)
  });
}

function disposeFastViewSession(session) {
  clearTimeout(session.refreshTimer);
  session.subscriptions.forEach((subscription) => subscription.dispose());
  fastViewSessions.delete(session.key);
}

async function readWorkspaceFile(uri) {
  try {
    const bytes = await vscode.workspace.fs.readFile(uri);
    return Buffer.from(bytes).toString("utf8");
  } catch {
    return undefined;
  }
}

function createFastViewFileWatcher(uri) {
  if (uri.scheme !== "file") {
    return undefined;
  }
  const folder = vscode.Uri.file(path.dirname(uri.fsPath));
  const pattern = new vscode.RelativePattern(folder, path.basename(uri.fsPath));
  return vscode.workspace.createFileSystemWatcher(pattern);
}

function getNonce() {
  let text = "";
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let index = 0; index < 32; index += 1) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}

module.exports = {
  activate
};
