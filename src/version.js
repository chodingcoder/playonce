// @ts-check
import { readFileSync } from 'node:fs';

/** The version in package.json (the only place to change it). */
export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
