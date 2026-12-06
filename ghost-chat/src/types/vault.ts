/**
 * Domain types for Ghost Chat's encrypted ephemeral vault,
 * Midnight Protocol, and Dual-PIN / Decoy Vault isolation.
 */

export type VaultMode = 'REAL' | 'DECOY';

export type MessageSender = 'me' | 'peer';

export interface EphemeralConversation {
  id: string;
  alias: string;
  fingerprint: string;
  createdAt: number;
  expiresAt: number;
  lastMessagePreview?: string;
  lastMessageAt?: number;
  messageCount: number;
}

export interface StoredConversationRow {
  id: string;
  alias_ciphertext: string;
  fingerprint: string;
  created_at: number;
  expires_at: number;
}

export interface EphemeralMessage {
  id: string;
  conversationId: string;
  sender: MessageSender;
  content: string;
  createdAt: number;
  expiresAt: number;
}

export interface StoredMessageRow {
  id: string;
  conversation_id: string;
  sender: MessageSender;
  ciphertext: string;
  created_at: number;
  expires_at: number;
}

export type VaultRoute =
  | { name: 'ChatList' }
  | { name: 'Conversation'; conversationId: string }
  | { name: 'Settings' };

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
