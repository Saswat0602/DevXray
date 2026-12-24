// src/analyzer/ai/contextBuilder.ts
// ─────────────────────────────────────────────────────────────────────────────
// Generates a compressed, token-bounded structural context from GraphStore.
// ─────────────────────────────────────────────────────────────────────────────

import { GraphStore } from '../../core/graphStore';
import { CodeEntity } from '../../core/types/CodeEntity';
import { CodebaseGraph } from '../../core/types/Dependency';

export interface ContextBuildOptions {
  /** Optional user query used to rank the most relevant files first. */
  query?: string;
  /** Soft character budget for the serialized context string. */
  maxChars?: number;
}

const DEFAULT_MAX_CHARS = 12_000;
const NOTABLE_KINDS = new Set(['class', 'function', 'arrow-function', 'interface']);

function tokenizeQuery(query: string | undefined): string[] {
  if (!query) {
    return [];
  }
  return query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((token) => token.length >= 2);
}

function scoreFile(
  filePath: string,
  entities: CodeEntity[],
  degreeMap: Map<string, number>,
  queryTokens: string[],
): number {
  let score = degreeMap.get(filePath) ?? 0;
  if (queryTokens.length === 0) {
    return score;
  }

  const lowerPath = filePath.toLowerCase();
  for (const token of queryTokens) {
    if (lowerPath.includes(token)) {
      score += 20;
    }
    for (const entity of entities) {
      if (entity.name.toLowerCase().includes(token)) {
        score += 15;
      }
    }
  }
  return score;
}

function computeFileDegrees(graph: CodebaseGraph): Map<string, number> {
  const degrees = new Map<string, number>();
  for (const edge of graph.edges) {
    const source = graph.entities.get(edge.from);
    const target = graph.entities.get(edge.to);
    if (source && target && source.filePath !== target.filePath) {
      degrees.set(source.filePath, (degrees.get(source.filePath) ?? 0) + 1);
      degrees.set(target.filePath, (degrees.get(target.filePath) ?? 0) + 1);
    }
  }
  return degrees;
}

export class ContextBuilder {
  /**
   * Serializes the project graph into a concise markdown context within `maxChars`.
   * When `query` is provided, files matching query terms are prioritized.
   */
  public static buildContext(
    graphStore: GraphStore,
    options: ContextBuildOptions = {},
  ): string {
    const graph = graphStore.getGraph();
    if (!graph) {
      return 'Context: No codebase graph available.';
    }

    const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
    const queryTokens = tokenizeQuery(options.query);
    const degreeMap = computeFileDegrees(graph);

    const files = new Map<string, CodeEntity[]>();
    for (const entity of graph.entities.values()) {
      const list = files.get(entity.filePath);
      if (list) {
        list.push(entity);
      } else {
        files.set(entity.filePath, [entity]);
      }
    }

    const rankedFiles = Array.from(files.entries()).sort((a, b) => {
      const scoreDiff =
        scoreFile(b[0], b[1], degreeMap, queryTokens) -
        scoreFile(a[0], a[1], degreeMap, queryTokens);
      return scoreDiff !== 0 ? scoreDiff : a[0].localeCompare(b[0]);
    });

    const header =
      `## Codebase Context\n\n` +
      `Total Files: ${graph.fileCount}, Total Entities: ${graph.entities.size}, Total Edges: ${graph.edges.length}\n\n` +
      `### Project Structure & Exports\n`;

    let structureSection = header;
    const includedFiles = new Set<string>();
    let omittedFiles = 0;

    // Reserve roughly a third of the budget for cross-file edges.
    const structureBudget = Math.max(header.length, Math.floor(maxChars * 0.7));

    for (const [filePath, entities] of rankedFiles) {
      let block = `- **${filePath}**\n`;
      for (const e of entities) {
        if (NOTABLE_KINDS.has(e.kind)) {
          block += `  - \`${e.name}\` (${e.kind})\n`;
        }
      }

      if (structureSection.length + block.length > structureBudget && includedFiles.size > 0) {
        omittedFiles += 1;
        continue;
      }

      structureSection += block;
      includedFiles.add(filePath);
    }

    if (omittedFiles > 0) {
      structureSection += `\n... (${omittedFiles} additional file${omittedFiles === 1 ? '' : 's'} omitted to fit context budget)\n`;
    }

    let edgeSection = '\n### Dependency Edges (Imports/Calls)\n';
    const fileEdges = new Set<string>();

    for (const edge of graph.edges) {
      const source = graph.entities.get(edge.from);
      const target = graph.entities.get(edge.to);
      if (
        source &&
        target &&
        source.filePath !== target.filePath &&
        includedFiles.has(source.filePath) &&
        includedFiles.has(target.filePath)
      ) {
        fileEdges.add(`${source.filePath} -> ${target.filePath} (via ${edge.kind})`);
      }
    }

    let omittedEdges = 0;
    for (const edgeString of fileEdges) {
      const line = `- ${edgeString}\n`;
      if (structureSection.length + edgeSection.length + line.length > maxChars) {
        omittedEdges += 1;
        continue;
      }
      edgeSection += line;
    }

    if (omittedEdges > 0) {
      edgeSection += `... (${omittedEdges} additional edge${omittedEdges === 1 ? '' : 's'} omitted)\n`;
    }

    return structureSection + edgeSection;
  }
}
