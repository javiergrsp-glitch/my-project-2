import * as SQLite from 'expo-sqlite';

export type SQLiteDatabase = SQLite.SQLiteDatabase;

export async function openDatabaseAsync(databaseName: string): Promise<SQLiteDatabase> {
  return SQLite.openDatabaseAsync(databaseName);
}
