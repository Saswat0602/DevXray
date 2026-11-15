// src/extension.ts
// ─────────────────────────────────────────────────────────────────────────────
// DevXray — Extension Entry Point
//
// This file is the ONLY place where:
//   1. Services are instantiated
//   2. Services are registered in Registry
//   3. Disposables are collected
//
// Keep this file thin. Delegate all real work to commands, providers, analyzers.
// ─────────────────────────────────────────────────────────────────────────────

import * as vscode from 'vscode';
import { Logger } from './core/logger';
import { Registry } from './core/registry';
import { SidebarProvider } from './providers/SidebarProvider';
import { registerAnalyzeProjectCommand } from './commands/analyzeProject';
import { registerAnalyzeFileCommand } from './commands/analyzeFile';
import { registerScanDependenciesCommand } from './commands/scanDependencies';
import { registerOpenEntityCommand } from './commands/openEntity';
import { registerShowEntityDetailsCommand } from './commands/showEntityDetails';
import { registerIgnoreDeadCodeCommand } from './commands/ignoreDeadCode';
import { registerDeleteDeadCodeCommand } from './commands/deleteDeadCode';
import { registerUpdatePackageCommand } from './commands/updatePackage';
import { registerTrackVariableCommand } from './commands/trackVariable';
import { registerUntrackVariableCommand } from './commands/untrackVariable';
import { registerShowVariableTimelineCommand } from './commands/showVariableTimeline';
import { registerAskAiCommand } from './commands/askAi';

import { GraphStore } from './core/graphStore';
import { NpmRegistryService } from './services/NpmRegistryService';
import { VariableTracker } from './analyzer/debugger/variableTracker';
import { CodebaseTreeProvider } from './providers/CodebaseTreeProvider';
import { DeadCodeTreeProvider } from './providers/DeadCodeTreeProvider';
import { DependencyTreeProvider } from './providers/DependencyTreeProvider';
import { VariableTreeProvider } from './providers/VariableTreeProvider';
import { PerformanceCodeLensProvider } from './providers/PerformanceCodeLensProvider';
import { PerformanceDiagnostics } from './providers/PerformanceDiagnostics';
import { FileWatcherService } from './services/FileWatcherService';
import { LlmService } from './analyzer/ai/LlmService';

// ── Extension lifecycle ──────────────────────────────────────────────────────

/**
 * Called by VS Code when the extension is first activated.
 * Activation event: `onStartupFinished` (see package.json)
 */
