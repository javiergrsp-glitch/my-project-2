import type * as SQLite from 'expo-sqlite';

export type SQLiteDatabase = SQLite.SQLiteDatabase;

export async function openDatabaseAsync(_databaseName: string): Promise<SQLiteDatabase> {
  throw new Error('SQLite native client is not used on web.');
}
