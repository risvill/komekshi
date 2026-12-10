
import {
  router,
  useNavigation,
  useLocalSearchParams,
} from 'expo-router';

import { useState, useEffect, useRef } from 'react';
import { usePreventRemove } from '@react-navigation/native';

import {
  Alert,
  Modal,
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { SafeAreaView } from 'react-native-safe-area-context';

import * as Contacts from 'expo-contacts';
import { Feather } from '@expo/vector-icons';

import { useAuth } from '@/context/AuthContext';
import { createClient } from '@/services/clientsService';
import { ApiError } from '@/services/api';

type Duplicate = { id: string; name: string; phone: string; is_active: boolean };
type Payload = { name: string; phone: string; allow_duplicate?: boolean };

export default function NewClient() {
  const { token } = useAuth();
  const navigation = useNavigation();
  const lock = useRef(false);
  const exitLock = useRef(false);
  const [destination, setDestination] = useState<string | null>(null);
  const [modalClosing, setModalClosing] = useState(false);
  const [duplicateVisible, setDuplicateVisible] = useState(false);
  const [duplicates, setDuplicates] = useState<Duplicate[]>([]);
  const [pending, setPending] = useState<Payload | null>(null);
  const [duplicateError, setDuplicateError] = useState('');

  const { fromOrder } = useLocalSearchParams<{
    fromOrder?: string;
  }>();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [creating, setCreating] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const showSubscription = Keyboard.addListener(
      Platform.OS === 'ios'
        ? 'keyboardWillShow'
        : 'keyboardDidShow',
      (event) => {
  setKeyboardHeight(event.endCoordinates.height);

  setTimeout(() => {
    scrollRef.current?.scrollTo({
      y: 110,
      animated: true,
    });
  }, 250);
}
    );

    const hideSubscription = Keyboard.addListener(
      Platform.OS === 'ios'
        ? 'keyboardWillHide'
        : 'keyboardDidHide',
      () => {
        setKeyboardHeight(0);
      }
    );

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  const disabled = creating || duplicateVisible || modalClosing || destination !== null;

  usePreventRemove(destination === null && (creating || duplicateVisible || !!name || !!phone), ({ data }) => {
    if (lock.current || duplicateVisible || exitLock.current) return;
    exitLock.current = true;
    Alert.alert('Несохранённые изменения', 'Выйти без сохранения клиента?', [
      { text: 'Продолжить', style: 'cancel', onPress: () => { exitLock.current = false; } },
      { text: 'Не сохранять', style: 'destructive', onPress: () => {
        exitLock.current = false;
        navigation.dispatch(data.action);
      } },
    ], { cancelable: false });
  });

  useEffect(() => {
    if (!destination || duplicateVisible || modalClosing) return;
    if (fromOrder === 'true') {
      router.replace({ pathname: '/new-order', params: { clientId: destination } });
    } else {
      router.replace('/clients');
    }
  }, [destination, duplicateVisible, modalClosing, fromOrder]);

  const finish = (id: string) => {
    Keyboard.dismiss();
    setDestination(id);
  };

  const submit = async (payload: Payload) => {
    if (!token || lock.current || destination) return;
    lock.current = true;
    setCreating(true);
    setDuplicateError('');
    try {
      const client = await createClient(token, payload);
      if (duplicateVisible) {
        await new Promise<void>(resolve => setTimeout(resolve, 300));
        setModalClosing(Platform.OS === 'ios');
        setDuplicateVisible(false);
      }
      finish(client.id);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'DUPLICATE_CLIENT_PHONE' && !payload.allow_duplicate) {
        setPending(payload);
        setDuplicates(Array.isArray(error.data?.duplicates) ? error.data.duplicates : []);
        setDuplicateVisible(true);
      } else {
        const message = error instanceof Error ? error.message : 'Не удалось создать клиента';
        if (duplicateVisible) setDuplicateError(message);
        else Alert.alert('Ошибка', message);
      }
    } finally {
      lock.current = false;
      setCreating(false);
    }
  };

  const handleCreate = () => {
    if (disabled || lock.current || !token) return;
    if (!name.trim()) { Alert.alert('Ошибка', 'Введите имя клиента'); return; }
    let digits = phone.replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('8')) digits = '7' + digits.slice(1);
    if (!/^[+\d\s()-]+$/.test(phone.trim()) || digits.length < 7 || digits.length > 15) {
      Alert.alert('Ошибка', 'Введите корректный номер телефона (от 7 до 15 цифр)');
      return;
    }
    Keyboard.dismiss();
    void submit({ name: name.trim(), phone: digits });
  };

  const handlePickContact = async () => {
    if (!token || disabled || lock.current) return;
    lock.current = true;
    setCreating(true);
    Keyboard.dismiss();
    try {
      const { status } = await Contacts.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Доступ к контактам', 'Разрешите доступ к контактам в настройках iPhone.');
        return;
      }
      const contact = await Contacts.presentContactPickerAsync();
      if (!contact) return;
      setName([contact.firstName, contact.lastName].filter(Boolean).join(' ').trim() || contact.name || '');
      setPhone(contact.phoneNumbers?.[0]?.number || '');
    } catch (error) {
      Alert.alert('Ошибка', error instanceof Error ? error.message : 'Не удалось открыть контакты');
    } finally {
      lock.current = false;
      setCreating(false);
    }
  };

  const closeDuplicate = () => {
    if (!lock.current) {
      setModalClosing(Platform.OS === 'ios');
      setDuplicateVisible(false);
    }
  };

  return (
    <SafeAreaView
      style={styles.safeArea}
      edges={['top']}
    >
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={[
          styles.content,
          {
            paddingBottom:
              keyboardHeight > 0
                ? keyboardHeight + 40
                : 40,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={
          Platform.OS === 'ios'
            ? 'interactive'
            : 'on-drag'
        }
        showsVerticalScrollIndicator={false}
        automaticallyAdjustKeyboardInsets={false}
      >
        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            hitSlop={8}
            style={styles.backButtonContainer}
          >
            <Text style={styles.backButton}>
              ←
            </Text>
          </Pressable>

          <View style={styles.headerText}>
            <Text style={styles.title}>
              Новый клиент
            </Text>

            <Text style={styles.subtitle}>
              Добавьте клиента в Komekshi
            </Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>
          ИЗ КОНТАКТОВ
        </Text>

        <Pressable
          style={[
            styles.contactCard,
            disabled && styles.disabledCard,
          ]}
          onPress={handlePickContact}
          disabled={disabled}
        >
          <View style={styles.contactIcon}>
            <Text style={styles.contactIconText}>
              +
            </Text>
          </View>

          <View style={styles.contactInfo}>
            <Text style={styles.contactTitle}>
              Выбрать контакт
            </Text>

            <Text style={styles.contactSubtitle}>
              Имя и телефон заполнятся автоматически
            </Text>
          </View>

          <Text style={styles.arrow}>
            ›
          </Text>
        </Pressable>

        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />

          <Text style={styles.dividerText}>
            ИЛИ ВРУЧНУЮ
          </Text>

          <View style={styles.dividerLine} />
        </View>

        <View style={styles.formCard}>
          <Text style={styles.formTitle}>
            Данные клиента
          </Text>

          <View style={styles.field}>
            <Feather
              name="user"
              size={19}
              color="#777777"
              style={styles.fieldIcon}
              accessible={false}
            />

            <TextInput
              style={styles.input}
              placeholder="Имя клиента"
              placeholderTextColor="#999999"
              value={name}
              onChangeText={setName}
              editable={!disabled}
              autoCapitalize="words"
              returnKeyType="next"
            />
          </View>

          <View style={styles.field}>
            <Feather
              name="phone"
              size={18}
              color="#777777"
              style={styles.fieldIcon}
              accessible={false}
            />

            <TextInput
              style={styles.input}
              placeholder="+7 777 123 45 67"
              placeholderTextColor="#999999"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              editable={!disabled}
            />
          </View>
        </View>

        <Pressable
          style={[
            styles.createButton,
            disabled && styles.buttonDisabled,
          ]}
          onPress={() => void handleCreate()}
          disabled={disabled}
        >
          {creating ? (
            <ActivityIndicator
              color="#FFFFFF"
              size="small"
            />
          ) : (
            <Text style={styles.createButtonText}>
              Создать клиента
            </Text>
          )}
        </Pressable>
      </ScrollView>
      <Modal visible={duplicateVisible} transparent animationType="fade"
        onRequestClose={closeDuplicate} onDismiss={() => setModalClosing(false)}>
        <View style={styles.overlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={closeDuplicate} disabled={creating} />
          <View style={styles.dialog}>
            <View style={styles.dialogIcon}><Feather name="users" size={24} color="#4287ED" /></View>
            <Text style={styles.dialogTitle}>Клиент уже существует</Text>
            <Text style={styles.dialogText}>Этот номер уже есть в базе. Выберите существующего клиента или создайте нового.</Text>
            <ScrollView style={{ width: '100%', maxHeight: 220 }} keyboardShouldPersistTaps="handled">
              {duplicates.map(client => (
                <Pressable key={client.id} style={styles.duplicateRow}
                  disabled={creating || !client.is_active}
                  onPress={() => {
                    if (lock.current) return;
                    setModalClosing(Platform.OS === 'ios');
                    setDuplicateVisible(false);
                    finish(client.id);
                  }}>
                  <Text style={styles.contactTitle}>{client.name}</Text>
                  <Text style={styles.contactSubtitle}>{client.phone}{client.is_active ? '' : ' · В архиве (восстановите в списке клиентов)'}</Text>
                </Pressable>
              ))}
            </ScrollView>
            {!!duplicateError && <Text style={styles.errorText}>{duplicateError}</Text>}
            <Pressable style={styles.duplicateConfirm} disabled={creating || !pending} onPress={() => pending && void submit({ ...pending, allow_duplicate: true })}>
              {creating ? <ActivityIndicator color="#FFF" /> : <Text style={styles.createButtonText}>Создать всё равно</Text>}
            </Pressable>
            <Pressable style={styles.duplicateCancel} disabled={creating} onPress={closeDuplicate}><Text style={styles.contactTitle}>Отмена</Text></Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24 },
  dialog: { width: '100%', maxWidth: 340, maxHeight: '85%', borderRadius: 22, padding: 22, backgroundColor: '#FFF', alignItems: 'center', gap: 12 },
  dialogIcon: { width: 54, height: 54, borderRadius: 27, backgroundColor: '#EEF6FF', alignItems: 'center', justifyContent: 'center' },
  dialogTitle: { fontSize: 20, fontWeight: '700', color: '#111', textAlign: 'center' },
  dialogText: { fontSize: 14, lineHeight: 21, color: '#777', textAlign: 'center' },
  duplicateRow: { padding: 12, borderRadius: 12, backgroundColor: '#F7F7F7', marginBottom: 8 },
  duplicateConfirm: { width: '100%', minHeight: 48, borderRadius: 12, backgroundColor: '#4287ED', alignItems: 'center', justifyContent: 'center' },
  duplicateCancel: { width: '100%', minHeight: 48, borderRadius: 12, backgroundColor: '#F1F1F1', alignItems: 'center', justifyContent: 'center' },
  errorText: { color: '#B83A3A', fontSize: 13, textAlign: 'center' },
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  content: {
    padding: 24,
    paddingBottom: 40,
    flexGrow: 1,
  },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },

  backButtonContainer: {
    width: 32,
    height: 32,
    alignItems: 'flex-start',
    justifyContent: 'center',
    position: 'absolute',
    left: 0,
    zIndex: 1,
  },

  backButton: {
    fontSize: 20,
    lineHeight: 30,
    color: '#111111',
  },

  headerText: {
    alignItems: 'center',
  },

  title: {
    fontSize: 20,
    fontWeight: '700',
    color: '#111111',
  },

  subtitle: {
    marginTop: 5,
    fontSize: 15,
    color: '#777777',
    textAlign: 'center',
  },

  sectionTitle: {
    marginTop: 32,
    marginBottom: 10,
    marginLeft: 4,
    fontSize: 12,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
  },

  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    padding: 16,
  },

  disabledCard: {
    opacity: 0.6,
  },

  contactIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },

  contactIconText: {
    fontSize: 27,
    fontWeight: '300',
    color: '#208AEF',
    lineHeight: 30,
  },

  contactInfo: {
    flex: 1,
    paddingRight: 10,
  },

  contactTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },

  contactSubtitle: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 18,
    color: '#777777',
  },

  arrow: {
    fontSize: 27,
    lineHeight: 30,
    color: '#777777',
  },

  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 26,
  },

  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#E8E8E8',
  },

  dividerText: {
    marginHorizontal: 12,
    fontSize: 11,
    fontWeight: '700',
    color: '#999999',
    letterSpacing: 0.7,
  },

  formCard: {
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    padding: 19,
    paddingBottom: 8,
  },

  formTitle: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: '700',
    color: '#111111',
    marginBottom: 20,
  },

  field: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
  },

  fieldIcon: {
    marginRight: 12,
  },

  input: {
    flex: 1,
    minWidth: 0,
    height: 52,
    paddingHorizontal: 0,
    fontSize: 15,
    color: '#111111',
  },

  createButton: {
    marginTop: 20,
    minHeight: 52,
    backgroundColor: '#111111',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },

  buttonDisabled: {
    opacity: 0.55,
  },

  createButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});
