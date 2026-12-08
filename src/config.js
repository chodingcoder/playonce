// @ts-check
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PlayonceError } from './util.js';

/**
 * Optional project settings in playonce.config.json at the project root.
 * @typedef {{ game?: string, url?: string, serve?: string, port?: number, size?: string, browser?: string }} Config
 */

/**
 * @param {string} root
 * @returns {Config}
 */
export function readConfig(root) {
  const file = path.join(root, 'playonce.config.json');
  if (!existsSync(file)) return {};
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new PlayonceError(`playonce.config.json is not valid JSON: ${/** @type {Error} */ (err).message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new PlayonceError('playonce.config.json must hold an object, e.g. { "game": "http://localhost:5173" }');
  if (data.url && !data.game) data.game = data.url;
  return data;
}
