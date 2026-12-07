import fs from 'node:fs';

function clean(file) {
  let sql = fs.readFileSync(file, 'utf8');
  sql = sql.replace(/^\\restrict .*$/gm, '');
  sql = sql.replace(/^\\unrestrict .*$/gm, '');
  sql = sql.replace(/^CREATE SCHEMA public;\s*$/m, '');
  sql = sql.replace(/^COMMENT ON SCHEMA public IS 'standard public schema';\s*$/m, '');
  sql = sql.replace(/--\r?\n-- Name: rls_auto_enable\(\);[\s\S]*?\r?\n\$\$;\r?\n?/g, '');
  return sql.trim();
}

const core = clean('migration/core_schema.sql');
const bigdata = clean('migration/bigdata_schema.sql');
const extras = fs.readFileSync('migration/era_extras.sql', 'utf8').trim();
const out = ['BEGIN;', core, bigdata, extras, 'COMMIT;', ''].join('\n\n');

fs.writeFileSync('migration/era_schema.sql', out);
console.log(`migration/era_schema.sql ${Buffer.byteLength(out)} bytes`);
