import fs from 'node:fs';
import path from 'node:path';

export interface ToggleExposureResult {
  changed: boolean;
  exposed: boolean;
  indexPath: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildTargetImportCandidates(relFromSrcNoExt: string): string[] {
  const normalized = relFromSrcNoExt.replace(/\\/g, '/').replace(/^\.\//, '');
  const list = [`./${normalized}`, `./${normalized}.ts`, `./${normalized}.js`];
  if (normalized.endsWith('/index')) {
    list.push(`./${normalized.slice(0, -'/index'.length)}`);
  }
  return list;
}

/**
 * Adds or removes a component's re-export line in `<pkgDir>/src/index.ts`.
 * `src/index.ts` remains the single source of truth for which components are publicly exposed.
 */
export function setComponentExportedInIndex(
  pkgDir: string,
  relFromSrcNoExt: string,
  expose: boolean
): ToggleExposureResult {
  const srcDir = path.join(pkgDir, 'src');
  const indexPath = path.join(srcDir, 'index.ts');
  const normalized = relFromSrcNoExt.replace(/\\/g, '/').replace(/^\.\//, '');
  const candidates = buildTargetImportCandidates(normalized);
  const canonicalTarget = `./${normalized}`;

  if (expose) {
    const exportLine = `export * from "${canonicalTarget}";`;
    if (!fs.existsSync(indexPath)) {
      fs.mkdirSync(srcDir, { recursive: true });
      fs.writeFileSync(indexPath, `${exportLine}\n`, 'utf8');
      return { changed: true, exposed: true, indexPath };
    }

    const current = fs.readFileSync(indexPath, 'utf8');
    const alreadyPresent = candidates.some(
      (c) => current.includes(`"${c}"`) || current.includes(`'${c}'`)
    );
    if (alreadyPresent) {
      return { changed: false, exposed: true, indexPath };
    }

    const next =
      current.length === 0
        ? `${exportLine}\n`
        : current.endsWith('\n')
          ? `${current}${exportLine}\n`
          : `${current}\n${exportLine}\n`;
    fs.writeFileSync(indexPath, next, 'utf8');
    return { changed: true, exposed: true, indexPath };
  }

  // expose === false: remove matching export line(s) from src/index.ts
  if (!fs.existsSync(indexPath)) {
    return { changed: false, exposed: false, indexPath };
  }

  const current = fs.readFileSync(indexPath, 'utf8');
  const candidatePattern = candidates.map(escapeRegExp).join('|');
  const exportLineRegex = new RegExp(
    `^\\s*export\\b[^\\n]*\\bfrom\\s*["'](?:${candidatePattern})["']\\s*;?\\s*$`
  );

  const lines = current.split(/\r?\n/);
  const filtered: string[] = [];
  let removed = false;
  for (const line of lines) {
    if (exportLineRegex.test(line)) {
      removed = true;
      continue;
    }
    filtered.push(line);
  }

  if (!removed) {
    return { changed: false, exposed: false, indexPath };
  }

  const next = filtered.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
  const normalizedOut = next.length > 0 && !next.endsWith('\n') ? `${next}\n` : next;
  fs.writeFileSync(indexPath, normalizedOut, 'utf8');
  return { changed: true, exposed: false, indexPath };
}
