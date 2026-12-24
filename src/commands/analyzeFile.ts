// src/commands/analyzeFile.ts
// ─────────────────────────────────────────────────────────────────────────────
// Command handler: devxray.analyzeFile
// Analyzes the currently active file (or a file path passed as argument).
// ─────────────────────────────────────────────────────────────────────────────

import * as path from 'path';
import * as vscode from 'vscode';
import { Logger } from '../core/logger';
import { Registry } from '../core/registry';
import { GraphStore } from '../core/graphStore';
import { FileIndexer } from '../analyzer/codebase/fileIndexer';
import { PerformanceDiagnostics } from '../providers/PerformanceDiagnostics';
import { CodeScopeError } from '../core/errors/CodeScopeError';

/**
 * Registers the `devxray.analyzeFile` command.
 */
export function registerAnalyzeFileCommand(
  context?: vscode.ExtensionContext,
): vscode.Disposable {
  void context;

  return vscode.commands.registerCommand(
    'devxray.analyzeFile',
    async (filePath?: string) => {
      const targetPath = filePath ?? vscode.window.activeTextEditor?.document.uri.fsPath;

      if (!targetPath) {
        void vscode.window.showWarningMessage(
          'DevXray: Open a file in the editor before running Analyze File.',
        );
        Logger.warn('analyzeFile', 'No active file');
        return;
      }

      Logger.info('analyzeFile', 'Command invoked', { targetPath });

      try {
        const indexResult = await FileIndexer.indexFile(targetPath);
        if (!indexResult.ok) {
          throw indexResult.error;
        }

        const graphStore = Registry.has(GraphStore) ? Registry.get(GraphStore) : undefined;
        graphStore?.updateFile(indexResult.data);

        const document = await vscode.workspace.openTextDocument(vscode.Uri.file(targetPath));
        const perfIssues = PerformanceDiagnostics.analyzeDocument(document);

        const entityCount = indexResult.data.entities.length;
        const issueCount = perfIssues.length;
        void vscode.window.showInformationMessage(
          `DevXray: Analyzed ${path.basename(targetPath)} — ${entityCount} entities, ${issueCount} performance issue${issueCount === 1 ? '' : 's'}.`,
        );
      } catch (e) {
        const error = CodeScopeError.from(e, 'SCAN_FAILED');
        Logger.error('analyzeFile', 'File analysis failed', error);
        void vscode.window.showErrorMessage(`DevXray: ${error.message}`);
      }
    },
  );
}
