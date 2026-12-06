import React, { useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  EphemeralConversation,
  EphemeralMessage,
  MessageSender,
  MidnightCountdown,
} from '../types/vault';

interface ConversationScreenProps {
  conversation: EphemeralConversation;
  messages: EphemeralMessage[];
  countdown: MidnightCountdown;
  busy: boolean;
  errorMsg: string | null;
  onBack: () => void;
  onSendMessage: (content: string, sender: MessageSender) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onShredConversation: () => Promise<void>;
}

function formatMessageTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ConversationScreen({
  conversation,
  messages,
  countdown,
  busy,
  errorMsg,
  onBack,
  onSendMessage,
  onDeleteMessage,
  onShredConversation,
}: ConversationScreenProps) {
  const [draft, setDraft] = useState('');
  const [senderMode, setSenderMode] = useState<MessageSender>('me');
  const listRef = useRef<FlatList<EphemeralMessage>>(null);

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed || busy) return;
    setDraft('');
    await onSendMessage(trimmed, senderMode);
    setTimeout(() => {
      listRef.current?.scrollToEnd({ animated: true });
    }, 60);
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={onBack}
          activeOpacity={0.7}
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>

        <View style={styles.identityBox}>
          <Text style={styles.aliasText} numberOfLines={1}>
            {conversation.alias}
          </Text>
          <Text style={styles.fingerprintText} numberOfLines={1}>
            #{conversation.fingerprint} · ⏳ {countdown.formatted}
          </Text>
        </View>

        <TouchableOpacity
          style={[styles.shredButton, busy && styles.buttonDisabled]}
          onPress={onShredConversation}
          disabled={busy}
          activeOpacity={0.8}
        >
          <Text style={styles.shredButtonText}>Triturar</Text>
        </TouchableOpacity>
      </View>

      {errorMsg ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      ) : null}

      {/* Minimalist OLED Chat Thread */}
      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(item) => item.id}
        contentContainerStyle={
          messages.length === 0 ? styles.emptyContainer : styles.threadContent
        }
        onContentSizeChange={() => {
          if (messages.length > 0) {
            listRef.current?.scrollToEnd({ animated: false });
          }
        }}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>Canal cifrado AES-256-GCM</Text>
            <Text style={styles.emptyText}>
              Los mensajes se cifran en ghost_vault.db al instante y se destruyen a las 23:59:59.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const isMe = item.sender === 'me';
          return (
            <View
              style={[
                styles.bubbleRow,
                isMe ? styles.bubbleRowRight : styles.bubbleRowLeft,
              ]}
            >
              <TouchableOpacity
                activeOpacity={0.85}
                onLongPress={() => onDeleteMessage(item.id)}
                style={[
                  styles.bubble,
                  isMe ? styles.bubbleSent : styles.bubbleReceived,
                ]}
              >
                <Text style={styles.bubbleText}>{item.content}</Text>
                <Text style={[styles.timestamp, isMe ? styles.timestampRight : styles.timestampLeft]}>
                  {formatMessageTime(item.createdAt)}
                </Text>
              </TouchableOpacity>
            </View>
          );
        }}
      />

      {/* Input Bar */}
      <View style={styles.inputBar}>
        <TouchableOpacity
          style={styles.senderToggle}
          onPress={() => setSenderMode((prev) => (prev === 'me' ? 'peer' : 'me'))}
          activeOpacity={0.75}
        >
          <Text style={styles.senderToggleText}>{senderMode === 'me' ? 'YO' : 'PAR'}</Text>
        </TouchableOpacity>

        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder="Mensaje cifrado..."
          placeholderTextColor="#52525B"
          multiline
          maxLength={800}
          editable={!busy}
        />

        <TouchableOpacity
          style={[styles.sendButton, (!draft.trim() || busy) && styles.buttonDisabled]}
          onPress={handleSend}
          disabled={!draft.trim() || busy}
          activeOpacity={0.8}
        >
          <Text style={styles.sendButtonText}>Enviar</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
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
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#141418',
    backgroundColor: '#000000',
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
  identityBox: {
    flex: 1,
  },
  aliasText: {
    color: '#F4F4F5',
    fontSize: 16,
    fontWeight: '700',
  },
  fingerprintText: {
    color: '#38BDF8',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    marginTop: 1,
  },
  shredButton: {
    backgroundColor: 'rgba(220, 38, 38, 0.16)',
    borderWidth: 1,
    borderColor: '#DC2626',
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  shredButtonText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '700',
  },
  errorBanner: {
    marginHorizontal: 12,
    marginTop: 8,
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderColor: '#EF4444',
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 12,
  },
  threadContent: {
    paddingHorizontal: 12,
    paddingVertical: 14,
    gap: 8,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  emptyBox: {
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    color: '#A1A1AA',
    fontSize: 14,
    fontWeight: '600',
  },
  emptyText: {
    color: '#52525B',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  bubbleRow: {
    flexDirection: 'row',
    width: '100%',
  },
  bubbleRowRight: {
    justifyContent: 'flex-end',
  },
  bubbleRowLeft: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '80%',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 6,
    borderWidth: 1,
  },
  bubbleSent: {
    backgroundColor: '#0A1E32',
    borderColor: '#163A5F',
    borderBottomRightRadius: 4,
  },
  bubbleReceived: {
    backgroundColor: '#0E0E12',
    borderColor: '#1F1F26',
    borderBottomLeftRadius: 4,
  },
  bubbleText: {
    color: '#F4F4F5',
    fontSize: 14,
    lineHeight: 20,
  },
  timestamp: {
    fontSize: 10,
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  timestampRight: {
    color: '#7DD3FC',
    textAlign: 'right',
    opacity: 0.75,
  },
  timestampLeft: {
    color: '#71717A',
    textAlign: 'left',
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#141418',
    backgroundColor: '#000000',
    gap: 8,
  },
  senderToggle: {
    backgroundColor: '#0D0D10',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  senderToggleText: {
    color: '#A1A1AA',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  input: {
    flex: 1,
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#F4F4F5',
    fontSize: 14,
    maxHeight: 110,
  },
  sendButton: {
    backgroundColor: '#0284C7',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  sendButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  buttonDisabled: {
    opacity: 0.4,
  },
});
