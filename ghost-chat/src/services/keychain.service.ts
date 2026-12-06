import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const VAULT_KEY_ALIAS = 'ghost_chat_vault_aes256_key_v1';

let cachedKey: Crypto.AESEncryptionKey | null = null;
const webMemoryFallback = new Map<string, string>();

const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function utf8ToBytes(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const binary = unescape(encodeURIComponent(text));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(bytes);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return decodeURIComponent(escape(binary));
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

async function readRawKey(): Promise<string | null> {
  if (await canUseSecureStore()) {
    return SecureStore.getItemAsync(VAULT_KEY_ALIAS, SECURE_STORE_OPTIONS);
  }
  if (typeof window !== 'undefined' && window.sessionStorage) {
    return window.sessionStorage.getItem(VAULT_KEY_ALIAS);
  }
  return webMemoryFallback.get(VAULT_KEY_ALIAS) ?? null;
}

async function writeRawKey(encodedKey: string): Promise<void> {
  if (await canUseSecureStore()) {
    await SecureStore.setItemAsync(VAULT_KEY_ALIAS, encodedKey, SECURE_STORE_OPTIONS);
    return;
  }
  if (typeof window !== 'undefined' && window.sessionStorage) {
    window.sessionStorage.setItem(VAULT_KEY_ALIAS, encodedKey);
    return;
  }
  webMemoryFallback.set(VAULT_KEY_ALIAS, encodedKey);
}

async function deleteRawKey(): Promise<void> {
  if (await canUseSecureStore()) {
    await SecureStore.deleteItemAsync(VAULT_KEY_ALIAS, SECURE_STORE_OPTIONS);
    return;
  }
  if (typeof window !== 'undefined' && window.sessionStorage) {
    window.sessionStorage.removeItem(VAULT_KEY_ALIAS);
    return;
  }
  webMemoryFallback.delete(VAULT_KEY_ALIAS);
}

/**
 * Returns the active AES-256 vault encryption key from the device keychain
 * (Expo SecureStore), generating and persisting a new one if none exists.
 */
export async function getOrCreateVaultKey(): Promise<Crypto.AESEncryptionKey> {
  if (cachedKey) {
    return cachedKey;
  }

  const existingEncoded = await readRawKey();
  if (existingEncoded) {
    cachedKey = await Crypto.AESEncryptionKey.import(existingEncoded, 'base64');
    return cachedKey;
  }

  const newKey = await Crypto.AESEncryptionKey.generate(Crypto.AESKeySize.AES256);
  const encoded = await newKey.encoded('base64');
  await writeRawKey(encoded);
  cachedKey = newKey;
  return newKey;
}

/**
 * Checks whether a vault key is currently persisted in secure storage.
 */
export async function hasVaultKey(): Promise<boolean> {
  if (cachedKey) {
    return true;
  }
  const existing = await readRawKey();
  return existing !== null;
}

/**
 * Permanently destroys the vault key from memory and device secure storage.
 * Any ciphertext encrypted with this key becomes cryptographically unrecoverable.
 */
export async function destroyVaultKey(): Promise<void> {
  cachedKey = null;
  await deleteRawKey();
}

/**
 * Destroys the current key and immediately provisions a fresh AES-256 key.
 */
export async function rotateVaultKey(): Promise<Crypto.AESEncryptionKey> {
  await destroyVaultKey();
  return getOrCreateVaultKey();
}

/**
 * Encrypts UTF-8 plaintext using AES-256-GCM and returns a base64-encoded
 * combined payload (IV + ciphertext + authentication tag).
 */
export async function encryptText(plaintext: string): Promise<string> {
  const key = await getOrCreateVaultKey();
  const payload = utf8ToBytes(plaintext);
  const sealed = await Crypto.aesEncryptAsync(payload, key);
  return sealed.combined('base64');
}

/**
 * Decrypts a base64-encoded AES-256-GCM combined payload back to UTF-8 text.
 */
export async function decryptText(combinedBase64: string): Promise<string> {
  const key = await getOrCreateVaultKey();
  const sealed = Crypto.AESSealedData.fromCombined(combinedBase64);
  const decryptedBytes = await Crypto.aesDecryptAsync(sealed, key, { output: 'bytes' });
  return bytesToUtf8(decryptedBytes);
}

/**
 * Reports which secure key backend is active on the current platform.
 */
export async function getKeychainBackendLabel(): Promise<string> {
  if (await canUseSecureStore()) {
    return Platform.OS === 'ios' ? 'iOS Keychain (SecureStore)' : 'Android Keystore (SecureStore)';
  }
  return 'Web Ephemeral SessionStorage';
}
