// Compatible with expo-sqlite's SQLiteDatabase and test adapters.
export interface MigrationDatabase {
  execAsync(sql: string): Promise<void>;
  getFirstAsync<T>(sql: string): Promise<T | null>;
}

const migrations = [
  `CREATE TABLE tasks (
    id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('task','goal','next_action')),
    status TEXT NOT NULL CHECK(status IN ('open','waiting','done','archived')),
    due_date TEXT, goal_id TEXT REFERENCES tasks(id)
  );
  CREATE TABLE plan_decisions (
    id TEXT PRIMARY KEY NOT NULL, local_date TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id), decision TEXT NOT NULL,
    UNIQUE(local_date, task_id)
  );
  CREATE TABLE intentions (
    id TEXT PRIMARY KEY NOT NULL, text TEXT NOT NULL,
    active INTEGER NOT NULL CHECK(active IN (0,1))
  );`,
  `CREATE TABLE today_entries (
    local_date TEXT NOT NULL, entry_id TEXT NOT NULL, task_id TEXT NOT NULL REFERENCES tasks(id),
    why_now TEXT NOT NULL, optional INTEGER NOT NULL, accepted INTEGER NOT NULL,
    proposed_title TEXT, PRIMARY KEY(local_date, entry_id)
  );
  CREATE TABLE commitments (
    id TEXT PRIMARY KEY NOT NULL, local_date TEXT NOT NULL, title TEXT NOT NULL,
    start_time TEXT NOT NULL, end_time TEXT NOT NULL
  );`,
  `CREATE TRIGGER today_boolean_insert BEFORE INSERT ON today_entries WHEN NEW.optional NOT IN (0,1) OR NEW.accepted NOT IN (0,1) BEGIN SELECT RAISE(ABORT, 'Invalid today boolean'); END;
  CREATE TRIGGER today_boolean_update BEFORE UPDATE ON today_entries WHEN NEW.optional NOT IN (0,1) OR NEW.accepted NOT IN (0,1) BEGIN SELECT RAISE(ABORT, 'Invalid today boolean'); END;`,
];

export async function migrate(db: MigrationDatabase): Promise<void> {
  await db.execAsync('PRAGMA foreign_keys = ON');
  await db.execAsync('BEGIN IMMEDIATE');
  try {
    const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    const version = row?.user_version;
    if (version == null || version < 0 || version > migrations.length) throw new Error('Unsupported database version');
    for (let i = version; i < migrations.length; i++) {
      await db.execAsync(migrations[i]);
      await db.execAsync(`PRAGMA user_version = ${i + 1}`);
    }
    await db.execAsync('COMMIT');
  } catch (error) {
    await db.execAsync('ROLLBACK');
    throw error;
  }
}
