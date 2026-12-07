/* CHG3-004 driver shim (THROWAWAY, deleted after gate). ESM so top-level await
 * completes WASM init BEFORE the class is exported — fully synchronous use after.
 * Implements the tiny better-sqlite3 surface used by migrate scripts. */
import fs from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const initSqlJs = require('C:\\Users\\heman_naocpgi\\AppData\\Local\\Temp\\opencode\\file310\\node_modules\\sql.js');

const SQL = await initSqlJs();

function toRows(res) {
  if (!res.length) return [];
  const cols = res[0].columns;
  return res[0].values.map((v) => Object.fromEntries(cols.map((c, i) => [c, v[i]])));
}

export default class Database {
  constructor(dbPath) {
    if (!fs.existsSync(dbPath)) throw new Error(`sqlite file not found: ${dbPath}`);
    this.db = new SQL.Database(fs.readFileSync(dbPath));
  }
  prepare(sqlText) {
    const db = this.db;
    return {
      all() { return toRows(db.exec(sqlText)); },
      get() { return toRows(db.exec(sqlText))[0]; },
    };
  }
  close() { this.db.close(); }
}
