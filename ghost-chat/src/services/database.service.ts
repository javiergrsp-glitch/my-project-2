import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';
import { EphemeralMessage, StoredMessageRow } from '../types/vault';
import { decryptText, encryptText } from './keychain.service';

const DB_NAME = 'ghost_vault.db';
const WEB_STORAGE_KEY = 'ghost_chat_vault_rows_v1';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let webRows: StoredMessageRow[] = loadWebRowsInitial();

function loadWebRowsInitial(): StoredMessageRow[] {
  if (Platform.OS !== 'web') {
    return [];
  }
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(WEB_STORAGE_KEY);
      if (raw) {
        return JSON.parse(raw) as StoredMessageRow[];
      }
    }
  } catch {
    // Ignore storage errors in restricted web contexts
  }
  return [];
}

function persistWebRows(rows: StoredMessageRow[]): void {
  webRows = rows;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(WEB_STORAGE_KEY, JSON.stringify(rows));
    }
  } catch {
    // Ignore storage errors in restricted web contexts
  }
}

function getDefaultMidnightExpiration(now = new Date()): number {
  const target = new Date(now);
  target.setHours(23, 59, 59, 999);
  if (now.getTime() >= target.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

async function getNativeDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA secure_delete = ON;
        CREATE TABLE IF NOT EXISTS ephemeral_messages (
          id TEXT PRIMARY KEY NOT NULL,
          ciphertext TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

/**
 * Initializes the local encrypted vault database.
 */
export async function initDatabase(): Promise<void> {
  if (Platform.OS === 'web') {
    return;
  }
  await getNativeDb();
}

/**
 * Encrypts and stores an ephemeral message in the local database.
 */
export async function saveMessage(
  content: string,
  expiresAt: number = getDefaultMidnightExpiration()
): Promise<EphemeralMessage> {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error('Message content cannot be empty');
  }

  const id = Crypto.randomUUID();
  const createdAt = Date.now();
  const ciphertext = await encryptText(trimmed);

  const row: StoredMessageRow = {
    id,
    ciphertext,
    created_at: createdAt,
    expires_at: expiresAt,
  };

  if (Platform.OS === 'web') {
    persistWebRows([row, ...webRows]);
  } else {
    const db = await getNativeDb();
    await db.runAsync(
      'INSERT INTO ephemeral_messages (id, ciphertext, created_at, expires_at) VALUES (?, ?, ?, ?)',
      [row.id, row.ciphertext, row.created_at, row.expires_at]
    );
  }

  return {
    id,
    content: trimmed,
    createdAt,
    expiresAt,
  };
}

/**
 * Reads and decrypts all non-expired ephemeral messages from the vault.
 */
export async function getMessages(): Promise<EphemeralMessage[]> {
  const now = Date.now();
  let rows: StoredMessageRow[];

  if (Platform.OS === 'web') {
    rows = [...webRows].sort((a, b) => b.created_at - a.created_at);
  } else {
    const db = await getNativeDb();
    rows = await db.getAllAsync<StoredMessageRow>(
      'SELECT id, ciphertext, created_at, expires_at FROM ephemeral_messages ORDER BY created_at DESC'
    );
  }

  const decrypted: EphemeralMessage[] = [];
  for (const row of rows) {
    if (row.expires_at <= now) {
      continue;
    }
    try {
      const content = await decryptText(row.ciphertext);
      decrypted.push({
        id: row.id,
        content,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      });
    } catch {
      // Ciphertext is unreadable (e.g., key was rotated/destroyed); skip safely
    }
  }

  return decrypted;
}

/**
 * Returns the raw number of encrypted rows currently stored in the database.
 */
export async function getRawRowCount(): Promise<number> {
  if (Platform.OS === 'web') {
    return webRows.length;
  }
  const db = await getNativeDb();
  const result = await db.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) as count FROM ephemeral_messages'
  );
  return result?.count ?? 0;
}

/**
 * Deletes a single message by ID.
 */
export async function deleteMessage(id: string): Promise<void> {
  if (Platform.OS === 'web') {
    persistWebRows(webRows.filter((row) => row.id !== id));
    return;
  }
  const db = await getNativeDb();
  await db.runAsync('DELETE FROM ephemeral_messages WHERE id = ?', [id]);
}

/**
 * Deletes only messages whose expiration timestamp has passed.
 */
export async function deleteExpiredMessages(now = Date.now()): Promise<number> {
  if (Platform.OS === 'web') {
    const before = webRows.length;
    persistWebRows(webRows.filter((row) => row.expires_at > now));
    return before - webRows.length;
  }
  const db = await getNativeDb();
  const result = await db.runAsync('DELETE FROM ephemeral_messages WHERE expires_at <= ?', [now]);
  return result.changes;
}

/**
 * Cryptographically shreds all stored rows:
 * 1. Overwrites ciphertexts in-place with random noise.
 * 2. Deletes all rows with secure_delete enabled.
 * 3. Runs VACUUM to reclaim and zero freed SQLite pages.
 */
export async function shredAllMessages(): Promise<{ count: number; vacuumed: boolean }> {
  const randomNoise = Array.from(Crypto.getRandomBytes(32))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  if (Platform.OS === 'web') {
    const count = webRows.length;
    for (const row of webRows) {
      row.ciphertext = randomNoise;
    }
    persistWebRows([]);
    return { count, vacuumed: true };
  }

  const db = await getNativeDb();
  const countRow = await db.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) as count FROM ephemeral_messages'
  );
  const count = countRow?.count ?? 0;

  if (count > 0) {
    await db.runAsync('UPDATE ephemeral_messages SET ciphertext = ?', [randomNoise]);
    await db.execAsync('DELETE FROM ephemeral_messages;');
  }
  await db.execAsync('VACUUM;');

  return { count, vacuumed: true };
}

/**
 * Reports which database backend is active on the current platform.
 */
export function getDatabaseBackendLabel(): string {
  return Platform.OS === 'web'
    ? 'Web Ephemeral Store (Fallback)'
    : 'SQLite (expo-sqlite + secure_delete)';
}
