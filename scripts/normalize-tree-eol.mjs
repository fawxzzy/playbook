import fs from 'node:fs';
import path from 'node:path';

// Rewrites CRLF to LF in every text file under `dir` (files with a NUL byte are treated as binary and left alone).
// Used by scripts/prepare-cli-wrapper-runtime.mjs: the runtime snapshot is pinned `text eol=lf` in .gitattributes,
// but a Windows checkout with core.autocrlf=true compiles CRLF sources, and tsc keeps those CRLFs inside multi-line
// template literals, so the copied dist came out mixed-EOL and left tracked files dirty. Returns the rewritten paths.
export const normalizeTreeToLf = (dir, { skipDirNames = ['node_modules'] } = {}) => {
  const changed = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirNames.includes(entry.name)) walk(full);
      } else if (entry.isFile()) {
        const buffer = fs.readFileSync(full);
        if (buffer.includes(0) || !buffer.includes(0x0d)) continue;
        const text = buffer.toString('utf8');
        const normalized = text.replace(/\r\n/g, '\n');
        if (normalized !== text) {
          fs.writeFileSync(full, normalized);
          changed.push(full);
        }
      }
    }
  };
  walk(dir);
  return changed;
};
