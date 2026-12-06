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
import { ChatListScreen } from './src/screens/ChatListScreen';
import { ConversationScreen } from './src/screens/ConversationScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { useAutoLock } from './src/hooks/useAutoLock';
import { isPinConfigured, isValidPinFormat, setupPins, verifyPin } from './src/services/auth.service';
import {
  addDecoyNote,
  createConversation,
  deleteDecoyNote,
  deleteMessage,
  getConversations,
  getDatabaseBackendLabel,
  getDecoyNotes,
  getMessages,
  initDatabase,
  saveMessage,
  shredConversation,
  toggleDecoyNote,
} from './src/services/database.service';
import { getKeychainBackendLabel, hasVaultKey } from './src/services/keychain.service';
import {
  executePurge,
  getMidnightCountdown,
  scheduleMidnightPurge,
} from './src/services/purge.service';
import {
  DecoyNote,
  EphemeralConversation,
  EphemeralMessage,
  MessageSender,
  MidnightCountdown,
  PurgeResult,
  VaultMode,
  VaultRoute,
} from './src/types/vault';

const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['⌫', '0', 'OK'],
];

export default function App() {
  const [booting, setBooting] = useState(true);
  const [pinsReady, setPinsReady] = useState(false);
  const [unlockedMode, setUnlockedMode] = useState<VaultMode | null>(null);

  // Setup state
  const [realPinInput, setRealPinInput] = useState('');
  const [decoyPinInput, setDecoyPinInput] = useState('');
  const [setupError, setSetupError] = useState<string | null>(null);

  // Lock screen state
  const [pinEntry, setPinEntry] = useState('');
  const [lockError, setLockError] = useState<string | null>(null);

  // Real Vault state
  const [route, setRoute] = useState<VaultRoute>({ name: 'ChatList' });
  const [conversations, setConversations] = useState<EphemeralConversation[]>([]);
  const [messages, setMessages] = useState<EphemeralMessage[]>([]);
  const [countdown, setCountdown] = useState<MidnightCountdown>(() => getMidnightCountdown());
  const [keyActive, setKeyActive] = useState(false);
  const [keyBackend, setKeyBackend] = useState('...');
  const [dbBackend] = useState(() => getDatabaseBackendLabel());
  const [lastPurge, setLastPurge] = useState<PurgeResult | null>(null);

  // Decoy Notes state
  const [decoyNotes, setDecoyNotes] = useState<DecoyNote[]>([]);
  const [decoyDraft, setDecoyDraft] = useState('');

  // Shared async busy/error state
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  /**
   * Immediately purges unlocked authentication and sensitive data from RAM.
   */
  const lockImmediately = useCallback(() => {
    setUnlockedMode(null);
    setRoute({ name: 'ChatList' });
    setPinEntry('');
    setLockError(null);
    setConversations([]);
    setMessages([]);
    setDecoyNotes([]);
    setDecoyDraft('');
    setLastPurge(null);
    setErrorMsg(null);
  }, []);

  useAutoLock(unlockedMode !== null, lockImmediately);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const configured = await isPinConfigured();
        if (mounted) {
          setPinsReady(configured);
        }
      } catch (err) {
        if (mounted) {
          setSetupError(err instanceof Error ? err.message : 'Error verificando configuración');
        }
      } finally {
        if (mounted) {
          setBooting(false);
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const refreshRealVault = useCallback(async (activeConversationId?: string) => {
    const [storedConversations, activeKey, backendLabel] = await Promise.all([
      getConversations(),
      hasVaultKey(),
      getKeychainBackendLabel(),
    ]);
    setConversations(storedConversations);
    setKeyActive(activeKey);
    setKeyBackend(backendLabel);

    if (activeConversationId) {
      const convMessages = await getMessages(activeConversationId);
      setMessages(convMessages);
    } else {
      setMessages([]);
    }
  }, []);

  const refreshDecoyVault = useCallback(async () => {
    const notes = await getDecoyNotes();
    setDecoyNotes(notes);
  }, []);

  // Initialize active mode only after unlocking
  useEffect(() => {
    if (unlockedMode === 'REAL') {
      let active = true;
      (async () => {
        setBusy(true);
        try {
          await initDatabase('REAL');
          if (active) {
            await refreshRealVault();
          }
        } catch (err) {
          if (active) {
            setErrorMsg(err instanceof Error ? err.message : 'Error abriendo bóveda');
          }
        } finally {
          if (active) {
            setBusy(false);
          }
        }
      })();

      const countdownTimer = setInterval(() => {
        setCountdown(getMidnightCountdown());
      }, 1000);

      const stopMidnightWatcher = scheduleMidnightPurge(async (result) => {
        setLastPurge(result);
        await refreshRealVault();
      });

      return () => {
        active = false;
        clearInterval(countdownTimer);
        stopMidnightWatcher();
      };
    }

    if (unlockedMode === 'DECOY') {
      let active = true;
      (async () => {
        setBusy(true);
        try {
          await initDatabase('DECOY');
          if (active) {
            await refreshDecoyVault();
          }
        } catch (err) {
          if (active) {
            setErrorMsg(err instanceof Error ? err.message : 'Error cargando notas');
          }
        } finally {
          if (active) {
            setBusy(false);
          }
        }
      })();
      return () => {
        active = false;
      };
    }

    return undefined;
  }, [unlockedMode, refreshRealVault, refreshDecoyVault]);

  const handleSaveSetupPins = async () => {
    if (busy) return;
    setSetupError(null);
    if (!isValidPinFormat(realPinInput) || !isValidPinFormat(decoyPinInput)) {
      setSetupError('Ambos PINs deben tener entre 4 y 6 dígitos numéricos.');
      return;
    }
    if (realPinInput === decoyPinInput) {
      setSetupError('El PIN Real y el PIN Señuelo deben ser distintos.');
      return;
    }

    setBusy(true);
    try {
      await setupPins(realPinInput, decoyPinInput);
      setRealPinInput('');
      setDecoyPinInput('');
      setPinsReady(true);
    } catch (err) {
      setSetupError(err instanceof Error ? err.message : 'No se pudieron guardar los PINs');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlockAttempt = async (candidate: string) => {
    if (busy) return;
    if (!isValidPinFormat(candidate)) {
      setLockError('Ingresa un PIN de 4 a 6 dígitos.');
      return;
    }

    setBusy(true);
    setLockError(null);
    try {
      const mode = await verifyPin(candidate);
      if (mode === null) {
        setPinEntry('');
        setLockError('PIN incorrecto');
        return;
      }
      setPinEntry('');
      setUnlockedMode(mode);
    } catch {
      setPinEntry('');
      setLockError('PIN incorrecto');
    } finally {
      setBusy(false);
    }
  };

  const handleKeypadPress = (key: string) => {
    if (busy) return;
    setLockError(null);

    if (key === '⌫') {
      setPinEntry((prev) => prev.slice(0, -1));
      return;
    }
    if (key === 'OK') {
      void handleUnlockAttempt(pinEntry);
      return;
    }
    if (pinEntry.length < 6) {
      setPinEntry((prev) => prev + key);
    }
  };

  // Real Vault Actions
  const handleSaveMessage = async () => {
    const trimmed = draft.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setLastPurge(null);
    try {
      await saveMessage(trimmed);
      setDraft('');
      await refreshRealVault();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cifrar y guardar el mensaje');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOne = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await deleteMessage(id);
      await refreshRealVault();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo borrar el mensaje');
    } finally {
      setBusy(false);
    }
  };

  const handleDestroyAll = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const result = await executePurge('manual');
      setLastPurge(result);
      await refreshRealVault();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error ejecutando la purga');
    } finally {
      setBusy(false);
    }
  };

  // Decoy Notes Actions
  const handleAddDecoyNote = async () => {
    const trimmed = decoyDraft.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await addDecoyNote(trimmed);
      setDecoyDraft('');
      await refreshDecoyVault();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDecoyNote = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await toggleDecoyNote(id);
      await refreshDecoyVault();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDecoyNote = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await deleteDecoyNote(id);
      await refreshDecoyVault();
    } finally {
      setBusy(false);
    }
  };

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  // --------------------------------------------------------------------------
  // 1. BOOTING
  // --------------------------------------------------------------------------
  if (booting) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="light" />
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#38BDF8" />
        </View>
      </SafeAreaView>
    );
  }

  // --------------------------------------------------------------------------
  // 2. FIRST-USE DUAL PIN SETUP
  // --------------------------------------------------------------------------
  if (!pinsReady) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="light" />
        <KeyboardAvoidingView
          style={styles.setupContainer}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.setupCard}>
            <Text style={styles.setupTitle}>Configuración Inicial</Text>
            <Text style={styles.setupSubtitle}>
              Define dos códigos numéricos (4 a 6 dígitos). Se guardan con hash SHA-256 + salt en
              SecureStore.
            </Text>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>PIN Real (Bóveda Cifrada)</Text>
              <TextInput
                style={styles.pinTextInput}
                value={realPinInput}
                onChangeText={(t) => setRealPinInput(t.replace(/\D/g, '').slice(0, 6))}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={6}
                placeholder="Ej. 4829"
                placeholderTextColor="#475569"
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>PIN Señuelo (Notas Falsas)</Text>
              <TextInput
                style={styles.pinTextInput}
                value={decoyPinInput}
                onChangeText={(t) => setDecoyPinInput(t.replace(/\D/g, '').slice(0, 6))}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={6}
                placeholder="Ej. 1234"
                placeholderTextColor="#475569"
              />
            </View>

            {setupError ? <Text style={styles.setupError}>{setupError}</Text> : null}

            <TouchableOpacity
              style={[styles.saveButton, busy && styles.buttonDisabled]}
              onPress={handleSaveSetupPins}
              disabled={busy}
            >
              <Text style={styles.saveButtonText}>
                {busy ? 'Guardando...' : 'Guardar PINs y Continuar'}
              </Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // --------------------------------------------------------------------------
  // 3. MINIMALIST LOCK SCREEN (Does not leak PIN existence or type)
  // --------------------------------------------------------------------------
  if (unlockedMode === null) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="light" />
        <View style={styles.lockContainer}>
          <View style={styles.lockHeader}>
            <Text style={styles.lockTitle}>Acceso</Text>
            <Text style={styles.lockSubtitle}>Ingresa tu código de 4 a 6 dígitos</Text>
          </View>

          <View style={styles.dotsRow}>
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <View
                key={idx}
                style={[styles.dot, idx < pinEntry.length ? styles.dotFilled : styles.dotEmpty]}
              />
            ))}
          </View>

          <Text style={styles.lockErrorText}>{lockError ?? ' '}</Text>

          <View style={styles.keypad}>
            {KEYPAD_ROWS.map((row, rIdx) => (
              <View key={rIdx} style={styles.keypadRow}>
                {row.map((key) => {
                  const isConfirm = key === 'OK';
                  const disabled = isConfirm && (pinEntry.length < 4 || busy);
                  return (
                    <TouchableOpacity
                      key={key}
                      style={[
                        styles.keypadButton,
                        isConfirm && styles.keypadConfirmButton,
                        disabled && styles.buttonDisabled,
                      ]}
                      onPress={() => handleKeypadPress(key)}
                      disabled={disabled}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[
                          styles.keypadText,
                          isConfirm && styles.keypadConfirmText,
                        ]}
                      >
                        {key}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  // --------------------------------------------------------------------------
  // 4. DECOY MODE ("Notas Rápidas" - Completely isolated innocuous app)
  // --------------------------------------------------------------------------
  if (unlockedMode === 'DECOY') {
    return (
      <SafeAreaView style={styles.decoySafeArea}>
        <StatusBar style="dark" />
        <KeyboardAvoidingView
          style={styles.decoyContainer}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.decoyHeader}>
            <View>
              <Text style={styles.decoyTitle}>Notas Rápidas</Text>
              <Text style={styles.decoySubtitle}>Pendientes y recordatorios del día</Text>
            </View>
            <TouchableOpacity style={styles.decoyLockButton} onPress={lockImmediately}>
              <Text style={styles.decoyLockText}>Bloquear de inmediato</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.decoyInputRow}>
            <TextInput
              style={styles.decoyInput}
              value={decoyDraft}
              onChangeText={setDecoyDraft}
              placeholder="Agregar nota o tarea..."
              placeholderTextColor="#94A3B8"
              onSubmitEditing={handleAddDecoyNote}
            />
            <TouchableOpacity
              style={[styles.decoyAddButton, (!decoyDraft.trim() || busy) && styles.buttonDisabled]}
              onPress={handleAddDecoyNote}
              disabled={!decoyDraft.trim() || busy}
            >
              <Text style={styles.decoyAddText}>+</Text>
            </TouchableOpacity>
          </View>

          <FlatList
            data={decoyNotes}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.decoyList}
            renderItem={({ item }) => (
              <View style={styles.decoyCard}>
                <TouchableOpacity
                  style={styles.decoyNoteBody}
                  onPress={() => handleToggleDecoyNote(item.id)}
                >
                  <View style={[styles.checkbox, item.completed && styles.checkboxChecked]}>
                    {item.completed ? <Text style={styles.checkmark}>✓</Text> : null}
                  </View>
                  <Text
                    style={[styles.decoyNoteText, item.completed && styles.decoyNoteCompleted]}
                  >
                    {item.text}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => handleDeleteDecoyNote(item.id)}>
                  <Text style={styles.decoyDeleteText}>✕</Text>
                </TouchableOpacity>
              </View>
            )}
          />
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // --------------------------------------------------------------------------
  // 5. REAL VAULT MODE (Encrypted Ghost Chat + Midnight Protocol + Purge)
  // --------------------------------------------------------------------------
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
            <Text style={styles.subtitle}>Bóveda Real AES-256-GCM · Paso 3</Text>
          </View>
          <View style={styles.headerActions}>
            <View style={[styles.badge, keyActive ? styles.badgeActive : styles.badgeInactive]}>
              <Text
                style={[styles.badgeText, keyActive ? styles.badgeTextActive : styles.badgeTextInactive]}
              >
                {keyActive ? 'LLAVE ACTIVA' : 'SIN LLAVE'}
              </Text>
            </View>
            <TouchableOpacity style={styles.lockNowButton} onPress={lockImmediately}>
              <Text style={styles.lockNowText}>Bloquear de inmediato</Text>
            </TouchableOpacity>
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
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Setup
  setupContainer: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
    maxWidth: 460,
    width: '100%',
    alignSelf: 'center',
  },
  setupCard: {
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#1E293B',
    gap: 14,
  },
  setupTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  setupSubtitle: {
    fontSize: 13,
    color: '#94A3B8',
    lineHeight: 19,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#CBD5E1',
  },
  pinTextInput: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#F8FAFC',
    fontSize: 18,
    letterSpacing: 6,
  },
  setupError: {
    color: '#FCA5A5',
    fontSize: 12,
  },
  // Lock Screen
  lockContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    maxWidth: 420,
    width: '100%',
    alignSelf: 'center',
  },
  lockHeader: {
    alignItems: 'center',
    marginBottom: 24,
  },
  lockTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  lockSubtitle: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 6,
  },
  dotsRow: {
    flexDirection: 'row',
    gap: 14,
    marginBottom: 12,
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
  },
  dotEmpty: {
    borderColor: '#334155',
    backgroundColor: 'transparent',
  },
  dotFilled: {
    borderColor: '#38BDF8',
    backgroundColor: '#38BDF8',
  },
  lockErrorText: {
    color: '#F87171',
    fontSize: 13,
    height: 20,
    marginBottom: 16,
  },
  keypad: {
    width: '100%',
    maxWidth: 280,
    gap: 12,
  },
  keypadRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  keypadButton: {
    flex: 1,
    aspectRatio: 1.25,
    backgroundColor: '#111827',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1E293B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  keypadConfirmButton: {
    backgroundColor: '#0284C7',
    borderColor: '#0EA5E9',
  },
  keypadText: {
    fontSize: 22,
    fontWeight: '600',
    color: '#F8FAFC',
  },
  keypadConfirmText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  // Decoy App ("Notas Rápidas")
  decoySafeArea: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight ?? 0 : 0,
  },
  decoyContainer: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    maxWidth: 640,
    width: '100%',
    alignSelf: 'center',
    gap: 12,
  },
  decoyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  decoyTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#0F172A',
  },
  decoySubtitle: {
    fontSize: 12,
    color: '#64748B',
  },
  decoyLockButton: {
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  decoyLockText: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '700',
  },
  decoyInputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  decoyInput: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0F172A',
  },
  decoyAddButton: {
    backgroundColor: '#2563EB',
    width: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  decoyAddText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '700',
  },
  decoyList: {
    gap: 8,
    paddingBottom: 20,
  },
  decoyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  decoyNoteBody: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: '#2563EB',
    borderColor: '#2563EB',
  },
  checkmark: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  decoyNoteText: {
    flex: 1,
    fontSize: 14,
    color: '#1E293B',
  },
  decoyNoteCompleted: {
    textDecorationLine: 'line-through',
    color: '#94A3B8',
  },
  decoyDeleteText: {
    color: '#94A3B8',
    fontSize: 15,
    paddingHorizontal: 4,
  },
  // Real Vault
  container: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  headerActions: {
    alignItems: 'flex-end',
    gap: 6,
  },
  title: {
    fontSize: 21,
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
    paddingHorizontal: 9,
    paddingVertical: 3,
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
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  badgeTextActive: {
    color: '#34D399',
  },
  badgeTextInactive: {
    color: '#94A3B8',
  },
  lockNowButton: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  lockNowText: {
    color: '#E2E8F0',
    fontSize: 11,
    fontWeight: '700',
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
    padding: 12,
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
    fontSize: 30,
    fontWeight: '800',
    color: '#F8FAFC',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
    letterSpacing: 2,
  },
  countdownHint: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  inputCard: {
    backgroundColor: '#111827',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#1E293B',
    gap: 8,
  },
  input: {
    color: '#F8FAFC',
    fontSize: 14,
    minHeight: 46,
    maxHeight: 100,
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
    paddingVertical: 20,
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
    paddingVertical: 13,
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
