// src/analyzer/codebase/dependencyGraph.ts
// ─────────────────────────────────────────────────────────────────────────────
// Assembles the CodebaseGraph from raw FileIndexResult objects.
// Resolves imports, call references, and class heritage across the project.
// Pure Node.js — zero VS Code dependencies (Architectural Law 2).
// ─────────────────────────────────────────────────────────────────────────────

import * as path from 'path';
import { AnalysisResult, ok } from '../../core/types/AnalysisResult';
import { CodeEntity } from '../../core/types/CodeEntity';
import { CodebaseGraph, DependencyEdge } from '../../core/types/Dependency';
import { FileIndexResult } from '../../core/types/FileIndexData';

const RESOLUTION_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

export class DependencyGraphBuilder {
  /**
   * Constructs a connected CodebaseGraph from index results.
   */
  public static build(indexResults: FileIndexResult[]): AnalysisResult<CodebaseGraph> {
    const entities = new Map<string, CodeEntity>();
    const edges: DependencyEdge[] = [];

    const fileByPath = new Map<string, CodeEntity>();
    const entitiesByFile = new Map<string, Map<string, CodeEntity[]>>();
    const exportsByFile = new Map<string, Map<string, CodeEntity>>();
    const filesWithoutExt = new Map<string, string>();

    // ── 1. Populate all entities into lookup tables ──────────────────────────
    for (const res of indexResults) {
      const normPath = this._normalizePath(res.filePath);
      fileByPath.set(normPath, res.fileEntity);
      entities.set(res.fileEntity.id, res.fileEntity);

      const ext = path.extname(normPath);
      const basePath = normPath.slice(0, normPath.length - ext.length);
      filesWithoutExt.set(basePath, normPath);

      const fileEntMap = new Map<string, CodeEntity[]>();
      const fileExportMap = new Map<string, CodeEntity>();

      for (const entity of res.entities) {
        entities.set(entity.id, entity);
        const existing = fileEntMap.get(entity.name);
        if (existing) {
          existing.push(entity);
        } else {
          fileEntMap.set(entity.name, [entity]);
        }

        if (entity.isExported) {
          fileExportMap.set(entity.name, entity);
        }
      }

      if (res.defaultExportName) {
        const defaultTarget = fileEntMap.get(res.defaultExportName)?.[0];
        if (defaultTarget) {
          fileExportMap.set('default', defaultTarget);
        }
      }

      entitiesByFile.set(normPath, fileEntMap);
      exportsByFile.set(normPath, fileExportMap);
    }

    // ── 2. Resolve Import, Call, and Heritage Edges ──────────────────────────
    for (const res of indexResults) {
      const currentFilePath = this._normalizePath(res.filePath);
      const currentFileEntity = res.fileEntity;
      const resolvedImports = new Map<string, CodeEntity>();

      for (const imp of res.imports) {
        const isRelative = imp.moduleSpecifier.startsWith('.') || imp.moduleSpecifier.startsWith('/');
        const isAliasCandidate = imp.moduleSpecifier.startsWith('@/') || imp.moduleSpecifier.startsWith('~/');

        const resolvedPath =
          isRelative || isAliasCandidate
            ? this._resolveModulePath(
                path.dirname(currentFilePath),
                imp.moduleSpecifier,
                filesWithoutExt,
                fileByPath,
              )
            : undefined;

        if (resolvedPath && fileByPath.has(resolvedPath)) {
          const targetFileEntity = fileByPath.get(resolvedPath)!;
          edges.push({
            from: currentFileEntity.id,
            to: targetFileEntity.id,
            kind: 'import',
            filePath: res.filePath,
            line: imp.line,
          });

          const targetExports = exportsByFile.get(resolvedPath);
          if (targetExports) {
            for (const spec of imp.specifiers) {
              const targetEntity = targetExports.get(spec.importedName);
              if (targetEntity) {
                resolvedImports.set(spec.localName, targetEntity);
                edges.push({
                  from: currentFileEntity.id,
                  to: targetEntity.id,
                  kind: 'import',
                  filePath: res.filePath,
                  line: imp.line,
                });
              }
            }
          }
        } else if (!isRelative) {
          const pkgName = this._extractPackageName(imp.moduleSpecifier);
          const pkgId = `pkg::${pkgName}`;

          if (!entities.has(pkgId)) {
            entities.set(pkgId, {
              id: pkgId,
              name: pkgName,
              kind: 'export',
              filePath: 'package.json',
              startLine: 1,
              endLine: 1,
              isExported: true,
            });
          }

          edges.push({
            from: currentFileEntity.id,
            to: pkgId,
            kind: 'import',
            filePath: res.filePath,
            line: imp.line,
          });
        }
      }

      const currentFileEntities = entitiesByFile.get(currentFilePath);
      for (const call of res.calls) {
        const callerId = call.callerEntityId ?? currentFileEntity.id;
        let targetEntity = resolvedImports.get(call.calleeName);

        if (!targetEntity && currentFileEntities) {
          targetEntity = this._findLocalEntity(currentFileEntities, call.calleeName, callerId);
        }

        if (targetEntity && targetEntity.id !== callerId) {
          edges.push({
            from: callerId,
            to: targetEntity.id,
            kind: 'call',
            filePath: res.filePath,
            line: call.line,
          });
        }
      }

      for (const h of res.heritage) {
        let targetEntity = resolvedImports.get(h.targetName);
        if (!targetEntity && currentFileEntities) {
          targetEntity = this._findLocalEntity(currentFileEntities, h.targetName, h.entityId);
        }

        if (targetEntity) {
          edges.push({
            from: h.entityId,
            to: targetEntity.id,
            kind: h.kind,
            filePath: res.filePath,
            line: h.line,
          });
        }
      }
    }

    return ok({
      entities,
      edges,
      scannedAt: new Date(),
      fileCount: indexResults.length,
    });
  }

