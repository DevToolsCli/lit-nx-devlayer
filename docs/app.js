(() => {
  const REPO = 'DevToolsCli/lit-nx-devlayer';
  const STORAGE_KEY = 'lit-nx-docs-theme';

  // ── Theme toggle ──────────────────────────────────────────────────────────
  const root = document.documentElement;
  const themeBtn = document.getElementById('theme-toggle');

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    if (themeBtn) {
      themeBtn.textContent = theme === 'dark' ? 'Tema claro' : 'Tema oscuro';
      themeBtn.setAttribute('aria-pressed', String(theme === 'light'));
    }
  }

  const savedTheme = localStorage.getItem(STORAGE_KEY);
  const initialTheme = savedTheme || 'dark';
  applyTheme(initialTheme);

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      localStorage.setItem(STORAGE_KEY, next);
      applyTheme(next);
    });
  }

  // ── Copy to clipboard ─────────────────────────────────────────────────────
  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    const prev = btn.textContent;
    btn.textContent = 'Copiado';
    btn.classList.add('copied');
    setTimeout(() => {
      btn.textContent = prev;
      btn.classList.remove('copied');
    }, 1600);
  }

  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-copy-target], [data-copy]');
    if (!btn) return;
    const direct = btn.getAttribute('data-copy');
    if (direct) {
      copyText(direct, btn);
      return;
    }
    const targetId = btn.getAttribute('data-copy-target');
    const el = targetId ? document.getElementById(targetId) : null;
    if (el) {
      copyText(el.textContent.trim(), btn);
    }
  });

  // ── Tab groups (npm/npx/bun and curl Linux/Windows) ───────────────────────
  document.querySelectorAll('[data-tab-group]').forEach((group) => {
    const buttons = Array.from(group.querySelectorAll('[role="tab"]'));
    const codeTarget = document.getElementById(group.getAttribute('data-code-target'));
    const noteTarget = document.getElementById(group.getAttribute('data-note-target'));

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        buttons.forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
        if (codeTarget) {
          codeTarget.textContent = btn.getAttribute('data-cmd') || '';
        }
        if (noteTarget) {
          noteTarget.textContent = btn.getAttribute('data-note') || '';
        }
      });
    });
  });

  // ── CLI command explorer ──────────────────────────────────────────────────
  const CLI_EXAMPLES = {
    project: {
      title: 'lit-nx project · Monorepo base Nx + Lit',
      cmd: 'lit-nx project frontend-web --scope @org --config-in package --json',
      output: `$ lit-nx project frontend-web --scope @org --config-in package
✓ Proyecto Nx + Lit "frontend-web" creado en ./frontend-web
  Scope: @org · Archivos: 7

frontend-web/
├── nx.json
├── package.json        # workspaces + "nx-lit" opcional
├── tsconfig.base.json
├── tsconfig.json
├── apps/.gitkeep
└── packages/.gitkeep`,
    },
    module: {
      title: 'lit-nx module · Paquete limpio sin boilerplate',
      cmd: 'lit-nx module login --type page --description "Pantalla de acceso"',
      output: `$ lit-nx module login --type page --description "Pantalla de acceso"
✓ Módulo @org/page-login creado en packages/page-login
  Componente inicial: <page-login> (12 archivos)

packages/page-login/
├── biome.json          # propio del paquete
├── tsconfig.json       # extends: ../../tsconfig.base.json
├── vite.config.ts      # limpio, sin plugins acoplados
├── package.json        # main/types -> ./src/index.ts
└── src/
    ├── index.ts        # export * from "./page-login";
    ├── page-login.ts
    ├── page.login.ts
    └── page-login.css`,
    },
    component: {
      title: 'lit-nx component · Terna vista / lógica / estilos',
      cmd: 'lit-nx component ui-login-card --dir packages/page-login/src --json',
      output: `$ lit-nx component ui-login-card --dir packages/page-login/src
✓ Componente <ui-login-card> creado en packages/page-login/src
  • [created] packages/page-login/src/ui-login-card.ts
  • [created] packages/page-login/src/ui.login-card.ts
  • [created] packages/page-login/src/ui-login-card.css
  • [updated] packages/page-login/src/index.ts`,
    },
    skills: {
      title: 'lit-nx skills · Catálogo desde GitHub Pages',
      cmd: 'lit-nx skills install ui-design-basics lit-component-triplet',
      output: `$ lit-nx skills list
Catálogo docs/skills/skills.json (fuente: remote)
  • ui-design-basics v1.0.0 — Guía base de diseño UI sobrio y accesible
  • lit-component-triplet v1.0.0 — Convención de terna Lit
  • lit-nx-workspace v1.0.0 — Flujo Nx + Lit + Vite + Biome

$ lit-nx skills install ui-design-basics lit-component-triplet
✓ Skill "ui-design-basics" instalada en .agents/skills/ui-design-basics
✓ Skill "lit-component-triplet" instalada en .agents/skills/lit-component-triplet`,
    },
    vscode: {
      title: 'lit-nx vscode · Extensión .vsix (local o Pages)',
      cmd: 'lit-nx vscode install --remote',
      output: `$ lit-nx vscode status
Editor: code (disponible)
Extensión: devtoolscli.lit-nx-devlayer
Versión en lit-nx: v0.1.0
Estado: instalada v0.1.0 (al día)

# Si deseas descargar el .vsix directo desde GitHub Pages:
$ lit-nx vscode install --remote
✓ Extensión devtoolscli.lit-nx-devlayer@0.1.0 instalada/actualizada en code (remote).`,
    },
    info: {
      title: 'lit-nx info · Inspección JSON para scripts y agentes',
      cmd: 'lit-nx info --json',
      output: `{
  "ok": true,
  "context": {
    "workspaceRoot": "/workspace/frontend-web",
    "configSource": "package.json",
    "config": { "scope": "@org", "packagesDir": "packages" },
    "packages": [
      { "name": "@org/page-login", "relativePath": "packages/page-login", "internalDeps": ["@org/module-auth"] },
      { "name": "@org/module-auth", "relativePath": "packages/module-auth", "internalDeps": [] }
    ]
  }
}`,
    },
  };

  const cliTitle = document.getElementById('cli-panel-title');
  const cliCode = document.getElementById('cli-panel-code');
  const cliCopy = document.getElementById('cli-panel-copy');
  const cliTabs = Array.from(document.querySelectorAll('[data-cli-tab]'));

  function selectCliTab(key) {
    const item = CLI_EXAMPLES[key];
    if (!item) return;
    cliTabs.forEach((t) =>
      t.setAttribute('aria-selected', String(t.getAttribute('data-cli-tab') === key))
    );
    if (cliTitle) cliTitle.textContent = item.title;
    if (cliCode) cliCode.textContent = item.output;
    if (cliCopy) cliCopy.setAttribute('data-copy', item.cmd);
  }

  cliTabs.forEach((tab) => {
    tab.addEventListener('click', () => selectCliTab(tab.getAttribute('data-cli-tab')));
  });
  selectCliTab('module');

  // ── Live GitHub release badge ─────────────────────────────────────────────
  const releaseBadge = document.getElementById('release-badge');
  fetch(`https://api.github.com/repos/${REPO}/releases/latest`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data && data.tag_name && releaseBadge) {
        releaseBadge.textContent = data.tag_name;
      }
    })
    .catch(() => {
      // keep default version label
    });

  // ── Live skills catalog from ./skills/skills.json ─────────────────────────
  const skillsGrid = document.getElementById('skills-grid');
  if (skillsGrid) {
    fetch('./skills/skills.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data || !Array.isArray(data.skills)) return;
        skillsGrid.innerHTML = '';
        for (const skill of data.skills) {
          const card = document.createElement('article');
          card.className = 'skill-card';
          const cmd = `lit-nx skills install ${skill.id}`;
          card.innerHTML = `
            <div class="skill-top">
              <span class="skill-id">${skill.id}</span>
              <span class="skill-ver">v${skill.version}</span>
            </div>
            <p>${skill.description}</p>
            <div class="skill-tags">${(skill.tags || []).map((t) => `<span class="tag">${t}</span>`).join('')}</div>
            <div class="hero-cta-row" style="margin-top:auto;padding-top:6px;">
              <button class="copy-btn" type="button" data-copy="${cmd}">Copiar comando</button>
              <a class="icon-btn" href="./skills/${skill.id}/SKILL.md">Ver SKILL.md</a>
            </div>
          `;
          skillsGrid.appendChild(card);
        }
      })
      .catch(() => {
        // static fallback remains visible
      });
  }
})();
