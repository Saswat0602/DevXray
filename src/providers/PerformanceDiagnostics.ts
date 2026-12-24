// src/providers/PerformanceDiagnostics.ts
// ─────────────────────────────────────────────────────────────────────────────
// Manages the VS Code Diagnostic Collection for performance issues.
// ─────────────────────────────────────────────────────────────────────────────

import * as vscode from 'vscode';
import * as ts from 'typescript';
import { PerformanceAnalyzer } from '../analyzer/performance/performanceAnalyzer';
import { PerformanceIssue } from '../analyzer/performance/rules/Rule';

const SUPPORTED_LANGUAGES = new Set([
  'typescript',
  'javascript',
  'typescriptreact',
  'javascriptreact',
]);

interface CachedAnalysis {
  version: number;
  issues: PerformanceIssue[];
}

export class PerformanceDiagnostics {
  private static _collection: vscode.DiagnosticCollection;
  private static _cache = new Map<string, CachedAnalysis>();

  public static initialize(context: vscode.ExtensionContext): void {
    this._collection = vscode.languages.createDiagnosticCollection('devxray-perf');
    context.subscriptions.push(this._collection);
  }

  public static analyzeDocument(document: vscode.TextDocument): PerformanceIssue[] {
    if (!SUPPORTED_LANGUAGES.has(document.languageId)) {
      return [];
    }

    const enabled = vscode.workspace
      .getConfiguration('devxray')
      .get<boolean>('enablePerformanceAnalysis', true);
    if (!enabled) {
      this.clear(document.uri);
      return [];
    }

    const sourceFile = ts.createSourceFile(
      document.fileName,
      document.getText(),
      ts.ScriptTarget.Latest,
      true,
    );

    const issues = PerformanceAnalyzer.analyze(sourceFile);
    this._cache.set(document.uri.toString(), { version: document.version, issues });
    this._updateDiagnostics(document.uri, issues);

    return issues;
  }

  /**
   * Returns cached issues when the document version matches, avoiding duplicate
   * AST parses between editor change listeners and CodeLens providers.
   */
  public static getIssues(document: vscode.TextDocument): PerformanceIssue[] {
    const cached = this._cache.get(document.uri.toString());
    if (cached && cached.version === document.version) {
      return cached.issues;
    }
    return this.analyzeDocument(document);
  }

  public static clear(uri: vscode.Uri): void {
    this._cache.delete(uri.toString());
    this._collection.delete(uri);
  }

  public static clearAll(): void {
    this._cache.clear();
    this._collection.clear();
  }

  private static _updateDiagnostics(uri: vscode.Uri, issues: PerformanceIssue[]): void {
    const diagnostics = issues.map((issue) => {
      const range = new vscode.Range(
        issue.line,
        issue.character,
        issue.endLine,
        issue.endCharacter,
      );

      let severity = vscode.DiagnosticSeverity.Information;
      if (issue.severity === 'HIGH') {
        severity = vscode.DiagnosticSeverity.Error;
      } else if (issue.severity === 'MEDIUM') {
        severity = vscode.DiagnosticSeverity.Warning;
      }

      const diagnostic = new vscode.Diagnostic(
        range,
        `DevXray [${issue.ruleName}]: ${issue.message}\n${issue.suggestion ?? ''}`,
        severity,
      );

      diagnostic.code = issue.ruleId;
      diagnostic.source = 'DevXray Perf';
      return diagnostic;
    });

    this._collection.set(uri, diagnostics);
  }
}
