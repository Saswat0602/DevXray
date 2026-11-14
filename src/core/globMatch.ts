// src/core/globMatch.ts
// ─────────────────────────────────────────────────────────────────────────────
// Lightweight glob-to-RegExp matcher shared across scanner, watcher, and rules.
// ─────────────────────────────────────────────────────────────────────────────

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

/**
 * Compiles a glob pattern supporting `**`, `*`, and `?` into an anchored RegExp.
 * Leading `**\/` matches zero or more path segments so `**\/index.ts` matches
 * both `index.ts` and `src/index.ts`.
 */
export function compileGlob(pattern: string): RegExp {
  const normalized = normalizePath(pattern).trim();
  let regexStr = '^';

  let index = 0;
  while (index < normalized.length) {
    const ch = normalized[index];
    const next = normalized[index + 1];

    if (ch === '*' && next === '*') {
      if (normalized[index + 2] === '/') {
        regexStr += '(?:.*/)?';
        index += 3;
      } else {
        regexStr += '.*';
        index += 2;
      }
      continue;
    }

    if (ch === '*') {
      regexStr += '[^/]*';
      index += 1;
      continue;
    }

    if (ch === '?') {
      regexStr += '[^/]';
      index += 1;
      continue;
    }

    regexStr += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    index += 1;
  }

  regexStr += '$';
  return new RegExp(regexStr);
}

/**
 * Returns true if `filePath` matches any of the precompiled glob matchers.
 */
export function matchesAnyGlob(filePath: string, matchers: ReadonlyArray<RegExp>): boolean {
  const normalized = normalizePath(filePath);
  return matchers.some((matcher) => matcher.test(normalized));
}
