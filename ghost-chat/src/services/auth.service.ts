import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { VaultMode } from '../types/vault';

const REAL_PIN_KEY = 'ghost_chat_pin_real_v1';
const DECOY_PIN_KEY = 'ghost_chat_pin_decoy_v1';

const webPinFallback = new Map<string, string>();

const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

interface StoredPinRecord {
  salt: string;
  hash: string;
}

async function canUseSecureStore(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return false;
  }
  try {
    return await SecureStore.isAvailableAsync();
  } catch {
    return false;
  }
}

async function readStoreItem(key: string): Promise<string | null> {
  if (await canUseSecureStore()) {
    return SecureStore.getItemAsync(key, SECURE_STORE_OPTIONS);
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage.getItem(key);
  }
  return webPinFallback.get(key) ?? null;
}

async function writeStoreItem(key: string, value: string): Promise<void> {
  if (await canUseSecureStore()) {
    await SecureStore.setItemAsync(key, value, SECURE_STORE_OPTIONS);
    return;
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(key, value);
    return;
  }
  webPinFallback.set(key, value);
}

async function deleteStoreItem(key: string): Promise<void> {
  if (await canUseSecureStore()) {
    await SecureStore.deleteItemAsync(key, SECURE_STORE_OPTIONS);
    return;
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(key);
    return;
  }
  webPinFallback.delete(key);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPinWithSalt(pin: string, salt: string): Promise<string> {
  // Multi-round salted SHA-256 key stretching using expo-crypto
  let digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `${salt}:${pin}:ghost-chat-v1`
  );
  for (let i = 0; i < 4; i++) {
    digest = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      `${salt}:${digest}:${i}`
    );
  }
  return digest;
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

/**
 * Checks whether both Real and Decoy PINs have been configured.
 */
export async function isPinConfigured(): Promise<boolean> {
  const [realRaw, decoyRaw] = await Promise.all([
    readStoreItem(REAL_PIN_KEY),
    readStoreItem(DECOY_PIN_KEY),
  ]);
  return Boolean(realRaw && decoyRaw);
}

/**
 * Configures and stores salted SHA-256 hashes for both the Real PIN
 * and the Decoy PIN inside Expo SecureStore.
 */
export async function setupPins(realPin: string, decoyPin: string): Promise<void> {
  if (!isValidPinFormat(realPin) || !isValidPinFormat(decoyPin)) {
    throw new Error('Ambos PINs deben tener entre 4 y 6 dígitos numéricos.');
  }
  if (realPin === decoyPin) {
    throw new Error('El PIN Real y el PIN Señuelo deben ser diferentes.');
  }

  const [realSaltBytes, decoySaltBytes] = await Promise.all([
    Crypto.getRandomBytesAsync(16),
    Crypto.getRandomBytesAsync(16),
  ]);

  const realSalt = bytesToHex(realSaltBytes);
  const decoySalt = bytesToHex(decoySaltBytes);

  const [realHash, decoyHash] = await Promise.all([
    hashPinWithSalt(realPin, realSalt),
    hashPinWithSalt(decoyPin, decoySalt),
  ]);

  const realRecord: StoredPinRecord = { salt: realSalt, hash: realHash };
  const decoyRecord: StoredPinRecord = { salt: decoySalt, hash: decoyHash };

  await Promise.all([
    writeStoreItem(REAL_PIN_KEY, JSON.stringify(realRecord)),
    writeStoreItem(DECOY_PIN_KEY, JSON.stringify(decoyRecord)),
  ]);
}

/**
 * Verifies a numeric PIN against both stored salted hashes.
 * Returns 'REAL', 'DECOY', or null without leaking whether either PIN exists.
 */
export async function verifyPin(pin: string): Promise<VaultMode | null> {
  if (!isValidPinFormat(pin)) {
    return null;
  }

  const [realRaw, decoyRaw] = await Promise.all([
    readStoreItem(REAL_PIN_KEY),
    readStoreItem(DECOY_PIN_KEY),
  ]);

  if (!realRaw || !decoyRaw) {
    return null;
  }

  try {
    const realRecord = JSON.parse(realRaw) as StoredPinRecord;
    const decoyRecord = JSON.parse(decoyRaw) as StoredPinRecord;

    const [realCandidate, decoyCandidate] = await Promise.all([
      hashPinWithSalt(pin, realRecord.salt),
      hashPinWithSalt(pin, decoyRecord.salt),
    ]);

    if (realCandidate === realRecord.hash) {
      return 'REAL';
    }
    if (decoyCandidate === decoyRecord.hash) {
      return 'DECOY';
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Clears configured PINs (useful for resetting during testing).
 */
export async function clearPins(): Promise<void> {
  await Promise.all([deleteStoreItem(REAL_PIN_KEY), deleteStoreItem(DECOY_PIN_KEY)]);
}
