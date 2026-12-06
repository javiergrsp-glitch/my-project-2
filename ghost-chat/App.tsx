import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  deleteMessage,
  getDatabaseBackendLabel,
  getMessages,
  initDatabase,
  saveMessage,
} from './src/services/database.service';
import { getKeychainBackendLabel, hasVaultKey } from './src/services/keychain.service';
import {
  executePurge,
  getMidnightCountdown,
  scheduleMidnightPurge,
} from './src/services/purge.service';
import { EphemeralMessage, MidnightCountdown, PurgeResult } from './src/types/vault';

export default function App() {
  const [messages, setMessages] = useState<EphemeralMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [countdown, setCountdown] = useState<MidnightCountdown>(() => getMidnightCountdown());
  const [keyActive, setKeyActive] = useState(false);
  const [keyBackend, setKeyBackend] = useState('...');
  const [dbBackend] = useState(() => getDatabaseBackendLabel());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [lastPurge, setLastPurge] = useState<PurgeResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshVaultState = useCallback(async () => {
    const [storedMessages, activeKey, backendLabel] = await Promise.all([
      getMessages(),
      hasVaultKey(),
      getKeychainBackendLabel(),
    ]);
    setMessages(storedMessages);
    setKeyActive(activeKey);
    setKeyBackend(backendLabel);
  }, []);

  useEffect(() => {
    let mounted = true;

    (async () => {
      try {
        await initDatabase();
        if (mounted) {
          await refreshVaultState();
        }
      } catch (err) {
        if (mounted) {
          setErrorMsg(err instanceof Error ? err.message : 'Error inicializando bóveda');
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    })();

    const countdownTimer = setInterval(() => {
      setCountdown(getMidnightCountdown());
    }, 1000);

    const stopMidnightWatcher = scheduleMidnightPurge(async (result) => {
      setLastPurge(result);
      await refreshVaultState();
    });

    return () => {
      mounted = false;
      clearInterval(countdownTimer);
      stopMidnightWatcher();
    };
  }, [refreshVaultState]);

  const handleSaveMessage = async () => {
    const trimmed = draft.trim();
    if (!trimmed || busy) {
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setLastPurge(null);
    try {
      await saveMessage(trimmed);
      setDraft('');
      await refreshVaultState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cifrar y guardar el mensaje');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOne = async (id: string) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await deleteMessage(id);
      await refreshVaultState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo borrar el mensaje');
    } finally {
      setBusy(false);
    }
  };

  const handleDestroyAll = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const result = await executePurge('manual');
      setLastPurge(result);
      await refreshVaultState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error ejecutando la purga');
    } finally {
      setBusy(false);
    }
  };

  const formatTime = (ts: number) => {
    const date = new Date(ts);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>GHOST CHAT</Text>
            <Text style={styles.subtitle}>Bóveda Cifrada AES-256-GCM · Paso 2</Text>
          </View>
          <View style={[styles.badge, keyActive ? styles.badgeActive : styles.badgeInactive]}>
            <Text style={[styles.badgeText, keyActive ? styles.badgeTextActive : styles.badgeTextInactive]}>
              {keyActive ? 'LLAVE ACTIVA' : 'SIN LLAVE'}
            </Text>
          </View>
        </View>

        {/* Backend info */}
        <View style={styles.metaRow}>
          <Text style={styles.metaText} numberOfLines={1}>
            Keychain: {keyBackend}
          </Text>
          <Text style={styles.metaText} numberOfLines={1}>
            DB: {dbBackend}
          </Text>
        </View>

        {/* Midnight Protocol Countdown */}
        <View style={styles.countdownCard}>
          <View style={styles.countdownHeader}>
            <Text style={styles.countdownLabel}>PROTOCOLO MEDIANOCHE</Text>
            <Text style={styles.countdownTarget}>23:59:59</Text>
          </View>
          <Text style={styles.countdownValue}>{countdown.formatted}</Text>
          <Text style={styles.countdownHint}>
            Autodestrucción automática y rotación criptográfica al llegar a 00:00:00
          </Text>
        </View>

        {/* Compose Input */}
        <View style={styles.inputCard}>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder="Escribe un mensaje efímero para cifrar..."
            placeholderTextColor="#64748B"
            multiline
            maxLength={500}
            editable={!busy}
          />
          <TouchableOpacity
            style={[styles.saveButton, (!draft.trim() || busy) && styles.buttonDisabled]}
            onPress={handleSaveMessage}
            disabled={!draft.trim() || busy}
            activeOpacity={0.8}
          >
            <Text style={styles.saveButtonText}>
              {busy ? 'Procesando...' : 'Cifrar y Guardar'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Status / Error / Purge feedback */}
        {errorMsg ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {lastPurge ? (
          <View style={styles.purgeBanner}>
            <Text style={styles.purgeBannerTitle}>
              Purga {lastPurge.reason === 'midnight' ? 'de Medianoche' : 'Manual'} ejecutada
            </Text>
            <Text style={styles.purgeBannerBody}>
              {lastPurge.messagesShredded} mensaje(s) triturado(s) · Llave destruida:{' '}
              {lastPurge.keyDestroyed ? 'Sí' : 'No'} · VACUUM: {lastPurge.vacuumed ? 'Sí' : 'No'}
            </Text>
          </View>
        ) : null}

        {/* Messages List */}
        <View style={styles.listSection}>
          <View style={styles.listHeader}>
            <Text style={styles.listTitle}>Mensajes en Bóveda</Text>
            <Text style={styles.listCount}>{messages.length}</Text>
          </View>

          {loading ? (
            <View style={styles.emptyBox}>
              <ActivityIndicator color="#38BDF8" />
              <Text style={styles.emptyText}>Abriendo bóveda...</Text>
            </View>
          ) : (
            <FlatList
              data={messages}
              keyExtractor={(item) => item.id}
              contentContainerStyle={messages.length === 0 ? styles.emptyListContainer : undefined}
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyTitle}>Bóveda vacía</Text>
                  <Text style={styles.emptyText}>
                    No hay mensajes almacenados. Cifra uno arriba para probar la persistencia.
                  </Text>
                </View>
              }
              renderItem={({ item }) => (
                <View style={styles.messageCard}>
                  <View style={styles.messageTop}>
                    <Text style={styles.messageMeta}>
                      ID: {item.id.slice(0, 8)} · {formatTime(item.createdAt)}
                    </Text>
                    <TouchableOpacity onPress={() => handleDeleteOne(item.id)} disabled={busy}>
                      <Text style={styles.deleteOneText}>Borrar</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.messageContent}>{item.content}</Text>
                </View>
              )}
            />
          )}
        </View>

        {/* Destroy All Button */}
        <TouchableOpacity
          style={[styles.destroyButton, busy && styles.buttonDisabled]}
          onPress={handleDestroyAll}
          disabled={busy}
          activeOpacity={0.85}
        >
          <Text style={styles.destroyButtonText}>Destruir todo ahora</Text>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#090D16',
    paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight ?? 0 : 0,
  },
  container: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#F8FAFC',
    letterSpacing: 1.5,
  },
  subtitle: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 2,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    borderColor: '#10B981',
  },
  badgeInactive: {
    backgroundColor: 'rgba(148, 163, 184, 0.12)',
    borderColor: '#475569',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  badgeTextActive: {
    color: '#34D399',
  },
  badgeTextInactive: {
    color: '#94A3B8',
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#111827',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  metaText: {
    fontSize: 11,
    color: '#94A3B8',
    flex: 1,
  },
  countdownCard: {
    backgroundColor: '#111827',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  countdownHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  countdownLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#38BDF8',
    letterSpacing: 1,
  },
  countdownTarget: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
  },
  countdownValue: {
    fontSize: 34,
    fontWeight: '800',
    color: '#F8FAFC',
    fontVariant: ['tabular-nums'],
    marginTop: 4,
    letterSpacing: 2,
  },
  countdownHint: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 4,
  },
  inputCard: {
    backgroundColor: '#111827',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#1E293B',
    gap: 10,
  },
  input: {
    color: '#F8FAFC',
    fontSize: 14,
    minHeight: 54,
    maxHeight: 110,
    textAlignVertical: 'top',
  },
  saveButton: {
    backgroundColor: '#0284C7',
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
  },
  saveButtonText: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 14,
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
  purgeBannerTitle: {
    color: '#FCD34D',
    fontWeight: '700',
    fontSize: 12,
  },
  purgeBannerBody: {
    color: '#FDE68A',
    fontSize: 11,
    marginTop: 2,
  },
  listSection: {
    flex: 1,
    backgroundColor: '#111827',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  listHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  listTitle: {
    color: '#E2E8F0',
    fontSize: 14,
    fontWeight: '700',
  },
  listCount: {
    color: '#38BDF8',
    fontSize: 13,
    fontWeight: '700',
  },
  emptyListContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 24,
    gap: 6,
  },
  emptyTitle: {
    color: '#94A3B8',
    fontSize: 14,
    fontWeight: '600',
  },
  emptyText: {
    color: '#64748B',
    fontSize: 12,
    textAlign: 'center',
    paddingHorizontal: 16,
  },
  messageCard: {
    backgroundColor: '#0F172A',
    borderRadius: 8,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  messageTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  messageMeta: {
    color: '#64748B',
    fontSize: 11,
  },
  deleteOneText: {
    color: '#F87171',
    fontSize: 11,
    fontWeight: '600',
  },
  messageContent: {
    color: '#F1F5F9',
    fontSize: 14,
    lineHeight: 20,
  },
  destroyButton: {
    backgroundColor: '#DC2626',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  destroyButtonText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 15,
    letterSpacing: 0.5,
  },
});
