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
      title: 'lit-nx module / rename-module / mode · Gestión de módulos',
      cmd: 'lit-nx rename-module page-login auth --type page --dry-run',
      output: `$ lit-nx module login --type page --mode internal
✓ Módulo @org/page-login [internal] creado en packages/page-login
  Componente inicial: <page-login> (12 archivos · vite.config.ts desde vite.template.ts)

# Renombrar módulo (carpeta, package.json, imports, dependencias, hierarchyIds y componente principal):
$ lit-nx rename-module page-login auth --type page
✓ Módulo renombrado: @org/page-login → @org/page-auth
  Carpeta: packages/page-login → packages/page-auth (5 archivo(s), 11 cambio(s))
  Componente principal: <page-login> → <page-auth>

# Cambiar entre módulo interno y librería externa compilable sin perder plugins de Vite:
$ lit-nx mode page-auth --to external`,
    },
    component: {
      title: 'lit-nx component / migrate · Terna en carpeta + IDs jerárquicos',
      cmd: 'lit-nx component target-card --dir packages/page-login/src/target-card --with-id --rename-dir',
      output: `$ lit-nx component target-card --dir packages/page-login/src/target-card --with-id --rename-dir
✓ Componente <target-card-k4> creado en packages/page-login/src/target-card-k4
  • [created] packages/page-login/src/target-card-k4/target-card-k4.ts
  • [created] packages/page-login/src/target-card-k4/target.card-k4.ts
  • [created] packages/page-login/src/target-card-k4/target-card-k4.css

# Migrar un componente existente actualizando referencias en todo el proyecto:
$ lit-nx migrate motor-modal --rename-files --dry-run
[DRY-RUN] Vista previa: 1 componente(s) · 4 referencia(s) en 2 archivo(s)
  • <motor-modal> → <motor-modal-m7> (@org/registro-vehiculos)`,
    },
    doctor: {
      title: 'lit-nx doctor · Diagnóstico y reparación de tsconfig y modos',
      cmd: 'lit-nx doctor --fix --strategy standardize-base',
      output: `$ lit-nx doctor
Diagnóstico workspace (6 paquetes · 2 error(es) · 2 aviso(s))
  ✖ [tsconfig.base.json] (BASE_EMIT_FLAGS_CONFLICT) composite/declarationMap en raíz
  ✖ [packages/page-login/tsconfig.json] (PKG_DECLARATION_MAP_CONFLICT) TS5069

Opciones de solución:
  • lit-nx doctor --fix --strategy standardize-base   (Recomendada: base Lit limpia)
  • lit-nx doctor --fix --strategy override-packages  (Sin tocar tsconfig.base.json)`,
    },
    viteTemplate: {
      title: 'lit-nx vite-template · Plantilla compartida para módulos',
      cmd: 'lit-nx vite-template sync',
      output: `$ lit-nx vite-template init --from page-login
✓ vite.template.ts creado desde @org/page-login

# Propaga cambios a packages/* preservando build.lib en librerías externas:
$ lit-nx vite-template sync
✓ Sincronizado desde vite.template.ts: 4 actualizados · 0 creados · 2 sin cambios`,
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
      title: 'lit-nx vscode · Extensión .vsix (local, Pages y perfiles)',
      cmd: 'lit-nx vscode install --remote --profile "mi-perfil"',
      output: `$ lit-nx vscode status --profile "mi-perfil"
Editor: code (disponible)
Perfil: mi-perfil
Extensión: devtoolscli.lit-nx-devlayer
Versión en lit-nx: v0.4.4
Estado: instalada v0.4.4 (al día)

# Instalar desde GitHub Pages en un perfil específico de VS Code:
$ lit-nx vscode install --remote --profile "mi-perfil"
✓ Extensión devtoolscli.lit-nx-devlayer@0.4.4 instalada/actualizada en code [perfil: mi-perfil] (remote).`,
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

  // ── Extension 4-tab card (#extension) ─────────────────────────────────────
  const extTabs = Array.from(document.querySelectorAll('[data-ext-tab]'));
  const extPanels = Array.from(document.querySelectorAll('[data-ext-panel]'));
  extTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const key = tab.getAttribute('data-ext-tab');
      extTabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
      extPanels.forEach((p) => {
        p.hidden = p.getAttribute('data-ext-panel') !== key;
      });
    });
  });

  // ── VS Code Profile command generator (#extension-perfil) ────────────────
  const VSIX_PAGES_URL = 'https://devtoolscli.github.io/lit-nx-devlayer/lit-nx-vscode.vsix';
  const INSTALL_VSCODE_SH_URL = 'https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.sh';
  const INSTALL_VSCODE_PS1_URL = 'https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.ps1';
  const EXAMPLE_PROFILE = 'mi-perfil';

  function escapePs(value) {
    return value.replace(/`/g, '``').replace(/"/g, '`"').replace(/\$/g, '`$');
  }

  function escapeCmd(value) {
    return value.replace(/"/g, '').replace(/%/g, '%%');
  }

  function escapeBash(value) {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`');
  }

  const profileInput = document.getElementById('profile-name-input');
  const profileClearBtn = document.getElementById('profile-clear-btn');
  const profileBadge = document.getElementById('profile-status-badge');
  const profileEditorSelect = document.getElementById('profile-editor-select');
  const profileTabs = Array.from(document.querySelectorAll('[data-profile-tab]'));
  const profilePrimaryLabel = document.getElementById('profile-primary-label');
  const profilePrimaryPrompt = document.getElementById('profile-primary-prompt');
  const profilePrimaryCmd = document.getElementById('profile-primary-cmd');
  const profileSecondaryLabel = document.getElementById('profile-secondary-label');
  const profileSecondaryPrompt = document.getElementById('profile-secondary-prompt');
  const profileSecondaryCmd = document.getElementById('profile-secondary-cmd');

  let activeProfileTab = 'ps';

  function renderProfileCommands() {
    if (!profilePrimaryCmd || !profileSecondaryCmd) return;
    const rawName = (profileInput ? profileInput.value : '').trim();
    const isCustom = rawName.length > 0;
    const profileName = isCustom ? rawName : EXAMPLE_PROFILE;
    const editor = (profileEditorSelect ? profileEditorSelect.value : 'code') || 'code';
    const editorFlag = editor === 'code' ? '' : ` --editor ${editor}`;
    const psEditorFlag = editor === 'code' ? '' : ` -Editor ${editor}`;

    if (profileClearBtn) {
      profileClearBtn.hidden = !isCustom;
    }
    if (profileBadge) {
      profileBadge.textContent = isCustom
        ? `Perfil: ${profileName}`
        : `Ejemplo: ${EXAMPLE_PROFILE}`;
      profileBadge.setAttribute('data-state', isCustom ? 'active' : 'example');
    }

    if (activeProfileTab === 'ps') {
      const psProfile = escapePs(profileName);
      if (profilePrimaryLabel) {
        profilePrimaryLabel.textContent =
          'Con el instalador automático install-vscode.ps1 (sin | iex)';
      }
      if (profilePrimaryPrompt) profilePrimaryPrompt.textContent = 'PS>';
      profilePrimaryCmd.textContent = `curl.exe -fsSL ${INSTALL_VSCODE_PS1_URL} -o "$env:TEMP\\install-vscode.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\\install-vscode.ps1"${psEditorFlag} -Profile "${psProfile}"`;

      if (profileSecondaryLabel) {
        profileSecondaryLabel.textContent = 'Descargar e instalar el .vsix directamente (1 línea)';
      }
      if (profileSecondaryPrompt) profileSecondaryPrompt.textContent = 'PS>';
      profileSecondaryCmd.textContent = `curl.exe -fsSL ${VSIX_PAGES_URL} -o "$env:TEMP\\lit-nx-vscode.vsix"; ${editor} --profile "${psProfile}" --install-extension "$env:TEMP\\lit-nx-vscode.vsix" --force`;
    } else if (activeProfileTab === 'cmd') {
      const cmdProfile = escapeCmd(profileName);
      if (profilePrimaryLabel) {
        profilePrimaryLabel.textContent =
          '1 línea — descarga el .vsix en %TEMP% e instala en tu perfil';
      }
      if (profilePrimaryPrompt) profilePrimaryPrompt.textContent = 'C:\\>';
      profilePrimaryCmd.textContent = `curl.exe -fsSL ${VSIX_PAGES_URL} -o "%TEMP%\\lit-nx-vscode.vsix" && ${editor} --profile "${cmdProfile}" --install-extension "%TEMP%\\lit-nx-vscode.vsix" --force`;

      if (profileSecondaryLabel) {
        profileSecondaryLabel.textContent = 'Si ya descargaste lit-nx-vscode.vsix en %TEMP%';
      }
      if (profileSecondaryPrompt) profileSecondaryPrompt.textContent = 'C:\\>';
      profileSecondaryCmd.textContent = `${editor} --profile "${cmdProfile}" --install-extension "%TEMP%\\lit-nx-vscode.vsix" --force`;
    } else if (activeProfileTab === 'sh') {
      const bashProfile = escapeBash(profileName);
      if (profilePrimaryLabel) {
        profilePrimaryLabel.textContent = 'Con el instalador automático install-vscode.sh';
      }
      if (profilePrimaryPrompt) profilePrimaryPrompt.textContent = '$';
      profilePrimaryCmd.textContent = `curl -fsSL ${INSTALL_VSCODE_SH_URL} | bash -s --${editorFlag} --profile "${bashProfile}"`;

      if (profileSecondaryLabel) {
        profileSecondaryLabel.textContent =
          '1 línea — descarga el .vsix en /tmp e instala en tu perfil';
      }
      if (profileSecondaryPrompt) profileSecondaryPrompt.textContent = '$';
      profileSecondaryCmd.textContent = `curl -fsSL ${VSIX_PAGES_URL} -o /tmp/lit-nx-vscode.vsix && ${editor} --profile "${bashProfile}" --install-extension /tmp/lit-nx-vscode.vsix --force`;
    } else {
      const bashProfile = escapeBash(profileName);
      if (profilePrimaryLabel) {
        profilePrimaryLabel.textContent = 'Selector interactivo de perfiles detectados en tu equipo';
      }
      if (profilePrimaryPrompt) profilePrimaryPrompt.textContent = '$';
      profilePrimaryCmd.textContent = `lit-nx vscode select-profile${editorFlag}`;

      if (profileSecondaryLabel) {
        profileSecondaryLabel.textContent = 'Instalar directamente en el perfil vía CLI lit-nx';
      }
      if (profileSecondaryPrompt) profileSecondaryPrompt.textContent = '$';
      profileSecondaryCmd.textContent = `lit-nx vscode install${editorFlag} --profile "${bashProfile}"`;
    }
  }

  profileTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      activeProfileTab = tab.getAttribute('data-profile-tab') || 'ps';
      profileTabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
      renderProfileCommands();
    });
  });

  if (profileInput) {
    profileInput.addEventListener('input', renderProfileCommands);
  }
  if (profileEditorSelect) {
    profileEditorSelect.addEventListener('change', renderProfileCommands);
  }
  if (profileClearBtn && profileInput) {
    profileClearBtn.addEventListener('click', () => {
      profileInput.value = '';
      profileInput.focus();
      renderProfileCommands();
    });
  }
  renderProfileCommands();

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
