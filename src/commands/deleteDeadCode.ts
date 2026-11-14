// src/commands/deleteDeadCode.ts
// ─────────────────────────────────────────────────────────────────────────────
// Command handler: devxray.deleteDeadCode
// Safely deletes unused code by exact AST range (with user confirmation).
// ─────────────────────────────────────────────────────────────────────────────

import * as vscode from 'vscode';
import * as path from 'path';
import * as ts from 'typescript';
import { Logger } from '../core/logger';
import { CodeEntity } from '../core/types/CodeEntity';
import { DeadCodeTreeNode } from '../providers/DeadCodeTreeProvider';

function findEntityRange(document: vscode.TextDocument, entity: CodeEntity): vscode.Range | undefined {
  const sourceFile = ts.createSourceFile(
    entity.filePath,
    document.getText(),
    ts.ScriptTarget.Latest,
    true,
  );

  let matched: vscode.Range | undefined;
  const visit = (node: ts.Node): void => {
    if (matched) {
      return;
    }
    const startLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const endLine = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
    if (startLine === entity.startLine && endLine === entity.endLine) {
      const startPos = document.positionAt(node.getStart(sourceFile));
      const endPos = document.positionAt(node.getEnd());
      const startPrefix = document.lineAt(startPos.line).text.slice(0, startPos.character);
      const endSuffix = document.lineAt(endPos.line).text.slice(endPos.character);

      if (startPrefix.trim().length === 0 && endSuffix.trim().length === 0) {
        const lineEnd =
          endPos.line + 1 < document.lineCount
            ? new vscode.Position(endPos.line + 1, 0)
            : document.lineAt(endPos.line).range.end;
        matched = new vscode.Range(new vscode.Position(startPos.line, 0), lineEnd);
      } else {
        matched = new vscode.Range(startPos, endPos);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return matched;
}

export function registerDeleteDeadCodeCommand(context: vscode.ExtensionContext): vscode.Disposable {
  void context;

  return vscode.commands.registerCommand(
    'devxray.deleteDeadCode',
    async (node?: DeadCodeTreeNode) => {
      if (!node || !node.entity) {
        return;
      }

      const entity = node.entity;
      const fileName = path.basename(entity.filePath);

      const confirmation = await vscode.window.showWarningMessage(
        `Are you sure you want to delete ${entity.name} (${entity.kind}) from ${fileName}?`,
        { modal: true },
        'Delete',
      );

      if (confirmation !== 'Delete') {
        return;
      }

      try {
        const uri = vscode.Uri.file(entity.filePath);
        const edit = new vscode.WorkspaceEdit();

        if (entity.kind === 'file') {
          edit.deleteFile(uri, { ignoreIfNotExists: true, recursive: false });
        } else {
          const document = await vscode.workspace.openTextDocument(uri);
          const astRange = findEntityRange(document, entity);
          if (!astRange) {
            throw new Error(
              `Could not match AST range for ${entity.name} at lines ${entity.startLine}-${entity.endLine}. Re-run Analyze Project and try again.`,
            );
          }
          edit.delete(uri, astRange);
        }

        const success = await vscode.workspace.applyEdit(edit);
        if (success) {
          Logger.info('deleteDeadCode', `Successfully deleted ${entity.name}`);
        } else {
          throw new Error('WorkspaceEdit was rejected.');
        }
      } catch (e) {
        Logger.error('deleteDeadCode', 'Failed to delete dead code', e);
        void vscode.window.showErrorMessage(`DevXray: Failed to delete code - ${String(e)}`);
      }
    },
  );
}
