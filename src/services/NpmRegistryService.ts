// src/services/NpmRegistryService.ts
// ─────────────────────────────────────────────────────────────────────────────
// Service for fetching and caching package versions from the npm registry.
// ─────────────────────────────────────────────────────────────────────────────

import * as https from 'https';
import { Logger } from '../core/logger';

interface CacheEntry {
  version: string | null;
  expiresAt: number;
}

const REQUEST_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 5 * 60_000;

export class NpmRegistryService {
  private _versionCache = new Map<string, CacheEntry>();
  private _pendingRequests = new Map<string, Promise<string | null>>();

  /**
   * Fetches the latest version of a package from the npm registry.
   * Caches successful lookups and 404 responses for a bounded TTL;
   * transient network errors are not cached so future scans retry.
   */
  public async getLatestVersion(packageName: string): Promise<string | null> {
    const cached = this._versionCache.get(packageName);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.version;
    }

    const pending = this._pendingRequests.get(packageName);
    if (pending) {
      return pending;
    }

    const promise = this._fetchFromRegistry(packageName)
      .then((version) => {
        this._versionCache.set(packageName, {
          version,
          expiresAt: Date.now() + CACHE_TTL_MS,
        });
        this._pendingRequests.delete(packageName);
        return version;
      })
      .catch((err: unknown) => {
        Logger.warn('NpmRegistryService', `Failed to fetch version for ${packageName}`, err);
        this._pendingRequests.delete(packageName);
        return null;
      });

    this._pendingRequests.set(packageName, promise);
    return promise;
  }

  private _fetchFromRegistry(packageName: string): Promise<string | null> {
    return new Promise((resolve, reject) => {
      const url = `https://registry.npmjs.org/-/package/${encodeURIComponent(packageName)}/dist-tags`;

      const req = https.get(url, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          if (res.statusCode === 404) {
            resolve(null);
          } else {
            reject(new Error(`Status Code: ${res.statusCode ?? 'unknown'}`));
          }
          return;
        }

        let rawData = '';
        res.on('data', (chunk: Buffer | string) => {
          rawData += chunk.toString();
        });
        res.on('end', () => {
          try {
            const parsedData = JSON.parse(rawData) as { latest?: unknown };
            resolve(typeof parsedData.latest === 'string' ? parsedData.latest : null);
          } catch (e) {
            reject(e);
          }
        });
      });

      req.setTimeout(REQUEST_TIMEOUT_MS, () => {
        req.destroy(new Error(`npm registry request timed out after ${REQUEST_TIMEOUT_MS}ms`));
      });

      req.on('error', (e) => {
        reject(e);
      });
    });
  }

  public clearCache(): void {
    this._versionCache.clear();
    this._pendingRequests.clear();
  }
}
