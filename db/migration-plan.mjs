import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// Zero-dependency migration inventory. Detect accidental omissions and number
// gaps before opening a database connection; never run migrations on app boot.
export function getMigrationPlan(root) {
  const directory = join(root, 'db', 'migrations');
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name).sort();
  const migrations = [['0001_initial', 'db/schema.sql']];
  let expected = 2;
  for (const filename of files) {
    const match = /^(\d{4})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/.exec(filename);
    if (!match) throw new Error('Invalid SQL migration filename: ' + filename);
    if (Number(match[1]) !== expected) {
      throw new Error('Missing, duplicate or out-of-sequence migration near: ' + filename
        + ' (expected ' + String(expected).padStart(4, '0') + ')');
    }
    migrations.push([filename.slice(0, -4), 'db/migrations/' + filename]);
    expected += 1;
  }
  return migrations;
}
