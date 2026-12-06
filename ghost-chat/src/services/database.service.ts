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
let webConversations: StoredConversationRow[] = loadWebJson<StoredConversationRow[]>(WEB_CONV_KEY, []);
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
        CREATE TABLE IF NOT EXISTS ephemeral_conversations (
          id TEXT PRIMARY KEY NOT NULL,
          alias_ciphertext TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ephemeral_messages (
          id TEXT PRIMARY KEY NOT NULL,
          conversation_id TEXT NOT NULL DEFAULT 'default',
          sender TEXT NOT NULL DEFAULT 'me',
          ciphertext TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        );
      `);
      // Migrate older Paso 3 databases safely if columns are missing
      const columns = await db.getAllAsync<{ name: string }>(
        'PRAGMA table_info(ephemeral_messages)'
      );
      const colNames = new Set(columns.map((c) => c.name));
      if (!colNames.has('conversation_id')) {
        await db.execAsync(
          "ALTER TABLE ephemeral_messages ADD COLUMN conversation_id TEXT NOT NULL DEFAULT 'default';"
        );
      }
      if (!colNames.has('sender')) {
        await db.execAsync(
          "ALTER TABLE ephemeral_messages ADD COLUMN sender TEXT NOT NULL DEFAULT 'me';"
        );
      }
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

function generateHexFingerprint(): string {
  const bytes = Crypto.getRandomBytes(4);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return `${hex.slice(0, 4)}·${hex.slice(4, 8)}`;
}

export async function createConversation(
  aliasOrId: string,
  expiresAt: number = getDefaultMidnightExpiration()
): Promise<EphemeralConversation> {
  const trimmed = aliasOrId.trim();
  if (!trimmed) {
    throw new Error('Ingresa un alias o identificador efímero.');
  }

  const id = Crypto.randomUUID();
  const createdAt = Date.now();
  const fingerprint = generateHexFingerprint();
  const aliasCiphertext = await encryptText(trimmed);

  const row: StoredConversationRow = {
    id,
    alias_ciphertext: aliasCiphertext,
    fingerprint,
    created_at: createdAt,
    expires_at: expiresAt,
  };

  if (Platform.OS === 'web') {
    webConversations = [row, ...webConversations];
    saveWebJson(WEB_CONV_KEY, webConversations);
  } else {
    const db = await getRealDb();
    await db.runAsync(
      'INSERT INTO ephemeral_conversations (id, alias_ciphertext, fingerprint, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
      [row.id, row.alias_ciphertext, row.fingerprint, row.created_at, row.expires_at]
    );
  }

  return {
    id,
    alias: trimmed,
    fingerprint,
    createdAt,
    expiresAt,
    messageCount: 0,
  };
}

export async function getConversations(): Promise<EphemeralConversation[]> {
  const now = Date.now();
  let convRows: StoredConversationRow[];
  let msgRows: StoredMessageRow[];

  if (Platform.OS === 'web') {
    convRows = [...webConversations].sort((a, b) => b.created_at - a.created_at);
    msgRows = [...webRealRows].sort((a, b) => b.created_at - a.created_at);
  } else {
    const db = await getRealDb();
    convRows = await db.getAllAsync<StoredConversationRow>(
      'SELECT id, alias_ciphertext, fingerprint, created_at, expires_at FROM ephemeral_conversations ORDER BY created_at DESC'
    );
    msgRows = await db.getAllAsync<StoredMessageRow>(
      'SELECT id, conversation_id, sender, ciphertext, created_at, expires_at FROM ephemeral_messages ORDER BY created_at DESC'
    );
  }

  const statsByConv = new Map<string, { count: number; latestRow?: StoredMessageRow }>();
  for (const m of msgRows) {
    if (m.expires_at <= now) continue;
    const convId = m.conversation_id || 'default';
    const existing = statsByConv.get(convId);
    if (!existing) {
      statsByConv.set(convId, { count: 1, latestRow: m });
    } else {
      existing.count += 1;
    }
  }

  const conversations: EphemeralConversation[] = [];
  for (const row of convRows) {
    if (row.expires_at <= now) {
      continue;
    }
    try {
      const alias = await decryptText(row.alias_ciphertext);
      const stats = statsByConv.get(row.id);
      let lastMessagePreview: string | undefined;
      let lastMessageAt: number | undefined;
      if (stats?.latestRow) {
        lastMessageAt = stats.latestRow.created_at;
        try {
          lastMessagePreview = await decryptText(stats.latestRow.ciphertext);
        } catch {
          lastMessagePreview = undefined;
        }
      }
      conversations.push({
        id: row.id,
        alias,
        fingerprint: row.fingerprint,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        lastMessagePreview,
        lastMessageAt,
        messageCount: stats?.count ?? 0,
      });
    } catch {
      // Ciphertext unreadable (e.g., key rotated/destroyed); skip safely
    }
  }

  return conversations.sort(
    (a, b) => (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt)
  );
}

export async function saveMessage(
  content: string,
  conversationId = 'default',
  sender: MessageSender = 'me',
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
    conversation_id: conversationId,
    sender,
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
      'INSERT INTO ephemeral_messages (id, conversation_id, sender, ciphertext, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      [row.id, row.conversation_id, row.sender, row.ciphertext, row.created_at, row.expires_at]
    );
  }

  return {
    id,
    conversationId,
    sender,
    content: trimmed,
    createdAt,
    expiresAt,
  };
}

export async function getMessages(conversationId?: string): Promise<EphemeralMessage[]> {
  const now = Date.now();
  let rows: StoredMessageRow[];

  if (Platform.OS === 'web') {
    rows = webRealRows.filter((r) =>
      conversationId ? (r.conversation_id || 'default') === conversationId : true
    );
    rows.sort((a, b) =>
      conversationId ? a.created_at - b.created_at : b.created_at - a.created_at
    );
  } else {
    const db = await getRealDb();
    if (conversationId) {
      rows = await db.getAllAsync<StoredMessageRow>(
        'SELECT id, conversation_id, sender, ciphertext, created_at, expires_at FROM ephemeral_messages WHERE conversation_id = ? ORDER BY created_at ASC',
        [conversationId]
      );
    } else {
      rows = await db.getAllAsync<StoredMessageRow>(
        'SELECT id, conversation_id, sender, ciphertext, created_at, expires_at FROM ephemeral_messages ORDER BY created_at DESC'
      );
    }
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
        conversationId: row.conversation_id || 'default',
        sender: row.sender === 'peer' ? 'peer' : 'me',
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

export async function shredConversation(conversationId: string): Promise<void> {
  const randomNoise = Array.from(Crypto.getRandomBytes(32))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  if (Platform.OS === 'web') {
    for (const row of webRealRows) {
      if ((row.conversation_id || 'default') === conversationId) {
        row.ciphertext = randomNoise;
      }
    }
    webRealRows = webRealRows.filter((row) => (row.conversation_id || 'default') !== conversationId);
    for (const conv of webConversations) {
      if (conv.id === conversationId) {
        conv.alias_ciphertext = randomNoise;
      }
    }
    webConversations = webConversations.filter((conv) => conv.id !== conversationId);
    saveWebJson(WEB_REAL_KEY, webRealRows);
    saveWebJson(WEB_CONV_KEY, webConversations);
    return;
  }

  const db = await getRealDb();
  await db.runAsync('UPDATE ephemeral_messages SET ciphertext = ? WHERE conversation_id = ?', [
    randomNoise,
    conversationId,
  ]);
  await db.runAsync('DELETE FROM ephemeral_messages WHERE conversation_id = ?', [conversationId]);
  await db.runAsync('UPDATE ephemeral_conversations SET alias_ciphertext = ? WHERE id = ?', [
    randomNoise,
    conversationId,
  ]);
  await db.runAsync('DELETE FROM ephemeral_conversations WHERE id = ?', [conversationId]);
  await db.execAsync('VACUUM;');
}

export async function deleteExpiredMessages(now = Date.now()): Promise<number> {
  if (Platform.OS === 'web') {
    const before = webRealRows.length;
    webRealRows = webRealRows.filter((row) => row.expires_at > now);
    webConversations = webConversations.filter((conv) => conv.expires_at > now);
    saveWebJson(WEB_REAL_KEY, webRealRows);
    saveWebJson(WEB_CONV_KEY, webConversations);
    return before - webRealRows.length;
  }
  const db = await getRealDb();
  const result = await db.runAsync('DELETE FROM ephemeral_messages WHERE expires_at <= ?', [now]);
  await db.runAsync('DELETE FROM ephemeral_conversations WHERE expires_at <= ?', [now]);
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
    for (const conv of webConversations) {
      conv.alias_ciphertext = randomNoise;
    }
    webRealRows = [];
    webConversations = [];
    saveWebJson(WEB_REAL_KEY, webRealRows);
    saveWebJson(WEB_CONV_KEY, webConversations);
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
  await db.runAsync('UPDATE ephemeral_conversations SET alias_ciphertext = ?', [randomNoise]);
  await db.execAsync('DELETE FROM ephemeral_conversations;');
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
