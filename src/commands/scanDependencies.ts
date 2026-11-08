// src/commands/scanDependencies.ts
// ─────────────────────────────────────────────────────────────────────────────
// Command handler: devxray.scanDependencies
// Reads package.json, checks npm registry versions, and updates health score.
// ─────────────────────────────────────────────────────────────────────────────

import * as vscode from 'vscode';
import { Logger } from '../core/logger';
import { Registry } from '../core/registry';
import { GraphStore } from '../core/graphStore';
import { NpmRegistryService } from '../services/NpmRegistryService';
import { DependencyAnalyzer } from '../analyzer/features/dependencyAnalyzer';
import { ProjectHealthService } from '../analyzer/dashboard/ProjectHealthService';
import { DependencyTreeProvider } from '../providers/DependencyTreeProvider';
import { SidebarProvider } from '../providers/SidebarProvider';
import { CodeScopeError } from '../core/errors/CodeScopeError';

/**
 * Registers the `devxray.scanDependencies` command.
 */
export function registerScanDependenciesCommand(
  context?: vscode.ExtensionContext,
): vscode.Disposable {
  void context;

  return vscode.commands.registerCommand('devxray.scanDependencies', async () => {
    Logger.info('scanDependencies', 'Command invoked');

    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders || workspaceFolders.length === 0) {
      void vscode.window.showErrorMessage(
        'DevXray: Please open a workspace folder first.',
      );
      return;
    }

    const workspaceRoot = workspaceFolders[0].uri.fsPath;
    const graphStore = Registry.has(GraphStore) ? Registry.get(GraphStore) : undefined;
    const npmService = Registry.has(NpmRegistryService)
      ? Registry.get(NpmRegistryService)
      : undefined;

    if (!graphStore || !npmService) {
      void vscode.window.showErrorMessage('DevXray: Services are not ready yet.');
      return;
    }

    try {
      const deps = await DependencyAnalyzer.analyze(workspaceRoot, graphStore, npmService);

      if (Registry.has(DependencyTreeProvider)) {
        Registry.get(DependencyTreeProvider).refresh();
      }

      if (Registry.has(SidebarProvider)) {
        const sidebar = Registry.get(SidebarProvider);
        const graph = graphStore.getGraph();
        if (graph) {
          sidebar.postMessage({
            type: 'SCAN_COMPLETE',
            payload: {
              fileCount: graph.fileCount,
              entityCount: graph.entities.size,
              edgeCount: graph.edges.length,
              durationMs: 0,
            },
          });
          sidebar.postMessage({
            type: 'UPDATE_HEALTH_SCORE',
            payload: ProjectHealthService.computeScores(graphStore, deps),
          });
        }
      }

      const outdatedCount = deps.filter((d) => d.isOutdated).length;
      void vscode.window.showInformationMessage(
        `DevXray: Scanned ${deps.length} dependencies (${outdatedCount} outdated).`,
      );
      void vscode.commands.executeCommand('devxray.dependencyTree.focus');
    } catch (e) {
      const error = CodeScopeError.from(e, 'DEPENDENCY_SCAN_FAILED');
      Logger.error('scanDependencies', 'Dependency scan failed', error);
      void vscode.window.showErrorMessage(`DevXray: ${error.message}`);
    }
  });
}
