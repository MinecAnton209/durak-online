import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LOCALES = ['en', 'ru', 'uk'];
const SERVER_DIRS = ['handlers', 'services', 'routes', 'middlewares', 'db', 'utils'];

const readLocale = (lng) => JSON.parse(readFileSync(join(ROOT, 'client/src/locales', `${lng}.json`), 'utf8'));

const flattenKeys = (obj, prefix = '') => Object.entries(obj).flatMap(([key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return value && typeof value === 'object' ? flattenKeys(value, full) : [full];
});

const listTsFiles = (dir) => readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? listTsFiles(path) : (path.endsWith('.ts') ? [path] : []);
});

const collectServerErrorKeys = () => {
    const files = [join(ROOT, 'server.ts'), ...SERVER_DIRS.flatMap((dir) => listTsFiles(join(ROOT, dir)))];
    const keys = new Set();
    for (const file of files) {
        for (const match of readFileSync(file, 'utf8').matchAll(/["'](error_[a-z0-9_]+)["']/g)) {
            keys.add(match[1]);
        }
    }
    return [...keys].sort();
};

describe('locales', () => {
    it('every locale has the same keys as ru', () => {
        const reference = new Set(flattenKeys(readLocale('ru')));
        for (const lng of LOCALES) {
            const keys = new Set(flattenKeys(readLocale(lng)));
            const missing = [...reference].filter((key) => !keys.has(key));
            const extra = [...keys].filter((key) => !reference.has(key));
            expect(missing, `${lng}.json is missing keys`).toEqual([]);
            expect(extra, `${lng}.json has keys ru does not`).toEqual([]);
        }
    });

    it('every error key emitted by the server exists in every locale', () => {
        const errorKeys = collectServerErrorKeys();
        expect(errorKeys.length).toBeGreaterThan(10);
        for (const lng of LOCALES) {
            const keys = new Set(flattenKeys(readLocale(lng)));
            expect(errorKeys.filter((key) => !keys.has(key)), `${lng}.json is missing server error keys`).toEqual([]);
        }
    });

    it('no locale has empty values', () => {
        for (const lng of LOCALES) {
            const data = readLocale(lng);
            const empty = flattenKeys(data).filter((key) => {
                const value = key.split('.').reduce((acc, part) => acc?.[part], data);
                return typeof value === 'string' && value.trim() === '';
            });
            expect(empty, `${lng}.json has empty values`).toEqual([]);
        }
    });
});
