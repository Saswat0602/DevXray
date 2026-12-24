// src/analyzer/debugger/variableTracker.ts
// ─────────────────────────────────────────────────────────────────────────────
// Hooks into the VS Code Debug Adapter Protocol to track variable values over time.
// ─────────────────────────────────────────────────────────────────────────────

import * as vscode from 'vscode';
import { Logger } from '../../core/logger';

export interface VariableHistoryEntry {
  timestamp: number;
  value: string;
  filePath?: string;
  line?: number;
}

interface DapStoppedEvent {
  type: 'event';
  event: 'stopped';
  body?: { threadId?: number };
}

interface DapStackTraceResponse {
  stackFrames?: Array<{
    id?: number;
    line?: number;
    source?: { path?: string };
  }>;
}

interface DapEvaluateResponse {
  result?: string;
}

function isDapStoppedEvent(message: unknown): message is DapStoppedEvent {
  if (typeof message !== 'object' || message === null) {
    return false;
  }
  const candidate = message as { type?: unknown; event?: unknown };
  return candidate.type === 'event' && candidate.event === 'stopped';
}

export class VariableTracker implements vscode.DebugAdapterTrackerFactory {
  private readonly _trackedVariables = new Set<string>();
  private readonly _history = new Map<string, VariableHistoryEntry[]>();

  private _onDidChangeTracking = new vscode.EventEmitter<void>();
  public readonly onDidChangeTracking = this._onDidChangeTracking.event;

  public trackVariable(name: string): void {
    if (!this._trackedVariables.has(name)) {
      this._trackedVariables.add(name);
      this._history.set(name, []);
      Logger.info('VariableTracker', `Started tracking: ${name}`);
      this._onDidChangeTracking.fire();
    }
  }

  public untrackVariable(name: string): void {
    if (this._trackedVariables.has(name)) {
      this._trackedVariables.delete(name);
      this._history.delete(name);
      Logger.info('VariableTracker', `Stopped tracking: ${name}`);
      this._onDidChangeTracking.fire();
    }
  }

  public clearHistory(name?: string): void {
    if (name !== undefined) {
      if (this._history.has(name)) {
        this._history.set(name, []);
        this._onDidChangeTracking.fire();
      }
      return;
    }

    for (const key of this._history.keys()) {
      this._history.set(key, []);
    }
    this._onDidChangeTracking.fire();
  }

  public getTrackedVariables(): string[] {
    return Array.from(this._trackedVariables);
  }

  public getHistory(name: string): VariableHistoryEntry[] {
    return this._history.get(name) ?? [];
  }

  public getLatestValue(name: string): string | undefined {
    const history = this._history.get(name);
    if (!history || history.length === 0) {
      return undefined;
    }
    return history[history.length - 1].value;
  }

  public createDebugAdapterTracker(
    session: vscode.DebugSession,
  ): vscode.ProviderResult<vscode.DebugAdapterTracker> {
    Logger.info('VariableTracker', `Attached to debug session: ${session.name}`);

    return {
      onDidSendMessage: (message: unknown): void => {
        void this._handleDAPMessage(session, message);
      },
    };
  }

  private async _handleDAPMessage(session: vscode.DebugSession, message: unknown): Promise<void> {
    if (!isDapStoppedEvent(message)) {
      return;
    }

    const threadId = message.body?.threadId;
    if (typeof threadId !== 'number') {
      return;
    }

    try {
      const stackTraceResponse = (await session.customRequest('stackTrace', {
        threadId,
        levels: 1,
      })) as DapStackTraceResponse | undefined;
      const topFrame = stackTraceResponse?.stackFrames?.[0];
      const frameId = topFrame?.id;

      if (typeof frameId !== 'number') {
        return;
      }

      const filePath = topFrame?.source?.path;
      const line = typeof topFrame?.line === 'number' ? topFrame.line : undefined;

      for (const variableName of this._trackedVariables) {
        try {
          const evaluateResponse = (await session.customRequest('evaluate', {
            expression: variableName,
            frameId,
            context: 'watch',
          })) as DapEvaluateResponse | undefined;

          this._recordValue(variableName, evaluateResponse?.result ?? 'undefined', filePath, line);
        } catch {
          this._recordValue(variableName, '<out of scope>', filePath, line);
        }
      }
    } catch (err) {
      Logger.warn('VariableTracker', 'Failed to retrieve stack frames during stopped event', err);
    }
  }

  private _recordValue(name: string, value: string, filePath?: string, line?: number): void {
    const history = this._history.get(name);
    if (!history) {
      return;
    }

    const previous = history[history.length - 1];
    if (previous && previous.value === value && previous.filePath === filePath && previous.line === line) {
      return;
    }

    history.push({ timestamp: Date.now(), value, filePath, line });
    this._onDidChangeTracking.fire();
  }
}
