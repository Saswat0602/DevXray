// src/providers/AiAssistantPanel.ts
// ─────────────────────────────────────────────────────────────────────────────
// Webview panel for the AI Chat Assistant.
// ─────────────────────────────────────────────────────────────────────────────

import * as vscode from 'vscode';
import { Registry } from '../core/registry';
import { GraphStore } from '../core/graphStore';
import { ContextBuilder } from '../analyzer/ai/contextBuilder';
import { LlmService, ChatMessage } from '../analyzer/ai/LlmService';
import { Logger } from '../core/logger';
import { buildWebviewCsp, createNonce } from './webviewSecurity';

function isSendMessagePayload(raw: unknown): raw is { command: 'sendMessage'; text: string } {
  if (typeof raw !== 'object' || raw === null) {
    return false;
  }
  const candidate = raw as Record<string, unknown>;
  return candidate.command === 'sendMessage' && typeof candidate.text === 'string';
}

export class AiAssistantPanel {
  public static currentPanel: AiAssistantPanel | undefined;
  public static readonly viewType = 'devxrayAiAssistant';

  private readonly _panel: vscode.WebviewPanel;
  private _disposables: vscode.Disposable[] = [];
  private _messages: ChatMessage[] = [];

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri) {
    this._panel = panel;
    AiAssistantPanel.currentPanel = this;

    this._panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [extensionUri],
    };

    this._panel.webview.html = this._getHtmlForWebview(this._panel.webview);

    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

    this._panel.webview.onDidReceiveMessage(
      async (message: unknown) => {
        if (isSendMessagePayload(message)) {
          await this._handleUserMessage(message.text);
        }
      },
      null,
      this._disposables,
    );

    this._initializeConversation();
  }

  public static show(extensionUri: vscode.Uri): void {
    if (AiAssistantPanel.currentPanel) {
      AiAssistantPanel.currentPanel._panel.reveal(vscode.ViewColumn.Beside);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      AiAssistantPanel.viewType,
      'Ask DevXray (AI)',
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true },
    );

    new AiAssistantPanel(panel, extensionUri);
  }

  public dispose(): void {
    AiAssistantPanel.currentPanel = undefined;
    this._panel.dispose();
    while (this._disposables.length) {
      const disposable = this._disposables.pop();
      disposable?.dispose();
    }
  }

  private _initializeConversation(): void {
    const graphStore = Registry.has(GraphStore) ? Registry.get(GraphStore) : undefined;
    if (!graphStore) {
      this._updateWebview([
        { role: 'assistant', content: 'GraphStore is not initialized. Please analyze the project first.' },
      ]);
      return;
    }

    const systemContext = ContextBuilder.buildContext(graphStore);

    this._messages.push({
      role: 'system',
      content: `You are DevXray, an expert AI coding assistant. You have deep knowledge of the user's project structure based on the following context.\n\n${systemContext}\n\nAnswer the user's questions clearly and concisely. Format code blocks properly.`,
    });

    this._messages.push({
      role: 'assistant',
      content: "Hello! I'm DevXray AI. I've analyzed your project's architecture. What would you like to know?",
    });
    this._updateWebview();
  }

  private async _handleUserMessage(text: string): Promise<void> {
    if (!text.trim()) {
      return;
    }

    this._messages.push({ role: 'user', content: text });
    this._updateWebview(undefined, true);

    const graphStore = Registry.has(GraphStore) ? Registry.get(GraphStore) : undefined;
    if (graphStore && this._messages[0]?.role === 'system') {
      const focusedContext = ContextBuilder.buildContext(graphStore, { query: text });
      this._messages[0] = {
        role: 'system',
        content: `You are DevXray, an expert AI coding assistant. You have deep knowledge of the user's project structure based on the following context.\n\n${focusedContext}\n\nAnswer the user's questions clearly and concisely. Format code blocks properly.`,
      };
    }

    try {
      const response = await LlmService.generateResponse(this._messages);
      this._messages.push({ role: 'assistant', content: response });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      Logger.error('AiAssistant', `Failed to generate response: ${message}`);
      this._messages.push({ role: 'assistant', content: `**Error:** ${message}` });
    }

    this._updateWebview();
  }

  private _updateWebview(overrideMessages?: ChatMessage[], isLoading = false): void {
    const messagesToRender = overrideMessages ?? this._messages.filter((m) => m.role !== 'system');
    void this._panel.webview.postMessage({
      command: 'renderMessages',
      messages: messagesToRender,
      isLoading,
    });
  }

  private _getHtmlForWebview(webview: vscode.Webview): string {
    const nonce = createNonce();
    const csp = buildWebviewCsp(webview.cspSource, nonce);

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <title>DevXray AI</title>
  <style>
    body {
      font-family: var(--vscode-font-family);
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      height: 100vh;
      background-color: var(--vscode-editor-background);
      color: var(--vscode-foreground);
    }
    #chat-container {
      flex: 1;
      overflow-y: auto;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .message {
      padding: 12px 16px;
      border-radius: 8px;
      max-width: 85%;
      line-height: 1.5;
    }
    .message.user {
      align-self: flex-end;
      background-color: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }
    .message.assistant {
      align-self: flex-start;
      background-color: var(--vscode-editorWidget-background);
      border: 1px solid var(--vscode-widget-border);
    }
    .message pre {
      background-color: var(--vscode-textCodeBlock-background);
      padding: 10px;
      border-radius: 4px;
      overflow-x: auto;
    }
    .message code {
      font-family: var(--vscode-editor-font-family);
    }
    #input-container {
      padding: 16px;
      border-top: 1px solid var(--vscode-panel-border);
      background-color: var(--vscode-editor-background);
    }
    #message-input {
      width: 100%;
      box-sizing: border-box;
      padding: 12px;
      border: 1px solid var(--vscode-input-border);
      background-color: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border-radius: 4px;
      resize: none;
      font-family: var(--vscode-font-family);
    }
    #message-input:focus {
      outline: 1px solid var(--vscode-focusBorder);
    }
    .loading {
      align-self: flex-start;
      padding: 12px 16px;
      font-style: italic;
      color: var(--vscode-descriptionForeground);
    }
  </style>
