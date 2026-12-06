import { MidnightCountdown, PurgeReason, PurgeResult } from '../types/vault';
import { deleteExpiredMessages, shredAllMessages } from './database.service';
import { destroyVaultKey } from './keychain.service';

/**
 * Computes the live countdown toward the next 23:59:59 local time
 * (Protocolo Medianoche).
 */
export function getMidnightCountdown(now: Date = new Date()): MidnightCountdown {
  const target = new Date(now);
  target.setHours(23, 59, 59, 0);

  // If we have already passed 23:59:59.000 today (e.g. 23:59:59.500),
  // keep remaining at 0 during that final second so the trigger can fire cleanly,
  // or roll to tomorrow once past midnight (00:00:00).
  const diffMs = Math.max(0, target.getTime() - now.getTime());
  const totalSecondsRemaining = Math.ceil(diffMs / 1000);

  const hours = Math.floor(totalSecondsRemaining / 3600);
  const minutes = Math.floor((totalSecondsRemaining % 3600) / 60);
  const seconds = totalSecondsRemaining % 60;

  const pad = (n: number) => String(n).padStart(2, '0');

  return {
    hours,
    minutes,
    seconds,
    totalSecondsRemaining,
    formatted: `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`,
    targetTimestamp: target.getTime(),
  };
}

/**
 * Executes an immediate full purge (shredding):
 * - Overwrites and deletes all encrypted messages from SQLite (+ VACUUM).
 * - Destroys the AES-256 vault key in SecureStore / Keychain.
 */
export async function executePurge(reason: PurgeReason = 'manual'): Promise<PurgeResult> {
  const { count, vacuumed } = await shredAllMessages();
  await destroyVaultKey();

  return {
    messagesShredded: count,
    keyDestroyed: true,
    vacuumed,
    purgedAt: Date.now(),
    reason,
  };
}

/**
 * Removes only messages whose individual TTL has expired.
 */
export async function purgeExpiredMessages(): Promise<number> {
  return deleteExpiredMessages(Date.now());
}

/**
 * Starts a 1-second watcher for Protocolo Medianoche (23:59:59).
 * Automatically runs `executePurge('midnight')` when 23:59:59 is reached.
 * Returns a cleanup function to stop the watcher.
 */
export function scheduleMidnightPurge(
  onPurged?: (result: PurgeResult) => void
): () => void {
  let lastTriggeredDateKey: string | null = null;
  let isPurging = false;

  const intervalId = setInterval(async () => {
    if (isPurging) {
      return;
    }

    const now = new Date();
    const dateKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
    const isMidnightTriggerWindow =
      now.getHours() === 23 && now.getMinutes() === 59 && now.getSeconds() === 59;

    if (isMidnightTriggerWindow && lastTriggeredDateKey !== dateKey) {
      isPurging = true;
      lastTriggeredDateKey = dateKey;
      try {
        const result = await executePurge('midnight');
        onPurged?.(result);
      } finally {
        isPurging = false;
      }
    }
  }, 1000);

  return () => {
    clearInterval(intervalId);
  };
}
