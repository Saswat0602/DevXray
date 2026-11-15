// src/providers/DependencyTreeProvider.ts
// ─────────────────────────────────────────────────────────────────────────────
// TreeDataProvider for the Dependency Detective sidebar view.
// ─────────────────────────────────────────────────────────────────────────────

import * as vscode from 'vscode';
import * as path from 'path';
import { Registry } from '../core/registry';
import { GraphStore } from '../core/graphStore';
import { NpmRegistryService } from '../services/NpmRegistryService';
import {
  DependencyAnalyzer,
  DependencyInfo,
  findCircularDependencies,
} from '../analyzer/features/dependencyAnalyzer';

type DependencyTreeNode =
  | DependencyPackageNode
  | DependencyFileNode
  | CircularGroupNode
  | CircularCycleNode;

export class CircularGroupNode extends vscode.TreeItem {
  constructor(public readonly cycles: string[][]) {
    super(`Circular Dependencies (${cycles.length})`, vscode.TreeItemCollapsibleState.Expanded);
    this.contextValue = 'devxrayCircularGroup';
    this.iconPath = new vscode.ThemeIcon('sync-ignored', new vscode.ThemeColor('problemsErrorIcon.foreground'));
    this.tooltip = `${cycles.length} circular import cycle${cycles.length === 1 ? '' : 's'} detected`;
  }
}

export class CircularCycleNode extends vscode.TreeItem {
  constructor(cycle: string[], workspaceRoot: string | undefined) {
    const labels = cycle.map((fp) => (workspaceRoot ? path.relative(workspaceRoot, fp) : path.basename(fp)));
    super(labels.join(' -> '), vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'devxrayCircularCycle';
    this.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsErrorIcon.foreground'));
    this.tooltip = labels.join('\n  -> ');
    if (cycle[0]) {
      this.command = {
        command: 'vscode.open',
        title: 'Open File',
        arguments: [vscode.Uri.file(cycle[0])],
      };
    }
  }
}

export class DependencyPackageNode extends vscode.TreeItem {
  constructor(public readonly info: DependencyInfo) {
    super(
      info.name,
      info.dependentFilePaths.length > 0
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None,
    );

    this.contextValue = info.isOutdated ? 'devxrayOutdatedPackage' : 'devxrayPackage';

    const usageBadge = `${info.dependentFilePaths.length} file${info.dependentFilePaths.length === 1 ? '' : 's'}`;
    const tags = [
      info.isDevDependency ? 'dev' : '',
      info.isUnused ? 'unused' : '',
    ].filter(Boolean);
    const tagSuffix = tags.length > 0 ? ` [${tags.join(', ')}]` : '';

    if (info.isOutdated && info.latestVersion) {
      this.description = `${usageBadge}${tagSuffix}  |  ${info.currentVersion} -> ${info.latestVersion}`;
      this.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'));
      this.tooltip = `${info.name} is outdated. Latest is ${info.latestVersion}. Used in ${usageBadge}.`;
    } else if (info.isUnused) {
      this.description = `${usageBadge}${tagSuffix}  |  ${info.currentVersion}`;
      this.iconPath = new vscode.ThemeIcon('circle-slash', new vscode.ThemeColor('descriptionForeground'));
      this.tooltip = `${info.name} (${info.currentVersion}) has no detected imports in scanned source files.`;
    } else {
      this.description = `${usageBadge}${tagSuffix}  |  ${info.currentVersion}`;
      this.iconPath = new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed'));
      this.tooltip = `${info.name} is up to date (${info.currentVersion}). Used in ${usageBadge}.`;
    }
  }
}

export class DependencyFileNode extends vscode.TreeItem {
  constructor(
    public readonly filePath: string,
    public readonly workspaceRoot: string | undefined,
  ) {
    const label = workspaceRoot ? path.relative(workspaceRoot, filePath) : filePath;
    super(label, vscode.TreeItemCollapsibleState.None);

    this.contextValue = 'devxrayDependencyFile';
    this.iconPath = new vscode.ThemeIcon('file-code');
    this.tooltip = filePath;

    this.command = {
      command: 'vscode.open',
      title: 'Open File',
      arguments: [vscode.Uri.file(filePath)],
    };
  }
}

export class DependencyTreeProvider implements vscode.TreeDataProvider<DependencyTreeNode> {
  private _onDidChangeTreeData = new vscode.EventEmitter<DependencyTreeNode | undefined | void>();
  public readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private _workspaceRoot: string | undefined;

  constructor() {
    this._workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

    const graphStore = Registry.has(GraphStore) ? Registry.get(GraphStore) : undefined;
    if (graphStore) {
      graphStore.onDidChangeGraph(() => {
        this.refresh();
      });
    }
  }

  public refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  public getTreeItem(element: DependencyTreeNode): vscode.TreeItem {
    return element;
  }

  public async getChildren(element?: DependencyTreeNode): Promise<DependencyTreeNode[]> {
    if (!this._workspaceRoot) {
      return [];
    }

    if (element instanceof CircularGroupNode) {
      return element.cycles.map((cycle) => new CircularCycleNode(cycle, this._workspaceRoot));
    }

    if (element instanceof DependencyPackageNode) {
      return element.info.dependentFilePaths
        .map((fp) => new DependencyFileNode(fp, this._workspaceRoot))
        .sort((a, b) => String(a.label).localeCompare(String(b.label)));
    }

    const graphStore = Registry.has(GraphStore) ? Registry.get(GraphStore) : undefined;
    const npmService = Registry.has(NpmRegistryService) ? Registry.get(NpmRegistryService) : undefined;
    const graph = graphStore?.getGraph();

    if (!graphStore || !npmService || !graph) {
      return [];
    }

    const dependencies = await DependencyAnalyzer.analyze(this._workspaceRoot, graphStore, npmService);
    const nodes: DependencyTreeNode[] = [];

    const cycles = findCircularDependencies(graph);
    if (cycles.length > 0) {
      nodes.push(new CircularGroupNode(cycles));
    }

    const pkgNodes = dependencies.map((d) => new DependencyPackageNode(d));
    pkgNodes.sort((a, b) => {
      if (a.info.isOutdated !== b.info.isOutdated) {
        return a.info.isOutdated ? -1 : 1;
      }
      if (a.info.isUnused !== b.info.isUnused) {
        return a.info.isUnused ? -1 : 1;
      }
      return a.info.name.localeCompare(b.info.name);
    });

    nodes.push(...pkgNodes);
    return nodes;
  }
}