</head>
<body>
  <div id="chat-container"></div>
  <div id="input-container">
    <textarea id="message-input" rows="3" placeholder="Ask about your codebase... (Press Enter to send, Shift+Enter for new line)"></textarea>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const chatContainer = document.getElementById('chat-container');
    const messageInput = document.getElementById('message-input');

    function escapeHtml(text) {
      return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    // Escape first so untrusted LLM or user output can never inject HTML/scripts.
    function renderMarkdown(text) {
      let html = escapeHtml(text);
      html = html.replace(/\\x60\\x60\\x60[\\w-]*\\n([\\s\\S]*?)\\x60\\x60\\x60/g, '<pre><code>$1</code></pre>');
      html = html.replace(/\\x60([^\\x60]+)\\x60/g, '<code>$1</code>');
      html = html.replace(/\\*\\*([\\s\\S]*?)\\*\\*/g, '<strong>$1</strong>');
      html = html.replace(/\\n/g, '<br/>');
      return html;
    }

    window.addEventListener('message', event => {
      const message = event.data;
      if (message.command === 'renderMessages') {
        chatContainer.innerHTML = '';
        message.messages.forEach(msg => {
          const div = document.createElement('div');
          div.className = 'message ' + (msg.role === 'user' ? 'user' : 'assistant');
          div.innerHTML = renderMarkdown(msg.content);
          chatContainer.appendChild(div);
        });

        if (message.isLoading) {
          const loadingDiv = document.createElement('div');
          loadingDiv.className = 'loading';
          loadingDiv.textContent = 'DevXray is thinking...';
          chatContainer.appendChild(loadingDiv);
        }

        chatContainer.scrollTop = chatContainer.scrollHeight;
      }
    });

    messageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const text = messageInput.value;
        if (text.trim()) {
          vscode.postMessage({ command: 'sendMessage', text });
          messageInput.value = '';
        }
      }
    });
  </script>
</body>
</html>`;
  }
}
