import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';
import {
  DecoyNote,
  EphemeralConversation,
  EphemeralMessage,
  MessageSender,
  StoredConversationRow,
  StoredMessageRow,
  VaultMode,
} from '../types/vault';
import { decryptText, encryptText } from './keychain.service';

const REAL_DB_NAME = 'ghost_vault.db';
const DECOY_DB_NAME = 'ghost_decoy.db';
const WEB_REAL_KEY = 'ghost_chat_vault_rows_v1';
const WEB_CONV_KEY = 'ghost_chat_conversations_v1';
const WEB_DECOY_KEY = 'ghost_chat_decoy_rows_v1';

const DEFAULT_DECOY_NOTES: Array<{ text: string; completed: boolean }> = [
  { text: 'Comprar café en grano, leche de avena y pan integral', completed: false },
  { text: 'Confirmar cita del dentista para el jueves 10:30 AM', completed: true },
  { text: 'Pagar factura de internet y luz antes del viernes', completed: false },
  { text: 'Enviar resumen semanal de gastos a contabilidad', completed: false },
];

let realDbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let decoyDbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

let webRealRows: StoredMessageRow[] = loadWebJson<StoredMessageRow[]>(WEB_REAL_KEY, []);
let webDecoyNotes: DecoyNote[] = loadWebJson<DecoyNote[]>(WEB_DECOY_KEY, []);

function loadWebJson<T>(key: string, fallback: T): T {
  if (Platform.OS !== 'web') {
    return fallback;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        return JSON.parse(raw) as T;
      }
    }
  } catch {
    // Ignore storage errors in restricted web contexts
  }
  return fallback;
}

function saveWebJson<T>(key: string, value: T): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, JSON.stringify(value));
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

