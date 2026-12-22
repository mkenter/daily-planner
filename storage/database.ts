import * as SQLite from 'expo-sqlite';
import { migrate } from './migrations';

export async function openPlannerDatabase(name = 'planner.db'): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(name);
  try {
    await migrate(db);
    return db;
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}
