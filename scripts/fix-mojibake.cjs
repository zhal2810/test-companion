// Perbaiki mojibake UTF-8 yang terbaca sebagai cp1252 (mis. "â€”" -> "—").
const fs = require('fs');
const path = require('path');

const MAP = {
  'â€”': '—',
  'â€“': '–',
  'â€¦': '…',
  'Â·': '·',
  'â€™': '’',
  'â€œ': '“',
  'â€\x9d': '”',
  'Ã—': '×',
  'â‚¬': '€',
  'Â ': ' ',
};

const ROOTS = ['src', 'functions'];
let files = 0;
let replaced = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      walk(file);
      continue;
    }
    if (!/\.(ts|tsx|css|html|md|json)$/.test(entry.name)) continue;
    const src = fs.readFileSync(file, 'utf8');
    let out = src;
    for (const [bad, good] of Object.entries(MAP)) {
      if (out.includes(bad)) {
        out = out.split(bad).join(good);
        replaced += 1;
      }
    }
    if (out !== src) {
      fs.writeFileSync(file, out, 'utf8');
      files += 1;
    }
  }
}

for (const root of ROOTS) walk(root);
console.log(`files=${files} patterns=${replaced}`);
