import React, { useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { isValidPinFormat, setupPins } from '../services/auth.service';
import { MidnightCountdown, PurgeResult } from '../types/vault';

interface SettingsScreenProps {
  countdown: MidnightCountdown;
  keyActive: boolean;
  keyBackend: string;
  dbBackend: string;
  busy: boolean;
  lastPurge: PurgeResult | null;
  onBack: () => void;
  onPanicPurge: () => Promise<void>;
  onLockNow: () => void;
}

export function SettingsScreen({
  countdown,
  keyActive,
  keyBackend,
  dbBackend,
  busy,
  lastPurge,
  onBack,
  onPanicPurge,
  onLockNow,
}: SettingsScreenProps) {
  const [newRealPin, setNewRealPin] = useState('');
  const [newDecoyPin, setNewDecoyPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSuccess, setPinSuccess] = useState<string | null>(null);

  const handleUpdatePins = async () => {
    if (pinBusy || busy) return;
    setPinError(null);
    setPinSuccess(null);

    if (!isValidPinFormat(newRealPin) || !isValidPinFormat(newDecoyPin)) {
      setPinError('Ambos PINs deben tener entre 4 y 6 dígitos numéricos.');
      return;
    }
    if (newRealPin === newDecoyPin) {
      setPinError('El PIN Real y el PIN Señuelo deben ser distintos.');
      return;
    }

    setPinBusy(true);
    try {
      await setupPins(newRealPin, newDecoyPin);
      setNewRealPin('');
      setNewDecoyPin('');
      setPinSuccess('PINs actualizados correctamente en SecureStore.');
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'No se pudieron actualizar los PINs');
    } finally {
      setPinBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.backButton} onPress={onBack} activeOpacity={0.7}>
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <Text style={styles.title}>Ajustes de Bóveda</Text>
        <TouchableOpacity style={styles.lockButton} onPress={onLockNow} activeOpacity={0.75}>
          <Text style={styles.lockButtonText}>Bloquear</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Security Telemetry */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>ESTADO CRIPTOGRÁFICO</Text>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Llave AES-256-GCM</Text>
            <Text style={[styles.infoValue, keyActive ? styles.okText : styles.mutedText]}>
              {keyActive ? 'Activa en Keychain' : 'Destruida / Sin llave'}
            </Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Keychain</Text>
            <Text style={styles.infoValue} numberOfLines={1}>
              {keyBackend}
            </Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Base de datos</Text>
            <Text style={styles.infoValue} numberOfLines={1}>
              {dbBackend}
            </Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Protocolo Medianoche</Text>
            <Text style={styles.timerValue}>{countdown.formatted}</Text>
          </View>
        </View>

        {/* Quick PIN Management */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>GESTIÓN RÁPIDA DE PINS</Text>
          <Text style={styles.cardDesc}>
            Rota tu PIN Real (bóveda) y PIN Señuelo (Notas Rápidas). Ambos se guardan con hash
            SHA-256 + salt.
          </Text>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Nuevo PIN Real (4-6 dígitos)</Text>
            <TextInput
              style={styles.pinInput}
              value={newRealPin}
              onChangeText={(t) => setNewRealPin(t.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={6}
              placeholder="••••"
              placeholderTextColor="#52525B"
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Nuevo PIN Señuelo (4-6 dígitos)</Text>
            <TextInput
              style={styles.pinInput}
              value={newDecoyPin}
              onChangeText={(t) => setNewDecoyPin(t.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={6}
              placeholder="••••"
              placeholderTextColor="#52525B"
            />
          </View>

          {pinError ? <Text style={styles.errorText}>{pinError}</Text> : null}
          {pinSuccess ? <Text style={styles.successText}>{pinSuccess}</Text> : null}

          <TouchableOpacity
            style={[styles.updateButton, (pinBusy || busy) && styles.buttonDisabled]}
            onPress={handleUpdatePins}
            disabled={pinBusy || busy}
            activeOpacity={0.8}
          >
            <Text style={styles.updateButtonText}>
              {pinBusy ? 'Actualizando...' : 'Actualizar PINs'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Panic Purge Section */}
        <View style={styles.panicCard}>
          <Text style={styles.panicTitle}>ZONA DE PÁNICO</Text>
          <Text style={styles.panicDesc}>
            Sobrescribe con ruido aleatorio todas las conversaciones y mensajes en ghost_vault.db,
            ejecuta VACUUM y destruye la llave maestra AES-256 al instante.
          </Text>

          {lastPurge ? (
            <View style={styles.purgeBanner}>
              <Text style={styles.purgeBannerText}>
                Purga ejecutada: {lastPurge.messagesShredded} mensaje(s) triturado(s) · Llave
                destruida: {lastPurge.keyDestroyed ? 'Sí' : 'No'}
              </Text>
            </View>
          ) : null}

          <TouchableOpacity
            style={[styles.panicButton, busy && styles.buttonDisabled]}
            onPress={onPanicPurge}
            disabled={busy}
            activeOpacity={0.85}
          >
            <Text style={styles.panicButtonText}>PURGA TOTAL DE PÁNICO</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#141418',
    gap: 10,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#0D0D10',
    borderWidth: 1,
    borderColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: {
    color: '#F4F4F5',
    fontSize: 18,
    fontWeight: '700',
  },
  title: {
    flex: 1,
    color: '#F4F4F5',
    fontSize: 16,
    fontWeight: '800',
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
  scrollContent: {
    padding: 16,
    gap: 14,
  },
  card: {
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#18181B',
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  cardTitle: {
    color: '#38BDF8',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  cardDesc: {
    color: '#71717A',
    fontSize: 12,
    lineHeight: 17,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  infoLabel: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  infoValue: {
    color: '#E4E4E7',
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  okText: {
    color: '#34D399',
  },
  mutedText: {
    color: '#71717A',
  },
  timerValue: {
    color: '#38BDF8',
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    color: '#D4D4D8',
    fontSize: 12,
    fontWeight: '600',
  },
  pinInput: {
    backgroundColor: '#000000',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#F4F4F5',
    fontSize: 16,
    letterSpacing: 6,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 12,
  },
  successText: {
    color: '#34D399',
    fontSize: 12,
  },
  updateButton: {
    backgroundColor: '#0284C7',
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 2,
  },
  updateButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  panicCard: {
    backgroundColor: 'rgba(127, 29, 29, 0.14)',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  panicTitle: {
    color: '#F87171',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  panicDesc: {
    color: '#FCA5A5',
    fontSize: 12,
    lineHeight: 18,
  },
  purgeBanner: {
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
  },
  purgeBannerText: {
    color: '#FCD34D',
    fontSize: 11,
    fontWeight: '600',
  },
  panicButton: {
    backgroundColor: '#DC2626',
    borderWidth: 1,
    borderColor: '#EF4444',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  panicButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  buttonDisabled: {
    opacity: 0.45,
  },
});