  private static _findLocalEntity(
    fileEntities: Map<string, CodeEntity[]>,
    name: string,
    callerId: string,
  ): CodeEntity | undefined {
    const candidates = fileEntities.get(name);
    if (!candidates || candidates.length === 0) {
      return undefined;
    }
    if (candidates.length === 1) {
      return candidates[0];
    }
    // Prefer a sibling method sharing the same class prefix when multiple entities share a name.
    const callerSymbol = callerId.split('::').pop() ?? '';
    const dotIndex = callerSymbol.indexOf('.');
    if (dotIndex > 0) {
      const classPrefix = `${callerSymbol.slice(0, dotIndex)}.${name}`;
      const sameClassMatch = candidates.find((e) => e.id.endsWith(`::${classPrefix}`));
      if (sameClassMatch) {
        return sameClassMatch;
      }
    }
    return candidates[0];
  }

  private static _resolveModulePath(
    dir: string,
    specifier: string,
    filesWithoutExt: Map<string, string>,
    fileByPath: Map<string, CodeEntity>,
  ): string | undefined {
    if (specifier.startsWith('@/') || specifier.startsWith('~/')) {
      const suffix = '/' + specifier.slice(2).replace(/\\/g, '/');
      for (const [candidate, fullPath] of filesWithoutExt.entries()) {
        if (candidate.endsWith(suffix) || candidate.endsWith(`${suffix}/index`)) {
          return fullPath;
        }
      }
      return undefined;
    }

    const candidateBase = this._normalizePath(path.resolve(dir, specifier));

    if (fileByPath.has(candidateBase)) {
      return candidateBase;
    }

    if (filesWithoutExt.has(candidateBase)) {
      return filesWithoutExt.get(candidateBase);
    }

    for (const ext of RESOLUTION_EXTENSIONS) {
      const testPath = `${candidateBase}${ext}`;
      if (fileByPath.has(testPath)) {
        return testPath;
      }
    }

    for (const ext of RESOLUTION_EXTENSIONS) {
      const indexPath = this._normalizePath(path.join(candidateBase, `index${ext}`));
      if (fileByPath.has(indexPath)) {
        return indexPath;
      }
    }

    return undefined;
  }

  private static _extractPackageName(specifier: string): string {
    if (specifier.startsWith('@')) {
      const parts = specifier.split('/');
      return parts.slice(0, 2).join('/');
    }
    return specifier.split('/')[0];
  }

  private static _normalizePath(p: string): string {
    return p.replace(/\\/g, '/');
  }
}
