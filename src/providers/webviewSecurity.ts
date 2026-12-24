// src/providers/webviewSecurity.ts
// ─────────────────────────────────────────────────────────────────────────────
// Security helpers for VS Code webviews (CSP nonces and HTML escaping).
// ─────────────────────────────────────────────────────────────────────────────

import * as crypto from 'crypto';

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function createNonce(): string {
  return crypto.randomBytes(16).toString('base64');
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char] ?? char);
}

export function buildWebviewCsp(cspSource: string, nonce?: string): string {
  const scriptSrc = nonce ? `'nonce-${nonce}'` : "'none'";
  return `default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src ${scriptSrc};`;
}
