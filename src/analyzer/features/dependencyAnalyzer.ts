// src/analyzer/features/dependencyAnalyzer.ts
// ─────────────────────────────────────────────────────────────────────────────
// Analyzes package.json dependencies and cross-references them with the GraphStore.
// ─────────────────────────────────────────────────────────────────────────────

import * as path from 'path';
import * as fs from 'fs';
import { GraphStore } from '../../core/graphStore';
import { CodebaseGraph } from '../../core/types/Dependency';
import { NpmRegistryService } from '../../services/NpmRegistryService';

export interface DependencyInfo {
  name: string;
  currentVersion: string;
  latestVersion: string | null;
  isOutdated: boolean;
  isDevDependency: boolean;
  isUnused: boolean;
  dependentFilePaths: string[];
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const REGISTRY_LOOKUP_CONCURRENCY = 6;
const NON_REGISTRY_PREFIXES = ['workspace:', 'file:', 'link:', 'git+', 'git:', 'http:', 'https:', 'npm:'];
const SEMVER_PATTERN = /(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/;

function parseSemver(raw: string): ParsedSemver | null {
  const match = SEMVER_PATTERN.exec(raw);
  if (!match) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function comparePrerelease(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) {
    return 0;
  }
  if (a.length === 0) {
    return 1;
  }
  if (b.length === 0) {
    return -1;
  }

  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const partA = a[i];
    const partB = b[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    if (partA === partB) continue;

    const numA = /^\d+$/.test(partA) ? Number(partA) : NaN;
    const numB = /^\d+$/.test(partB) ? Number(partB) : NaN;
    if (!Number.isNaN(numA) && !Number.isNaN(numB)) {
      return numA < numB ? -1 : 1;
    }
    if (!Number.isNaN(numA)) return -1;
    if (!Number.isNaN(numB)) return 1;
    return partA < partB ? -1 : 1;
  }
  return 0;
}

/**
 * Returns true if `latestVersion` is strictly newer than the version spec in `currentSpec`.
 * Ignores non-registry specs (workspace:, file:, git+, URLs, wildcards).
 */
export function isSemverOutdated(currentSpec: string, latestVersion: string): boolean {
  const trimmed = currentSpec.trim();
  if (!trimmed || trimmed === '*' || trimmed === 'latest') {
    return false;
  }
  if (NON_REGISTRY_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return false;
  }

  const current = parseSemver(trimmed);
  const latest = parseSemver(latestVersion);
  if (!current || !latest) {
    return false;
  }

  if (latest.major !== current.major) return latest.major > current.major;
  if (latest.minor !== current.minor) return latest.minor > current.minor;
  if (latest.patch !== current.patch) return latest.patch > current.patch;
  return comparePrerelease(latest.prerelease, current.prerelease) > 0;
}

function canonicalizeCycle(cycle: string[]): string {
  const core = cycle.slice(0, -1);
  if (core.length === 0) {
    return '';
  }
  let best = core.join('->');
  for (let i = 1; i < core.length; i++) {
    const rotated = [...core.slice(i), ...core.slice(0, i)].join('->');
    if (rotated < best) {
      best = rotated;
    }
  }
  return best;
}

/**
 * Detects circular file-level import cycles in a CodebaseGraph.
 * Each returned cycle ends with the starting file path repeated.
 */
export function findCircularDependencies(graph: CodebaseGraph): string[][] {
  const adjacency = new Map<string, Set<string>>();

  for (const edge of graph.edges) {
    if (edge.kind !== 'import') {
      continue;
    }
    const source = graph.entities.get(edge.from);
    const target = graph.entities.get(edge.to);
    if (!source || !target || source.kind !== 'file' || target.kind !== 'file') {
      continue;
    }
    if (source.filePath === target.filePath) {
      continue;
    }
    let neighbors = adjacency.get(source.filePath);
    if (!neighbors) {
      neighbors = new Set<string>();
      adjacency.set(source.filePath, neighbors);
    }
    neighbors.add(target.filePath);
  }

  const visited = new Set<string>();
  const stack: string[] = [];
  const inStack = new Set<string>();
  const seenCycles = new Set<string>();
  const cycles: string[][] = [];

  const dfs = (node: string): void => {
    visited.add(node);
    inStack.add(node);
    stack.push(node);

    const neighbors = adjacency.get(node);
    if (neighbors) {
      for (const next of neighbors) {
        if (!visited.has(next)) {
          dfs(next);
        } else if (inStack.has(next)) {
          const cycleStart = stack.indexOf(next);
          if (cycleStart >= 0) {
            const cycle = [...stack.slice(cycleStart), next];
            const key = canonicalizeCycle(cycle);
            if (!seenCycles.has(key)) {
              seenCycles.add(key);
              cycles.push(cycle);
            }
          }
        }
      }
    }

    stack.pop();
    inStack.delete(node);
  };

  for (const filePath of adjacency.keys()) {
    if (!visited.has(filePath)) {
      dfs(filePath);
    }
  }

  return cycles;
}

async function mapWithConcurrency<T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runWorker = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex]);
    }
  };

  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export class DependencyAnalyzer {
  public static async analyze(
    workspaceRoot: string,
    graphStore: GraphStore,
    npmService: NpmRegistryService,
  ): Promise<DependencyInfo[]> {
    const packageJsonPath = path.join(workspaceRoot, 'package.json');
    if (!fs.existsSync(packageJsonPath)) {
      return [];
    }

    let pkgJson:
      | { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
      | undefined;
    try {
      const content = await fs.promises.readFile(packageJsonPath, 'utf8');
      pkgJson = JSON.parse(content) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
    } catch {
      return [];
    }

    const runtimeEntries = Object.entries(pkgJson?.dependencies ?? {}).map(([name, version]) => ({
      name,
      version: String(version),
      isDevDependency: false,
    }));
    const devEntries = Object.entries(pkgJson?.devDependencies ?? {})
      .filter(([name]) => !(pkgJson?.dependencies && name in pkgJson.dependencies))
      .map(([name, version]) => ({
        name,
        version: String(version),
        isDevDependency: true,
      }));
    const allEntries = [...runtimeEntries, ...devEntries];

    return mapWithConcurrency(allEntries, REGISTRY_LOOKUP_CONCURRENCY, async (entry) => {
      const inboundEdges = graphStore.getInboundEdges(`pkg::${entry.name}`);
      const dependentFilePaths = Array.from(new Set(inboundEdges.map((e) => e.filePath)));
      const latestVersion = await npmService.getLatestVersion(entry.name);
      const isOutdated = latestVersion ? isSemverOutdated(entry.version, latestVersion) : false;

      return {
        name: entry.name,
        currentVersion: entry.version,
        latestVersion,
        isOutdated,
        isDevDependency: entry.isDevDependency,
        isUnused: dependentFilePaths.length === 0,
        dependentFilePaths,
      };
    });
  }
}
