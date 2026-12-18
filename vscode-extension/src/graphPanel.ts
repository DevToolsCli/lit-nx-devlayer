import crypto from 'node:crypto';
import path from 'node:path';
import * as vscode from 'vscode';
import type { WorkspaceIndex } from './workspace.ts';

export interface GraphPanelCallbacks {
  onRefresh: () => WorkspaceIndex | null;
  onCreateComponentInDir: (targetDir: string) => void;
  onChangeModuleMode: (packageName: string) => void;
  onRenameModule: (packageName: string) => void;
  onDiagnoseWorkspace: () => void;
  onSyncViteTemplate: () => void;
}

export class DependencyGraphPanel {
  public static current: DependencyGraphPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private index: WorkspaceIndex;

  private constructor(
    panel: vscode.WebviewPanel,
    index: WorkspaceIndex,
    private readonly callbacks: GraphPanelCallbacks
  ) {
    this.panel = panel;
    this.index = index;
    this.panel.webview.html = this.buildHtml(this.panel.webview);

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

    this.panel.webview.onDidReceiveMessage(
      async (msg: { type?: string; absPath?: string; entryPoint?: string | null; packageName?: string }) => {
        if (msg.type === 'ready') {
          this.postGraphData();
          return;
        }
        if (msg.type === 'refresh') {
          const updated = this.callbacks.onRefresh();
          if (updated) {
            this.index = updated;
            this.postGraphData();
          }
          return;
        }
        if (msg.type === 'openPackageJson' && msg.absPath) {
          const doc = await vscode.workspace.openTextDocument(
            vscode.Uri.file(path.join(msg.absPath, 'package.json'))
          );
          await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
          return;
        }
        if (msg.type === 'openEntry' && msg.entryPoint) {
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(msg.entryPoint));
          await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
          return;
        }
        if (msg.type === 'createComponent' && msg.absPath) {
          this.callbacks.onCreateComponentInDir(path.join(msg.absPath, 'src'));
          return;
        }
        if (msg.type === 'changeMode' && msg.packageName) {
          this.callbacks.onChangeModuleMode(msg.packageName);
          return;
        }
        if (msg.type === 'renameModule' && msg.packageName) {
          this.callbacks.onRenameModule(msg.packageName);
          return;
        }
        if (msg.type === 'diagnose') {
          this.callbacks.onDiagnoseWorkspace();
          return;
        }
        if (msg.type === 'syncViteTemplate') {
          this.callbacks.onSyncViteTemplate();
        }
      },
      null,
      this.disposables
    );
  }

  public static createOrShow(index: WorkspaceIndex, callbacks: GraphPanelCallbacks): void {
    if (DependencyGraphPanel.current) {
      DependencyGraphPanel.current.update(index);
      DependencyGraphPanel.current.panel.reveal(vscode.ViewColumn.Beside);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'litNxDependencyGraph',
      `lit-nx · Grafo (${index.workspaceName})`,
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      }
    );

    DependencyGraphPanel.current = new DependencyGraphPanel(panel, index, callbacks);
  }

  public update(index: WorkspaceIndex): void {
    this.index = index;
    this.panel.title = `lit-nx · Grafo (${index.workspaceName})`;
    this.postGraphData();
  }

  private postGraphData(): void {
    void this.panel.webview.postMessage({
      type: 'graphData',
      payload: this.index,
    });
  }

  private dispose(): void {
    DependencyGraphPanel.current = undefined;
    while (this.disposables.length > 0) {
      this.disposables.pop()?.dispose();
    }
  }

  private buildHtml(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    const csp = [
      `default-src 'none'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    return `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>lit-nx Dependency Graph</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: var(--vscode-editor-background, #141415);
      --surface: var(--vscode-sideBar-background, #19191b);
      --surface-raised: var(--vscode-input-background, #232325);
      --border: var(--vscode-panel-border, rgba(128,128,128,0.22));
      --fg: var(--vscode-editor-foreground, #ededed);
      --fg-muted: var(--vscode-descriptionForeground, #9a9aa0);
      --accent: var(--vscode-focusBorder, #3794ff);
      --btn-bg: var(--vscode-button-background, #0f6cbd);
      --btn-fg: var(--vscode-button-foreground, #ffffff);
      --btn-sec-bg: var(--vscode-button-secondaryBackground, rgba(128,128,128,0.18));
      --btn-sec-fg: var(--vscode-button-secondaryForeground, #ededed);
      --danger: var(--vscode-errorForeground, #e5484d);
      --ok: var(--vscode-testing-iconPassed, #4cc38a);
    }

    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      width: 100%;
      overflow: hidden;
      background: var(--bg);
      color: var(--fg);
      font-family: var(--vscode-font-family, system-ui, -apple-system, sans-serif);
      font-size: 13px;
    }

    .app {
      display: grid;
      grid-template-rows: auto 1fr;
      height: 100%;
      width: 100%;
    }

    .toolbar {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--border);
      background: var(--surface);
      flex-wrap: wrap;
    }

    .title {
      font-weight: 600;
      margin-right: 4px;
    }

    .meta {
      color: var(--fg-muted);
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }

    .cycle-pill {
      color: var(--danger);
      border: 1px solid var(--danger);
      border-radius: 4px;
      padding: 1px 6px;
      font-size: 11px;
      font-weight: 500;
    }

    .spacer { flex: 1; }

    .search {
      background: var(--surface-raised);
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 4px 8px;
      font-size: 12px;
      min-width: 160px;
    }
    .search:focus { outline: 1px solid var(--accent); border-color: var(--accent); }

    button {
      background: var(--btn-sec-bg);
      color: var(--btn-sec-fg);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 4px 8px;
      font-size: 12px;
      cursor: pointer;
    }
    button:hover { border-color: var(--accent); }
    button.primary {
      background: var(--btn-bg);
      color: var(--btn-fg);
      border-color: transparent;
    }

    .body {
      display: grid;
      grid-template-columns: 1fr 270px;
      height: 100%;
      min-height: 0;
    }

    @media (max-width: 720px) {
      .body {
        grid-template-columns: 1fr;
        grid-template-rows: 1fr 220px;
      }
    }

    .canvas-wrap {
      position: relative;
      overflow: auto;
      background: var(--bg);
    }

    svg {
      display: block;
      min-width: 100%;
      min-height: 100%;
    }

    .edge {
      fill: none;
      stroke: var(--fg-muted);
      stroke-opacity: 0.45;
      stroke-width: 1.5;
      transition: stroke-opacity 140ms ease, stroke 140ms ease;
    }
    .edge.highlight-out { stroke: var(--accent); stroke-opacity: 0.95; stroke-width: 2; }
    .edge.highlight-in { stroke: var(--ok); stroke-opacity: 0.95; stroke-width: 2; }
    .edge.cycle { stroke: var(--danger); stroke-opacity: 0.9; stroke-dasharray: 4 3; }
    .edge.dimmed { stroke-opacity: 0.1; }

    .node { cursor: pointer; transition: opacity 140ms ease; }
    .node.dimmed { opacity: 0.28; }
    .node rect {
      fill: var(--surface);
      stroke: var(--border);
      stroke-width: 1.25;
      rx: 8;
    }
    .node:hover rect { stroke: var(--accent); }
    .node.selected rect { stroke: var(--accent); stroke-width: 2; fill: var(--surface-raised); }
    .node.cycle rect { stroke: var(--danger); }

    .node-name {
      fill: var(--fg);
      font-size: 12px;
      font-weight: 600;
    }
    .node-path {
      fill: var(--fg-muted);
      font-size: 11px;
    }
    .node-badge {
      fill: var(--fg-muted);
      font-size: 10px;
      font-family: var(--vscode-editor-font-family, monospace);
    }

    .inspector {
      border-left: 1px solid var(--border);
      background: var(--surface);
      padding: 12px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .ins-title { font-size: 14px; font-weight: 600; word-break: break-word; }
    .ins-sub { color: var(--fg-muted); font-size: 12px; font-family: var(--vscode-editor-font-family, monospace); }
    .ins-desc { font-size: 12px; color: var(--fg); line-height: 1.4; }
    .ins-section h4 {
      margin: 0 0 6px 0;
      font-size: 11px;
      font-weight: 600;
      color: var(--fg-muted);
    }
    .ins-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .dep-list { display: flex; flex-direction: column; gap: 4px; }
    .dep-link {
      text-align: left;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11px;
      padding: 4px 6px;
    }
    .scripts {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .script-tag {
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11px;
      padding: 2px 6px;
      border-radius: 4px;
      border: 1px solid var(--border);
      color: var(--fg-muted);
    }
    .empty {
      padding: 24px;
      color: var(--fg-muted);
    }
  </style>
</head>
<body>
  <div class="app">
    <div class="toolbar">
      <span class="title" id="ws-title">lit-nx · Grafo</span>
      <span class="meta" id="ws-meta">Cargando...</span>
      <span class="cycle-pill" id="ws-cycles" style="display:none"></span>
      <button id="diagnose" title="Diagnosticar y reparar tsconfig y modos">Config</button>
      <button id="vite-template" title="Gestionar y sincronizar vite.template.ts">Vite template</button>
      <span class="spacer"></span>
      <input class="search" id="search" type="text" placeholder="Filtrar paquetes..." />
      <button id="zoom-out" title="Alejar">−</button>
      <button id="zoom-reset" title="Restablecer zoom">100%</button>
      <button id="zoom-in" title="Acercar">+</button>
      <button id="refresh">Refrescar</button>
    </div>

    <div class="body">
      <div class="canvas-wrap" id="canvas-wrap">
        <svg id="graph-svg" xmlns="http://www.w3.org/2000/svg"></svg>
      </div>
      <aside class="inspector" id="inspector">
        <div class="empty">Haz clic en un paquete del grafo para ver sus dependencias y acciones rápidas.</div>
      </aside>
    </div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    let graphData = null;
    let selectedName = null;
    let filterText = '';
    let zoom = 1;

    const svg = document.getElementById('graph-svg');
    const inspector = document.getElementById('inspector');
    const titleEl = document.getElementById('ws-title');
    const metaEl = document.getElementById('ws-meta');
    const cyclesEl = document.getElementById('ws-cycles');
    const searchEl = document.getElementById('search');

    document.getElementById('refresh').addEventListener('click', () => {
      vscode.postMessage({ type: 'refresh' });
    });
    document.getElementById('diagnose').addEventListener('click', () => {
      vscode.postMessage({ type: 'diagnose' });
    });
    document.getElementById('vite-template').addEventListener('click', () => {
      vscode.postMessage({ type: 'syncViteTemplate' });
    });
    document.getElementById('zoom-in').addEventListener('click', () => {
      zoom = Math.min(2, +(zoom + 0.15).toFixed(2));
      render();
    });
    document.getElementById('zoom-out').addEventListener('click', () => {
      zoom = Math.max(0.5, +(zoom - 0.15).toFixed(2));
      render();
    });
    document.getElementById('zoom-reset').addEventListener('click', () => {
      zoom = 1;
      render();
    });
    searchEl.addEventListener('input', (e) => {
      filterText = e.target.value.trim().toLowerCase();
      render();
    });

    function computeLayers(pkgs) {
      const byName = new Map(pkgs.map((p) => [p.name, p]));
      const memo = new Map();
      const visiting = new Set();

      function depth(name) {
        if (memo.has(name)) return memo.get(name);
        if (visiting.has(name)) return 0;
        visiting.add(name);
        const pkg = byName.get(name);
        if (!pkg || pkg.internalDeps.length === 0) {
          visiting.delete(name);
          memo.set(name, 0);
          return 0;
        }
        let maxChild = 0;
        for (const dep of pkg.internalDeps) {
          if (byName.has(dep)) {
            maxChild = Math.max(maxChild, depth(dep) + 1);
          }
        }
        visiting.delete(name);
        memo.set(name, maxChild);
        return maxChild;
      }

      const maxLayer = pkgs.reduce((acc, p) => Math.max(acc, depth(p.name)), 0);
      const columns = new Map();
      for (const pkg of pkgs) {
        // Put top-level consumers (highest depth) on the left, leaf libs on the right
        const col = maxLayer - depth(pkg.name);
        if (!columns.has(col)) columns.set(col, []);
        columns.get(col).push(pkg);
      }
      return { columns, maxLayer };
    }

    function escapeHtml(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function renderInspector() {
      if (!graphData || !selectedName) {
        inspector.innerHTML = '<div class="empty">Haz clic en un paquete del grafo para ver sus dependencias y acciones rápidas.</div>';
        return;
      }
      const pkg = graphData.packages.find((p) => p.name === selectedName);
      if (!pkg) return;

      const depsHtml = pkg.internalDeps.length
        ? pkg.internalDeps.map((d) => '<button class="dep-link" data-select="' + escapeHtml(d) + '">→ ' + escapeHtml(d) + '</button>').join('')
        : '<span class="meta">Sin dependencias internas</span>';

      const usedByHtml = pkg.dependents.length
        ? pkg.dependents.map((d) => '<button class="dep-link" data-select="' + escapeHtml(d) + '">← ' + escapeHtml(d) + '</button>').join('')
        : '<span class="meta">Ningún paquete depende de este</span>';

      const scripts = Object.keys(pkg.scripts || {});
      const scriptsHtml = scripts.length
        ? scripts.map((s) => '<span class="script-tag">' + escapeHtml(s) + '</span>').join('')
        : '<span class="meta">Sin scripts</span>';

      const modeLabel =
        pkg.mode === 'external'
          ? 'Librería externa (compilable)'
          : pkg.mode === 'incongruent'
            ? '⚠ Configuración incongruente'
            : 'Librería interna (monorepo)';

      const issuesHtml = (pkg.configIssues && pkg.configIssues.length)
        ? '<div class="ins-section"><h4>Incongruencias (' + pkg.configIssues.length + ')</h4><div class="dep-list">' +
            pkg.configIssues.map((iss) => '<div class="meta">' + (iss.severity === 'error' ? '✖ ' : '⚠ ') + escapeHtml(iss.message) + '</div>').join('') +
          '</div></div>'
        : '';

      inspector.innerHTML =
        '<div>' +
          '<div class="ins-title">' + escapeHtml(pkg.name) + '</div>' +
          '<div class="ins-sub">' + escapeHtml(pkg.relativePath) + ' · ' + escapeHtml(modeLabel) + '</div>' +
        '</div>' +
        (pkg.description ? '<div class="ins-desc">' + escapeHtml(pkg.description) + '</div>' : '') +
        '<div class="ins-actions">' +
          '<button class="primary" id="act-pkg">Abrir package.json</button>' +
          (pkg.entryPoint ? '<button id="act-entry">Abrir entrada</button>' : '') +
          '<button id="act-rename">Renombrar módulo</button>' +
          '<button id="act-mode">Cambiar modo</button>' +
          '<button id="act-comp">Nuevo componente Lit</button>' +
        '</div>' +
        issuesHtml +
        '<div class="ins-section"><h4>Depende de (' + pkg.internalDeps.length + ')</h4><div class="dep-list">' + depsHtml + '</div></div>' +
        '<div class="ins-section"><h4>Usado por (' + pkg.dependents.length + ')</h4><div class="dep-list">' + usedByHtml + '</div></div>' +
        '<div class="ins-section"><h4>Scripts</h4><div class="scripts">' + scriptsHtml + '</div></div>';

      document.getElementById('act-pkg')?.addEventListener('click', () => {
        vscode.postMessage({ type: 'openPackageJson', absPath: pkg.absPath });
      });
      document.getElementById('act-entry')?.addEventListener('click', () => {
        vscode.postMessage({ type: 'openEntry', entryPoint: pkg.entryPoint });
      });
      document.getElementById('act-rename')?.addEventListener('click', () => {
        vscode.postMessage({ type: 'renameModule', packageName: pkg.name });
      });
      document.getElementById('act-mode')?.addEventListener('click', () => {
        vscode.postMessage({ type: 'changeMode', packageName: pkg.name });
      });
      document.getElementById('act-comp')?.addEventListener('click', () => {
        vscode.postMessage({ type: 'createComponent', absPath: pkg.absPath });
      });
      inspector.querySelectorAll('[data-select]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedName = btn.getAttribute('data-select');
          render();
        });
      });
    }

    function render() {
      if (!graphData) return;
      document.getElementById('zoom-reset').textContent = Math.round(zoom * 100) + '%';

      const allPackages = graphData.packages;
      const filtered = filterText
        ? allPackages.filter(
            (p) =>
              p.name.toLowerCase().includes(filterText) ||
              p.relativePath.toLowerCase().includes(filterText)
          )
        : allPackages;

      const edgeCount = allPackages.reduce((acc, p) => acc + p.internalDeps.length, 0);
      titleEl.textContent = graphData.workspaceName;
      metaEl.textContent = allPackages.length + ' paquetes · ' + edgeCount + ' enlaces';

      const diagnoseBtn = document.getElementById('diagnose');
      const cfgIssues = graphData.configIssues || [];
      if (cfgIssues.length > 0) {
        diagnoseBtn.textContent = '⚠ Config (' + cfgIssues.length + ')';
      } else {
        diagnoseBtn.textContent = '✓ Config OK';
      }

      const viteBtn = document.getElementById('vite-template');
      if (!graphData.viteTemplateExists) {
        viteBtn.textContent = '+ vite.template.ts';
      } else if (graphData.viteTemplateOutdatedCount > 0) {
        viteBtn.textContent = '↻ Vite (' + graphData.viteTemplateOutdatedCount + ')';
      } else {
        viteBtn.textContent = '✓ Vite template';
      }

      if (graphData.cycles && graphData.cycles.length > 0) {
        cyclesEl.style.display = 'inline-block';
        cyclesEl.textContent = graphData.cycles.length + ' ciclo(s)';
      } else {
        cyclesEl.style.display = 'none';
      }

      if (filtered.length === 0) {
        svg.innerHTML = '';
        renderInspector();
        return;
      }

      const cycleNodes = new Set((graphData.cycles || []).flat());
      const { columns, maxLayer } = computeLayers(filtered);

      const nodeW = 216;
      const nodeH = 62;
      const colGap = 76;
      const rowGap = 24;
      const padX = 32;
      const padY = 28;

      const positions = new Map();
      let maxRows = 1;
      for (let col = 0; col <= maxLayer; col++) {
        const list = columns.get(col) || [];
        maxRows = Math.max(maxRows, list.length);
        list.forEach((pkg, rowIdx) => {
          positions.set(pkg.name, {
            x: padX + col * (nodeW + colGap),
            y: padY + rowIdx * (nodeH + rowGap),
            pkg,
          });
        });
      }

      const totalW = Math.max(640, padX * 2 + (maxLayer + 1) * nodeW + maxLayer * colGap);
      const totalH = Math.max(420, padY * 2 + maxRows * nodeH + Math.max(0, maxRows - 1) * rowGap);

      const selectedPkg = selectedName ? filtered.find((p) => p.name === selectedName) : null;
      const relatedSet = new Set();
      if (selectedPkg) {
        relatedSet.add(selectedPkg.name);
        selectedPkg.internalDeps.forEach((d) => relatedSet.add(d));
        selectedPkg.dependents.forEach((d) => relatedSet.add(d));
      }

      let edgesMarkup = '';
      for (const pkg of filtered) {
        const from = positions.get(pkg.name);
        if (!from) continue;
        for (const dep of pkg.internalDeps) {
          const to = positions.get(dep);
          if (!to) continue;
          const x1 = from.x + nodeW;
          const y1 = from.y + nodeH / 2;
          const x2 = to.x;
          const y2 = to.y + nodeH / 2;
          const dx = Math.max(36, Math.abs(x2 - x1) * 0.45);
          const d = 'M ' + x1 + ' ' + y1 + ' C ' + (x1 + dx) + ' ' + y1 + ', ' + (x2 - dx) + ' ' + y2 + ', ' + x2 + ' ' + y2;

          let cls = 'edge';
          let marker = 'url(#arrow-default)';
          const isCycle = cycleNodes.has(pkg.name) && cycleNodes.has(dep);
          if (selectedPkg) {
            if (pkg.name === selectedPkg.name) {
              cls += ' highlight-out';
              marker = 'url(#arrow-accent)';
            } else if (dep === selectedPkg.name) {
              cls += ' highlight-in';
              marker = 'url(#arrow-ok)';
            } else {
              cls += ' dimmed';
            }
          } else if (isCycle) {
            cls += ' cycle';
            marker = 'url(#arrow-danger)';
          }
          edgesMarkup += '<path class="' + cls + '" d="' + d + '" marker-end="' + marker + '" />';
        }
      }

      let nodesMarkup = '';
      for (const [name, pos] of positions.entries()) {
        const pkg = pos.pkg;
        const isSelected = selectedName === name;
        const isDimmed = Boolean(selectedPkg && !relatedSet.has(name));
        const isCycle = cycleNodes.has(name);
        const cls = 'node' + (isSelected ? ' selected' : '') + (isDimmed ? ' dimmed' : '') + (isCycle ? ' cycle' : '');
        const label = name.length > 26 ? name.slice(0, 25) + '…' : name;
        const rel = pkg.relativePath.length > 28 ? pkg.relativePath.slice(0, 27) + '…' : pkg.relativePath;
        const modeShort =
          pkg.mode === 'external' ? 'ext' : pkg.mode === 'incongruent' ? '⚠' : 'int';
        const badge = modeShort + ' · →' + pkg.internalDeps.length + '  ←' + pkg.dependents.length;

        nodesMarkup +=
          '<g class="' + cls + '" data-node="' + escapeHtml(name) + '" transform="translate(' + pos.x + ',' + pos.y + ')">' +
            '<rect width="' + nodeW + '" height="' + nodeH + '" />' +
            '<text class="node-name" x="12" y="23">' + escapeHtml(label) + '</text>' +
            '<text class="node-path" x="12" y="40">' + escapeHtml(rel) + '</text>' +
            '<text class="node-badge" x="' + (nodeW - 12) + '" y="52" text-anchor="end">' + escapeHtml(badge) + '</text>' +
          '</g>';
      }

      svg.setAttribute('width', String(Math.round(totalW * zoom)));
      svg.setAttribute('height', String(Math.round(totalH * zoom)));
      svg.setAttribute('viewBox', '0 0 ' + totalW + ' ' + totalH);
      svg.innerHTML =
        '<defs>' +
          '<marker id="arrow-default" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--fg-muted)" opacity="0.7" /></marker>' +
          '<marker id="arrow-accent" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent)" /></marker>' +
          '<marker id="arrow-ok" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--ok)" /></marker>' +
          '<marker id="arrow-danger" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--danger)" /></marker>' +
        '</defs>' +
        '<g>' + edgesMarkup + '</g>' +
        '<g>' + nodesMarkup + '</g>';

      svg.querySelectorAll('[data-node]').forEach((el) => {
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const name = el.getAttribute('data-node');
          selectedName = selectedName === name ? null : name;
          render();
        });
      });

      renderInspector();
    }

    svg.addEventListener('click', () => {
      if (selectedName) {
        selectedName = null;
        render();
      }
    });

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg && msg.type === 'graphData') {
        graphData = msg.payload;
        if (selectedName && !graphData.packages.some((p) => p.name === selectedName)) {
          selectedName = null;
        }
        render();
      }
    });

    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
  }
}
