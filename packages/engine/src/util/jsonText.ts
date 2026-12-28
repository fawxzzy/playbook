import fs from 'node:fs';

/**
 * Removes one leading UTF-8 byte order mark. Windows editors and PowerShell (`Out-File`, `Set-Content -Encoding utf8`
 * on 5.1) write it; JSON.parse rejects it ("Unexpected token"), so a config saved that way used to crash verify.
 */
export const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** JSON.parse that tolerates a leading BOM. Every other parse error still throws. */
export const parseJsonText = (text: string): unknown => JSON.parse(stripBom(text));

/** Reads a UTF-8 file and parses it as JSON, tolerating a leading BOM. */
export const readJsonFile = (filePath: string): unknown => parseJsonText(fs.readFileSync(filePath, 'utf8'));