export function activate(context: vscode.ExtensionContext): void {
  // ── 1. Initialise logging ────────────────────────────────────────────────
  const outputChannel = vscode.window.createOutputChannel('DevXray');
  const logLevel = vscode.workspace
    .getConfiguration('devxray')
    .get<'debug' | 'info' | 'warn' | 'error'>('logLevel', 'info');
  Logger.initialize(outputChannel, logLevel);
  context.subscriptions.push({ dispose: () => Logger.dispose() });

  const packageInfo = context.extension.packageJSON as { version?: string } | undefined;
  Logger.info('extension', 'DevXray activating…', {
    version: packageInfo?.version ?? '0.1.0',
  });

  // ── 2. Instantiate core services & providers ────────────────────────────
  LlmService.initializeSecrets(context.secrets);
  const graphStore = new GraphStore();
  const npmService = new NpmRegistryService();
  const variableTracker = new VariableTracker();
  const sidebarProvider = new SidebarProvider(context.extensionUri);
  const fileWatcher = new FileWatcherService();
  fileWatcher.setExtensionContext(context);

  // Load previous state if available
  void graphStore.loadFromStorage(context);

  if (vscode.workspace.workspaceFolders?.[0]) {
    fileWatcher.startWatching(vscode.workspace.workspaceFolders[0].uri.fsPath);
  }

  // ── 3. Register services in Registry ────────────────────────────────────
  Registry.register(GraphStore, graphStore);
  Registry.register(NpmRegistryService, npmService);
  Registry.register(VariableTracker, variableTracker);
  Registry.register(SidebarProvider, sidebarProvider);
  Registry.register(FileWatcherService, fileWatcher);

  context.subscriptions.push(fileWatcher);
  
  // Register Debug Adapter Tracker Factory for all debuggers
  context.subscriptions.push(
    vscode.debug.registerDebugAdapterTrackerFactory('*', variableTracker)
  );

  // ── 4. Register VS Code contribution points ──────────────────────────────

  // Sidebar webview view
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      SidebarProvider.VIEW_ID,
      sidebarProvider,
      {
        webviewOptions: {
          // Keeps the webview alive when the sidebar is hidden.
          // Memory cost: yes. UX cost of losing state: higher.
          retainContextWhenHidden: true,
        },
      },
    ),
  );

  // Commands
  context.subscriptions.push(
    registerAnalyzeProjectCommand(context),
    registerAnalyzeFileCommand(context),
    registerScanDependenciesCommand(context),
    registerOpenEntityCommand(context),
    registerShowEntityDetailsCommand(context),
    registerIgnoreDeadCodeCommand(context),
    registerDeleteDeadCodeCommand(context),
    registerUpdatePackageCommand(context),
    registerTrackVariableCommand(context),
    registerUntrackVariableCommand(context),
    registerShowVariableTimelineCommand(context),
    registerAskAiCommand(context),
    vscode.commands.registerCommand('devxray.openDashboard', async () => {
      await vscode.commands.executeCommand('devxray.sidebarView.focus');
    }),
    vscode.commands.registerCommand('devxray.setApiKey', async () => {
      const apiKey = await vscode.window.showInputBox({
        prompt: 'Enter your OpenRouter API key (stored securely in VS Code SecretStorage)',
        password: true,
        ignoreFocusOut: true,
      });
      if (apiKey === undefined) {
        return;
      }
      const trimmed = apiKey.trim();
      if (!trimmed) {
        void vscode.window.showWarningMessage('DevXray: API key was empty and not saved.');
        return;
      }
      await LlmService.storeApiKey(trimmed);
      void vscode.window.showInformationMessage('DevXray: AI API key saved securely.');
    })
  );

  // Tree Views
  const codebaseTreeProvider = new CodebaseTreeProvider();
  const deadCodeTreeProvider = new DeadCodeTreeProvider();
  const dependencyTreeProvider = new DependencyTreeProvider();
  const variableTreeProvider = new VariableTreeProvider();

  Registry.register(DependencyTreeProvider, dependencyTreeProvider);
  
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('devxray.codebaseTree', codebaseTreeProvider),
    vscode.window.registerTreeDataProvider('devxray.deadCodeTree', deadCodeTreeProvider),
    vscode.window.registerTreeDataProvider('devxray.dependencyTree', dependencyTreeProvider),
    vscode.window.registerTreeDataProvider('devxray.variableTree', variableTreeProvider)
  );

  // Performance Analyzer
  PerformanceDiagnostics.initialize(context);
  const perfCodeLensProvider = new PerformanceCodeLensProvider();
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      [
        { language: 'typescript' },
        { language: 'javascript' },
        { language: 'typescriptreact' },
        { language: 'javascriptreact' }
      ],
      perfCodeLensProvider
    )
  );

  // Debounce performance analysis per document so typing does not re-parse on every keystroke.
  const analysisTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const scheduleAnalysis = (document: vscode.TextDocument): void => {
    const key = document.uri.toString();
    const existing = analysisTimers.get(key);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      analysisTimers.delete(key);
      PerformanceDiagnostics.analyzeDocument(document);
    }, 300);
    analysisTimers.set(key, timer);
  };

  if (vscode.window.activeTextEditor) {
    PerformanceDiagnostics.analyzeDocument(vscode.window.activeTextEditor.document);
  }

  context.subscriptions.push(
    {
      dispose: (): void => {
        for (const timer of analysisTimers.values()) {
          clearTimeout(timer);
        }
        analysisTimers.clear();
      },
    },
    vscode.workspace.onDidChangeTextDocument((event) => {
      scheduleAnalysis(event.document);
    }),
    vscode.workspace.onDidOpenTextDocument((document) => {
      PerformanceDiagnostics.analyzeDocument(document);
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      const key = document.uri.toString();
      const existing = analysisTimers.get(key);
      if (existing) {
        clearTimeout(existing);
        analysisTimers.delete(key);
      }
      PerformanceDiagnostics.clear(document.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('devxray.enablePerformanceAnalysis')) {
        const enabled = vscode.workspace
          .getConfiguration('devxray')
          .get<boolean>('enablePerformanceAnalysis', true);
        if (!enabled) {
          PerformanceDiagnostics.clearAll();
        } else {
          for (const doc of vscode.workspace.textDocuments) {
            PerformanceDiagnostics.analyzeDocument(doc);
          }
        }
        perfCodeLensProvider.refresh();
      }
    })
  );

  Logger.info('extension', 'DevXray activated successfully');
}

/**
 * Called by VS Code when the extension is deactivated (workspace closed, VS Code quit, etc.)
 */
export function deactivate(): void {
  Logger.info('extension', 'DevXray deactivating…');
  // Individual disposables are cleaned up via context.subscriptions automatically.
  // Add any extra teardown here if needed in later phases.
}
