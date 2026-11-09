// src/analyzer/ai/LlmService.ts
// ─────────────────────────────────────────────────────────────────────────────
// Handles communication with the LLM API (OpenRouter or Local).
// Uses Node's native HTTP/HTTPS modules for zero external dependencies.
// ─────────────────────────────────────────────────────────────────────────────

import * as vscode from 'vscode';
import * as http from 'http';
import * as https from 'https';
import { Logger } from '../../core/logger';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
}

const API_KEY_SECRET_ID = 'devxray.ai.apiKey';
const REQUEST_TIMEOUT_MS = 20_000;

function extractAssistantContent(parsed: unknown): string | undefined {
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }
  const choices = (parsed as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return undefined;
  }
  const firstChoice = choices[0] as { message?: unknown } | undefined;
  if (typeof firstChoice?.message !== 'object' || firstChoice.message === null) {
    return undefined;
  }
  const content = (firstChoice.message as { content?: unknown }).content;
  return typeof content === 'string' ? content : undefined;
}

export class LlmService {
  private static _secrets: vscode.SecretStorage | undefined;

  public static initializeSecrets(secrets: vscode.SecretStorage): void {
    this._secrets = secrets;
  }

  public static async storeApiKey(apiKey: string): Promise<void> {
    if (!this._secrets) {
      throw new Error('SecretStorage is not initialized.');
    }
    await this._secrets.store(API_KEY_SECRET_ID, apiKey);
  }

  public static async getApiKey(): Promise<string> {
    const secretKey = await this._secrets?.get(API_KEY_SECRET_ID);
    if (secretKey && secretKey.trim().length > 0) {
      return secretKey.trim();
    }
    // Fallback for users who configured the legacy plain-text setting.
    const config = vscode.workspace.getConfiguration('devxray.ai');
    return config.get<string>('apiKey', '').trim();
  }

  /**
   * Sends a chat completion request to the configured AI provider.
   */
  public static async generateResponse(messages: ChatMessage[]): Promise<string> {
    const config = vscode.workspace.getConfiguration('devxray.ai');
    const provider = config.get<string>('provider', 'openrouter');
    const model = config.get<string>('model', 'openai/gpt-4o-mini');

    if (provider === 'local') {
      const endpoint = config.get<string>('localEndpoint', 'http://127.0.0.1:11434/v1/chat/completions');
      return this._postRequest(endpoint, { model, messages });
    }

    const apiKey = await this.getApiKey();
    if (!apiKey) {
      throw new Error(
        'OpenRouter API key is missing. Run "DevXray: Set AI API Key" to store it securely.',
      );
    }

    return this._postRequest(
      'https://openrouter.ai/api/v1/chat/completions',
      { model, messages },
      apiKey,
    );
  }

  private static _postRequest(
    urlStr: string,
    body: ChatCompletionRequest,
    apiKey?: string,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      let url: URL;
      try {
        url = new URL(urlStr);
      } catch {
        reject(new Error(`Invalid AI endpoint URL: ${urlStr}`));
        return;
      }

      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        reject(new Error(`Unsupported AI endpoint protocol: ${url.protocol}`));
        return;
      }

      const isHttps = url.protocol === 'https:';
      const payload = JSON.stringify(body);

      const options: https.RequestOptions = {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          'HTTP-Referer': 'https://github.com/Saswat0602/DevXray',
          'X-Title': 'DevXray IDE Extension',
        },
      };

      const req = (isHttps ? https : http).request(options, (res) => {
        let data = '';

        res.on('data', (chunk: Buffer | string) => {
          data += chunk.toString();
        });

        res.on('end', () => {
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) {
            try {
              const parsed: unknown = JSON.parse(data);
              const content = extractAssistantContent(parsed);
              if (content !== undefined) {
                resolve(content);
              } else {
                reject(new Error('Invalid response format from API.'));
              }
            } catch (e: unknown) {
              const errMsg = e instanceof Error ? e.message : String(e);
              reject(new Error(`Failed to parse API response: ${errMsg}`));
            }
          } else {
            reject(new Error(`API Error ${status}: ${data}`));
          }
        });
      });

      req.setTimeout(REQUEST_TIMEOUT_MS, () => {
        req.destroy(new Error(`AI request timed out after ${REQUEST_TIMEOUT_MS}ms`));
      });

      req.on('error', (err) => {
        Logger.error('LlmService', `Network request failed: ${err.message}`);
        reject(err);
      });

      req.write(payload);
      req.end();
    });
  }
}
