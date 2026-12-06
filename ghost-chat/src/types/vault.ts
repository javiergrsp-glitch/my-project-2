/**
 * Domain types for Ghost Chat's encrypted ephemeral vault,
 * Midnight Protocol, and Dual-PIN / Decoy Vault isolation.
 */

export type VaultMode = 'REAL' | 'DECOY';

export interface EphemeralMessage {
  id: string;
  content: string;
  createdAt: number;
  expiresAt: number;
}

export interface StoredMessageRow {
  id: string;
  ciphertext: string;
  created_at: number;
  expires_at: number;
}

export interface DecoyNote {
  id: string;
  text: string;
  completed: boolean;
  updatedAt: number;
}

export interface MidnightCountdown {
  hours: number;
  minutes: number;
  seconds: number;
  totalSecondsRemaining: number;
  formatted: string;
  targetTimestamp: number;
}

export type PurgeReason = 'manual' | 'midnight' | 'expired';

export interface PurgeResult {
  messagesShredded: number;
  keyDestroyed: boolean;
  vacuumed: boolean;
  purgedAt: number;
  reason: PurgeReason;
}