async function getRealDb(): Promise<SQLite.SQLiteDatabase> {
  if (!realDbPromise) {
    realDbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(REAL_DB_NAME);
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
  return realDbPromise;
}

async function getDecoyDb(): Promise<SQLite.SQLiteDatabase> {
  if (!decoyDbPromise) {
    decoyDbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DECOY_DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS decoy_notes (
          id TEXT PRIMARY KEY NOT NULL,
          text TEXT NOT NULL,
          completed INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );
      `);
      const countRow = await db.getFirstAsync<{ count: number }>(
        'SELECT COUNT(*) as count FROM decoy_notes'
      );
      if ((countRow?.count ?? 0) === 0) {
        const now = Date.now();
        for (let i = 0; i < DEFAULT_DECOY_NOTES.length; i++) {
          const item = DEFAULT_DECOY_NOTES[i];
          await db.runAsync(
            'INSERT INTO decoy_notes (id, text, completed, updated_at) VALUES (?, ?, ?, ?)',
            [Crypto.randomUUID(), item.text, item.completed ? 1 : 0, now - i * 60000]
          );
        }
      }
      return db;
    })();
  }
  return decoyDbPromise;
}

function seedWebDecoyIfNeeded(): DecoyNote[] {
  if (webDecoyNotes.length === 0) {
    const now = Date.now();
    webDecoyNotes = DEFAULT_DECOY_NOTES.map((item, i) => ({
      id: Crypto.randomUUID(),
      text: item.text,
      completed: item.completed,
      updatedAt: now - i * 60000,
    }));
    saveWebJson(WEB_DECOY_KEY, webDecoyNotes);
  }
  return webDecoyNotes;
}

/**
 * Initializes the database for the active mode ('REAL' or 'DECOY').
 * DECOY mode never opens the real vault or touches the real master key.
 */
export async function initDatabase(mode: VaultMode = 'REAL'): Promise<void> {
  if (Platform.OS === 'web') {
    if (mode === 'DECOY') {
      seedWebDecoyIfNeeded();
    }
    return;
  }
  if (mode === 'DECOY') {
    await getDecoyDb();
  } else {
    await getRealDb();
  }
}

// ============================================================================
// REAL VAULT OPERATIONS (AES-256-GCM Encrypted)
// ============================================================================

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
    webRealRows = [row, ...webRealRows];
    saveWebJson(WEB_REAL_KEY, webRealRows);
  } else {
    const db = await getRealDb();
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

export async function getMessages(): Promise<EphemeralMessage[]> {
  const now = Date.now();
  let rows: StoredMessageRow[];

  if (Platform.OS === 'web') {
    rows = [...webRealRows].sort((a, b) => b.created_at - a.created_at);
  } else {
    const db = await getRealDb();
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
      // Ciphertext unreadable (e.g., key rotated/destroyed); skip safely
    }
  }

  return decrypted;
}

export async function deleteMessage(id: string): Promise<void> {
  if (Platform.OS === 'web') {
    webRealRows = webRealRows.filter((row) => row.id !== id);
    saveWebJson(WEB_REAL_KEY, webRealRows);
    return;
  }
  const db = await getRealDb();
  await db.runAsync('DELETE FROM ephemeral_messages WHERE id = ?', [id]);
}

export async function deleteExpiredMessages(now = Date.now()): Promise<number> {
  if (Platform.OS === 'web') {
    const before = webRealRows.length;
    webRealRows = webRealRows.filter((row) => row.expires_at > now);
    saveWebJson(WEB_REAL_KEY, webRealRows);
    return before - webRealRows.length;
  }
  const db = await getRealDb();
  const result = await db.runAsync('DELETE FROM ephemeral_messages WHERE expires_at <= ?', [now]);
  return result.changes;
}

export async function shredAllMessages(): Promise<{ count: number; vacuumed: boolean }> {
  const randomNoise = Array.from(Crypto.getRandomBytes(32))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  if (Platform.OS === 'web') {
    const count = webRealRows.length;
    for (const row of webRealRows) {
      row.ciphertext = randomNoise;
    }
    webRealRows = [];
    saveWebJson(WEB_REAL_KEY, webRealRows);
    return { count, vacuumed: true };
  }

  const db = await getRealDb();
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

// ============================================================================
// DECOY VAULT OPERATIONS (Isolated innocuous notes; never touches real key)
// ============================================================================

export async function getDecoyNotes(): Promise<DecoyNote[]> {
  if (Platform.OS === 'web') {
    return [...seedWebDecoyIfNeeded()].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  const db = await getDecoyDb();
  const rows = await db.getAllAsync<{
    id: string;
    text: string;
    completed: number;
    updated_at: number;
  }>('SELECT id, text, completed, updated_at FROM decoy_notes ORDER BY updated_at DESC');

  return rows.map((r) => ({
    id: r.id,
    text: r.text,
    completed: r.completed === 1,
    updatedAt: r.updated_at,
  }));
}

export async function addDecoyNote(text: string): Promise<DecoyNote> {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('La nota no puede estar vacía.');
  }
  const note: DecoyNote = {
    id: Crypto.randomUUID(),
    text: trimmed,
    completed: false,
    updatedAt: Date.now(),
  };

  if (Platform.OS === 'web') {
    webDecoyNotes = [note, ...seedWebDecoyIfNeeded()];
    saveWebJson(WEB_DECOY_KEY, webDecoyNotes);
    return note;
  }

  const db = await getDecoyDb();
  await db.runAsync(
    'INSERT INTO decoy_notes (id, text, completed, updated_at) VALUES (?, ?, ?, ?)',
    [note.id, note.text, 0, note.updatedAt]
  );
  return note;
}

export async function toggleDecoyNote(id: string): Promise<void> {
  if (Platform.OS === 'web') {
    webDecoyNotes = webDecoyNotes.map((n) =>
      n.id === id ? { ...n, completed: !n.completed, updatedAt: Date.now() } : n
    );
    saveWebJson(WEB_DECOY_KEY, webDecoyNotes);
    return;
  }
  const db = await getDecoyDb();
  await db.runAsync(
    'UPDATE decoy_notes SET completed = CASE WHEN completed = 1 THEN 0 ELSE 1 END, updated_at = ? WHERE id = ?',
    [Date.now(), id]
  );
}

export async function deleteDecoyNote(id: string): Promise<void> {
  if (Platform.OS === 'web') {
    webDecoyNotes = webDecoyNotes.filter((n) => n.id !== id);
    saveWebJson(WEB_DECOY_KEY, webDecoyNotes);
    return;
  }
  const db = await getDecoyDb();
  await db.runAsync('DELETE FROM decoy_notes WHERE id = ?', [id]);
}

export function getDatabaseBackendLabel(): string {
  return Platform.OS === 'web'
    ? 'Web LocalStorage (Aislado)'
    : 'SQLite (expo-sqlite + secure_delete)';
}
