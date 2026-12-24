// src/services/FileWatcherService.ts
// ─────────────────────────────────────────────────────────────────────────────
// Watches the workspace for file changes and incrementally updates the GraphStore.
// ─────────────────────────────────────────────────────────────────────────────

import * as vscode from 'vscode';
import * as path from 'path';
import { Logger } from '../core/logger';
import { Registry } from '../core/registry';
import { GraphStore } from '../core/graphStore';
import { FileIndexer } from '../analyzer/codebase/fileIndexer';
import { compileGlob, matchesAnyGlob } from '../core/globMatch';

const FILE_CHANGE_DEBOUNCE_MS = 300;
const SAVE_DEBOUNCE_MS = 1_000;

export class FileWatcherService implements vscode.Disposable {
  private _watcher: vscode.FileSystemWatcher | undefined;
  private _disposables: vscode.Disposable[] = [];
  private _excludeMatchers: RegExp[] = [];
  private _pendingChanges = new Map<string, ReturnType<typeof setTimeout>>();
  private _saveTimer: ReturnType<typeof setTimeout> | undefined;
  private _context: vscode.ExtensionContext | undefined;

  constructor() {
    this._updateConfig();

    vscode.workspace.onDidChangeConfiguration(
      (e) => {
        if (e.affectsConfiguration('devxray.excludePatterns')) {
          this._updateConfig();
        }
      },
      null,
      this._disposables,
    );
  }

  public setExtensionContext(context: vscode.ExtensionContext): void {
    this._context = context;
  }

  private _updateConfig(): void {
    const config = vscode.workspace.getConfiguration('devxray');
    const patterns = config.get<string[]>('excludePatterns', []);
    this._excludeMatchers = patterns.map((pattern) => compileGlob(pattern));
  }

  private _isExcluded(filePath: string): boolean {
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const relativePath = workspaceRoot ? path.relative(workspaceRoot, filePath) : filePath;
    const normalized = filePath.replace(/\\/g, '/');

    return (
      matchesAnyGlob(relativePath, this._excludeMatchers) ||
      matchesAnyGlob(filePath, this._excludeMatchers) ||
      normalized.includes('/node_modules/') ||
      normalized.includes('/.git/')
    );
  }

  private _isSupportedExtension(filePath: string): boolean {
    const ext = path.extname(filePath).toLowerCase();
    return ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext);
  }

  public startWatching(workspaceRoot: string): void {
    if (this._watcher) {
      this._watcher.dispose();
    }

    const pattern = new vscode.RelativePattern(workspaceRoot, '**/*');
    this._watcher = vscode.workspace.createFileSystemWatcher(pattern);

    this._watcher.onDidChange((uri) => this._scheduleFileChange(uri), this, this._disposables);
    this._watcher.onDidCreate((uri) => this._scheduleFileChange(uri), this, this._disposables);
    this._watcher.onDidDelete((uri) => this._handleFileDelete(uri), this, this._disposables);

    Logger.info('FileWatcherService', 'Started watching for file changes', { workspaceRoot });
  }

  private _scheduleFileChange(uri: vscode.Uri): void {
    const filePath = uri.fsPath;
    if (this._isExcluded(filePath) || !this._isSupportedExtension(filePath)) {
      return;
    }

    const existing = this._pendingChanges.get(filePath);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(() => {
      this._pendingChanges.delete(filePath);
      void this._handleFileChange(filePath);
    }, FILE_CHANGE_DEBOUNCE_MS);
    this._pendingChanges.set(filePath, timer);
  }

  private _scheduleSave(graphStore: GraphStore): void {
    if (!this._context) {
      return;
    }
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
    }
    const ctx = this._context;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = undefined;
      void graphStore.saveToStorage(ctx);
    }, SAVE_DEBOUNCE_MS);
  }

  private async _handleFileChange(filePath: string): Promise<void> {
    Logger.debug('FileWatcherService', 'File changed, updating index', { filePath });

    try {
      const indexResult = await FileIndexer.indexFile(filePath);
      if (indexResult.ok) {
        const graphStore = Registry.has(GraphStore) ? Registry.get(GraphStore) : undefined;
        if (graphStore) {
          graphStore.updateFile(indexResult.data);
          this._scheduleSave(graphStore);
        }
      } else {
        Logger.warn('FileWatcherService', 'Failed to index changed file', indexResult.error);
      }
    } catch (e) {
      Logger.error('FileWatcherService', 'Error processing file change', e);
    }
  }

  private _handleFileDelete(uri: vscode.Uri): void {
    const filePath = uri.fsPath;

    if (this._isExcluded(filePath) || !this._isSupportedExtension(filePath)) {
      return;
    }

    const existing = this._pendingChanges.get(filePath);
    if (existing) {
      clearTimeout(existing);
      this._pendingChanges.delete(filePath);
    }

    Logger.debug('FileWatcherService', 'File deleted, removing from index', { filePath });

    const graphStore = Registry.has(GraphStore) ? Registry.get(GraphStore) : undefined;
    if (graphStore) {
      graphStore.removeFile(filePath);
      this._scheduleSave(graphStore);
    }
  }

  public dispose(): void {
    for (const timer of this._pendingChanges.values()) {
      clearTimeout(timer);
    }
    this._pendingChanges.clear();

    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = undefined;
    }

    if (this._watcher) {
      this._watcher.dispose();
    }
    for (const d of this._disposables) {
      d.dispose();
    }
  }
}
