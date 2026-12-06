import React, { useState } from 'react';
import {
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { EphemeralConversation, MidnightCountdown, PurgeResult } from '../types/vault';

interface ChatListScreenProps {
  conversations: EphemeralConversation[];
  countdown: MidnightCountdown;
  keyActive: boolean;
  lastPurge: PurgeResult | null;
  busy: boolean;
  errorMsg: string | null;
  onCreateConversation: (aliasOrId: string) => Promise<void>;
  onOpenConversation: (conversationId: string) => void;
  onOpenSettings: () => void;
  onLockNow: () => void;
}

const EPHEMERAL_PREFIXES = ['Sombra', 'Espectro', 'Nodo', 'Eco', 'Velo', 'Cifra'];

function buildRandomAlias(): string {
  const prefix = EPHEMERAL_PREFIXES[Math.floor(Math.random() * EPHEMERAL_PREFIXES.length)];
  const suffix = Math.floor(10 + Math.random() * 90).toString(16).toUpperCase();
  return `${prefix}-${suffix}`;
}

function formatShortTime(ts?: number): string {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatListScreen({
  conversations,
  countdown,
  keyActive,
  lastPurge,
  busy,
  errorMsg,
  onCreateConversation,
  onOpenConversation,
  onOpenSettings,
  onLockNow,
}: ChatListScreenProps) {
  const [showComposer, setShowComposer] = useState(false);
  const [aliasInput, setAliasInput] = useState('');

  const handleCreate = async () => {
    const trimmed = aliasInput.trim();
    if (!trimmed || busy) return;
    await onCreateConversation(trimmed);
    setAliasInput('');
    setShowComposer(false);
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>GHOST CHAT</Text>
          <View style={styles.statusRow}>
            <View style={[styles.dot, keyActive ? styles.dotActive : styles.dotInactive]} />
            <Text style={styles.subtitle}>
              {keyActive ? 'AES-256-GCM Activo' : 'Sin llave activa'} · {countdown.formatted}
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.iconButton}
            onPress={onOpenSettings}
            activeOpacity={0.75}
          >
            <Text style={styles.iconButtonText}>Ajustes</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.lockButton}
            onPress={onLockNow}
            activeOpacity={0.75}
          >
            <Text style={styles.lockButtonText}>Bloquear</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Midnight Protocol Bar */}
      <View style={styles.midnightBar}>
        <Text style={styles.midnightLabel}>AUTODESTRUCCIÓN 23:59:59</Text>
        <Text style={styles.midnightTimer}>{countdown.formatted}</Text>
      </View>

      {/* New Ephemeral Conversation Trigger / Composer */}
      {!showComposer ? (
        <TouchableOpacity
          style={styles.newChatButton}
          onPress={() => setShowComposer(true)}
          activeOpacity={0.8}
        >
          <Text style={styles.newChatButtonText}>+ Nueva Conversación Efímera</Text>
        </TouchableOpacity>
      ) : (
        <View style={styles.composerCard}>
          <View style={styles.composerHeader}>
            <Text style={styles.composerTitle}>Identidad Efímera (Sin Metadatos)</Text>
            <TouchableOpacity onPress={() => setShowComposer(false)}>
              <Text style={styles.cancelText}>Cancelar</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.composerHint}>
            Ingresa un alias temporal o código hexadecimal. No se usan números ni correos.
          </Text>
          <View style={styles.composerRow}>
            <TextInput
              style={styles.composerInput}
              value={aliasInput}
              onChangeText={setAliasInput}
              placeholder="Ej. Sombra-7F o 9A4C·E102"
              placeholderTextColor="#52525B"
              maxLength={32}
              autoFocus
              editable={!busy}
              onSubmitEditing={handleCreate}
            />
            <TouchableOpacity
              style={styles.randomButton}
              onPress={() => setAliasInput(buildRandomAlias())}
              disabled={busy}
            >
              <Text style={styles.randomButtonText}>Auto</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            style={[styles.createButton, (!aliasInput.trim() || busy) && styles.buttonDisabled]}
            onPress={handleCreate}
            disabled={!aliasInput.trim() || busy}
          >
            <Text style={styles.createButtonText}>
              {busy ? 'Creando...' : 'Abrir Canal Efímero'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {errorMsg ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      ) : null}

      {lastPurge ? (
        <View style={styles.purgeBanner}>
          <Text style={styles.purgeTitle}>
            Purga {lastPurge.reason === 'midnight' ? 'de Medianoche' : 'Manual'} completada
          </Text>
          <Text style={styles.purgeBody}>
            {lastPurge.messagesShredded} mensaje(s) triturado(s) · Llave destruida · VACUUM OK
          </Text>
        </View>
      ) : null}

      {/* Active Conversations List */}
      <View style={styles.listHeader}>
        <Text style={styles.listTitle}>Conversaciones del Día</Text>
        <Text style={styles.listCount}>{conversations.length}</Text>
      </View>

      <FlatList
        data={conversations}
        keyExtractor={(item) => item.id}
        contentContainerStyle={conversations.length === 0 ? styles.emptyContainer : styles.listContent}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>Sin conversaciones activas</Text>
            <Text style={styles.emptyText}>
              Crea un canal efímero con un alias temporal. Todo se cifrará con AES-256-GCM y se
              autodestruirá a las 23:59:59.
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.chatRow}
            onPress={() => onOpenConversation(item.id)}
            activeOpacity={0.75}
          >
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>
                {item.alias.slice(0, 2).toUpperCase()}
              </Text>
            </View>

            <View style={styles.chatBody}>
              <View style={styles.chatTopRow}>
                <Text style={styles.chatAlias} numberOfLines={1}>
                  {item.alias}
                </Text>
                <Text style={styles.chatTime}>
                  {formatShortTime(item.lastMessageAt ?? item.createdAt)}
                </Text>
              </View>
              <View style={styles.chatBottomRow}>
                <Text style={styles.chatFingerprint} numberOfLines={1}>
                  #{item.fingerprint}
                  {item.lastMessagePreview ? ` · ${item.lastMessagePreview}` : ' · Canal listo'}
                </Text>
                {item.messageCount > 0 ? (
                  <View style={styles.countBadge}>
                    <Text style={styles.countBadgeText}>{item.messageCount}</Text>
                  </View>
                ) : null}
              </View>
            </View>
          </TouchableOpacity>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: '#F4F4F5',
    letterSpacing: 1.6,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  dotActive: {
    backgroundColor: '#10B981',
  },
  dotInactive: {
    backgroundColor: '#71717A',
  },
  subtitle: {
    fontSize: 11,
    color: '#A1A1AA',
    fontVariant: ['tabular-nums'],
  },
  headerActions: {
    flexDirection: 'row',
    gap: 8,
  },
  iconButton: {
    backgroundColor: '#0D0D10',
    borderWidth: 1,
    borderColor: '#27272A',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
  },
  iconButtonText: {
    color: '#E4E4E7',
    fontSize: 12,
    fontWeight: '600',
  },
  lockButton: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
  },
  lockButtonText: {
    color: '#F4F4F5',
    fontSize: 12,
    fontWeight: '700',
  },
  midnightBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#18181B',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  midnightLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#38BDF8',
    letterSpacing: 1,
  },
  midnightTimer: {
    fontSize: 14,
    fontWeight: '800',
    color: '#F4F4F5',
    fontVariant: ['tabular-nums'],
    letterSpacing: 1,
  },
  newChatButton: {
    backgroundColor: '#0C4A6E',
    borderWidth: 1,
    borderColor: '#0284C7',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  newChatButtonText: {
    color: '#F0F9FF',
    fontSize: 14,
    fontWeight: '700',
  },
  composerCard: {
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  composerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  composerTitle: {
    color: '#F4F4F5',
    fontSize: 13,
    fontWeight: '700',
  },
  cancelText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '600',
  },
  composerHint: {
    color: '#71717A',
    fontSize: 11,
    lineHeight: 16,
  },
  composerRow: {
    flexDirection: 'row',
    gap: 8,
  },
  composerInput: {
    flex: 1,
    backgroundColor: '#000000',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#F4F4F5',
    fontSize: 14,
  },
  randomButton: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  randomButtonText: {
    color: '#38BDF8',
    fontSize: 12,
    fontWeight: '700',
  },
  createButton: {
    backgroundColor: '#0284C7',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  createButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  buttonDisabled: {
    opacity: 0.45,
  },
  errorBanner: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderColor: '#EF4444',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 12,
  },
  purgeBanner: {
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  purgeTitle: {
    color: '#FCD34D',
    fontSize: 12,
    fontWeight: '700',
  },
  purgeBody: {
    color: '#FDE68A',
    fontSize: 11,
    marginTop: 2,
  },
  listHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
  },
  listTitle: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  listCount: {
    color: '#38BDF8',
    fontSize: 12,
    fontWeight: '700',
  },
  listContent: {
    gap: 8,
    paddingBottom: 16,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 32,
    paddingHorizontal: 20,
    gap: 8,
  },
  emptyTitle: {
    color: '#D4D4D8',
    fontSize: 15,
    fontWeight: '600',
  },
  emptyText: {
    color: '#71717A',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  chatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#18181B',
    borderRadius: 12,
    padding: 12,
    gap: 12,
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#0C4A6E',
    borderWidth: 1,
    borderColor: '#0369A1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: '#E0F2FE',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  chatBody: {
    flex: 1,
    gap: 4,
  },
  chatTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  chatAlias: {
    color: '#F4F4F5',
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  chatTime: {
    color: '#71717A',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  chatBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  chatFingerprint: {
    color: '#71717A',
    fontSize: 12,
    flex: 1,
  },
  countBadge: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  countBadgeText: {
    color: '#38BDF8',
    fontSize: 11,
    fontWeight: '700',
  },
});
