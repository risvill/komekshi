
import {
  router,
  useLocalSearchParams,
  useFocusEffect,
} from 'expo-router';

import { useCallback, useEffect, useState } from 'react';

import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/context/AuthContext';

import {
  ClientDetails,
  getClientDetails,
  updateClient,
  createClientAddress,
  updateClientAddress,
  deleteClientAddress,
} from '@/services/clientsService';

import type { ClientAddress } from '@/types/client';
import { Ionicons } from '@expo/vector-icons';

export default function ClientDetailsScreen() {
  const { token } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [data, setData] = useState<ClientDetails | null>(null);
  const [loading, setLoading] = useState(true);

  const [editingClient, setEditingClient] = useState(false);
  const [savingClient, setSavingClient] = useState(false);

  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [addressModal, setAddressModal] = useState(false);
  const [editingAddress, setEditingAddress] = useState<ClientAddress | null>(null);
  const [addressLabel, setAddressLabel] = useState('');
  const [addressText, setAddressText] = useState('');
  const [savingAddress, setSavingAddress] = useState(false);
  const [deletingAddress, setDeletingAddress] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios'
        ? 'keyboardWillShow'
        : 'keyboardDidShow',
      (event) => {
        setKeyboardHeight(event.endCoordinates.height);
      }
    );

    const hide = Keyboard.addListener(
      Platform.OS === 'ios'
        ? 'keyboardWillHide'
        : 'keyboardDidHide',
      () => setKeyboardHeight(0)
    );

    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const loadClient = async () => {
    if (!token || !id) {
      setLoading(false);
      return;
    }

    try {
      const result = await getClientDetails(token, id);
      setData(result);
    } catch (error) {
      console.error('Failed to load client details:', error);
    } finally {
      setLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadClient();
    }, [token, id])
  );

  const openEditModal = () => {
    if (!data) return;

    setClientName(data.client.name);
    setClientPhone(data.client.phone || '');
    setKeyboardHeight(0);
    setEditingClient(true);
  };

  const closeEditModal = () => {
    if (savingClient) return;

    Keyboard.dismiss();
    setEditingClient(false);
    setKeyboardHeight(0);
  };

  const saveClient = async () => {
    if (!token || !data) return;

    if (!clientName.trim()) {
      Alert.alert('Ошибка', 'Введите имя клиента');
      return;
    }

    try {
      setSavingClient(true);

      const updatedClient = await updateClient(
        token,
        data.client.id,
        {
          name: clientName.trim(),
          phone: clientPhone.trim() || undefined,
        }
      );

      setData((currentData) => {
        if (!currentData) return currentData;

        return {
          ...currentData,
          client: updatedClient,
        };
      });

      Keyboard.dismiss();
      setEditingClient(false);
      setKeyboardHeight(0);
    } catch (error) {
      console.error('Failed to update client:', error);

      Alert.alert(
        'Ошибка',
        'Не удалось изменить данные клиента'
      );
    } finally {
      setSavingClient(false);
    }
  };

  const openAddressModal = (address?: ClientAddress) => {
    setEditingAddress(address ?? null);
    setAddressLabel(address?.label ?? '');
    setAddressText(address?.address ?? '');
    setKeyboardHeight(0);
    setAddressModal(true);
  };

  const closeAddressModal = () => {
    if (savingAddress) return;
    Keyboard.dismiss();
    setAddressModal(false);
    setKeyboardHeight(0);
  };

  const saveAddress = async () => {
    if (!token || !id || savingAddress) return;
    if (!addressText.trim()) {
      Alert.alert('Ошибка', 'Введите адрес');
      return;
    }
    setSavingAddress(true);
    try {
      const payload = { label: addressLabel.trim() || null, address: addressText.trim() };
      const saved = editingAddress
        ? await updateClientAddress(token, id, editingAddress.id, payload)
        : await createClientAddress(token, id, payload);
      setData(current => {
        if (!current) return current;
        const previous = current.addresses ?? [];
        const addresses = editingAddress
          ? previous.map(a => a.id === saved.id ? saved : a)
          : [...previous, saved];
        addresses.sort((a, b) => {
          const used = (b.last_used_at ? Date.parse(b.last_used_at) : 0) - (a.last_used_at ? Date.parse(a.last_used_at) : 0);
          return used || Date.parse(b.created_at) - Date.parse(a.created_at);
        });
        return { ...current, addresses, latest_address: addresses[0]?.address ?? null };
      });
      Keyboard.dismiss();
      setAddressModal(false);
      setKeyboardHeight(0);
    } catch (error) {
      Alert.alert('Ошибка', error instanceof Error ? error.message : 'Не удалось сохранить адрес');
    } finally {
      setSavingAddress(false);
    }
  };

  const confirmDeleteAddress = (address: ClientAddress) => {
    if (!token || !id || deletingAddress) return;
    Alert.alert('Удалить адрес?', 'Адрес исчезнет из списка клиента. Адреса в существующих заказах сохранятся.', [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Удалить', style: 'destructive', onPress: async () => {
        setDeletingAddress(address.id);
        try {
          await deleteClientAddress(token, id, address.id);
          setData(current => {
            if (!current) return current;
            const addresses = (current.addresses ?? []).filter(a => a.id !== address.id);
            return { ...current, addresses, latest_address: addresses[0]?.address ?? null };
          });
        } catch (error) {
          Alert.alert('Ошибка', error instanceof Error ? error.message : 'Не удалось удалить адрес');
        } finally {
          setDeletingAddress(null);
        }
      } },
    ]);
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  if (!data) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>
          Не удалось загрузить клиента
        </Text>
      </View>
    );
  }

  const { client, orders, addresses = [] } = data;
  const sortedOrders = [...orders].sort((a, b) =>
    getOrderDate(b).getTime() - getOrderDate(a).getTime()
  );

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top']}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Pressable
            style={styles.backButton}
            onPress={() => router.back()}
            hitSlop={8}
          >
            <Text style={styles.backIcon}>←</Text>
          </Pressable>

          <Pressable
            style={styles.editButton}
            onPress={openEditModal}
          >
            <Text style={styles.editText}>Изменить</Text>
          </Pressable>
        </View>

        <View style={styles.profileHeader}>
          <Text style={styles.title}>{client.name}</Text>

          {client.phone && (
            <Text style={styles.phone}>{client.phone}</Text>
          )}
        </View>

        <View style={styles.addressHeader}>
          <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>АДРЕСА</Text>
          <Pressable onPress={() => openAddressModal()} disabled={!!deletingAddress} hitSlop={10} accessibilityLabel="Добавить адрес">
            <Ionicons name="add" size={25} color="#208AEF" />
          </Pressable>
        </View>
        <View style={styles.addressList}>
          {addresses.length === 0 ? (
            <Pressable style={styles.addressRow} onPress={() => openAddressModal()}>
              <Text style={styles.addressValue}>Добавить первый адрес</Text>
              <Ionicons name="add" size={20} color="#888888" />
            </Pressable>
          ) : addresses.map(address => (
            <Pressable key={address.id} style={styles.addressRow}
              disabled={!!deletingAddress}
              onPress={() => Alert.alert(address.label || 'Адрес', address.address, [
                { text: 'Изменить', onPress: () => openAddressModal(address) },
                { text: 'Удалить', style: 'destructive', onPress: () => confirmDeleteAddress(address) },
                { text: 'Отмена', style: 'cancel' },
              ])}>
              <View style={styles.addressIcon}>
                <Ionicons name={/дом|home/i.test(address.label || '') ? 'home-outline' : 'location-outline'} size={21} color="#666666" />
              </View>
              <View style={styles.addressMain}>
                <Text style={styles.addressName}>{address.label || 'Адрес'}</Text>
                <Text style={styles.addressValue}>{address.address}</Text>
              </View>
              {deletingAddress === address.id ? <ActivityIndicator size="small" /> : <Ionicons name="chevron-forward" size={16} color="#AAAAAA" />}
            </Pressable>
          ))}
        </View>

        <View style={styles.ordersHeader}>
          <Text style={styles.sectionTitle}>
            ИСТОРИЯ ЗАКАЗОВ
          </Text>

          <Text style={styles.orderCount}>
            {orders.length}
          </Text>
        </View>

        {orders.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>
              Заказов пока нет
            </Text>

            <Text style={styles.emptyText}>
              Когда появится заказ, он будет
              отображаться здесь
            </Text>
          </View>
        ) : (
          <View style={styles.ordersList}>
            {sortedOrders.map((order, index) => {
              const date = getOrderDate(order);
              const previous = index > 0 ? getOrderDate(sortedOrders[index - 1]) : null;
              const newMonth = !previous || previous.getMonth() !== date.getMonth() || previous.getFullYear() !== date.getFullYear();
              const month = date.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(/\s*г\.$/, '');
              const color = getStatusTextStyle(order.status).color;
              return (
                <View key={order.id}>
                  {newMonth && <Text style={styles.monthHeading}>{month.charAt(0).toUpperCase() + month.slice(1)}</Text>}
                  <Pressable style={styles.timelineRow} onPress={() => router.push({ pathname: '/order-details', params: { id: order.id } })}>
                    <View style={styles.timelineDate}>
                      <Text style={styles.timelineDay}>{date.getDate()}</Text>
                      <Text style={styles.timelineMonth}>{MONTHS[date.getMonth()]}</Text>
                    </View>
                    <View style={styles.timelineCard}>
                      <View style={styles.timelineItems}>
                        {order.items.map(item => (
                          <Text key={item.id} style={styles.timelineItem}>
                            {item.name} · {item.quantity} {item.unit === 'portion' ? 'порц.' : 'шт.'}
                          </Text>
                        ))}
                      </View>
                      <View style={styles.timelineRight}>
                        <Text style={styles.timelineTotal}>{formatMoney(order.total)} ₸</Text>
                        <View style={styles.timelineStatus}>
                          <Ionicons name={getStatusIcon(order.status)} size={12} color={color} />
                          <Text style={[styles.timelineStatusText, { color }]}>{getStatusLabel(order.status)}</Text>
                        </View>
                      </View>
                    </View>
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* EDIT CLIENT BOTTOM SHEET */}

      <Modal
        visible={editingClient}
        transparent
        animationType="slide"
        onRequestClose={closeEditModal}
      >
        <View style={styles.bottomSheetOverlay}>
          <Pressable
            style={styles.bottomSheetBackdrop}
            onPress={closeEditModal}
            disabled={savingClient}
          />

          <View style={styles.bottomSheet}>
            <View style={styles.sheetHandle} />

            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                Изменить клиента
              </Text>

              <Pressable
                style={styles.closeButton}
                onPress={closeEditModal}
                disabled={savingClient}
                hitSlop={8}
              >
                <Text style={styles.closeText}>×</Text>
              </Pressable>
            </View>

            <ScrollView
              style={styles.sheetScroll}
              contentContainerStyle={[
                styles.sheetContent,
                {
                  paddingBottom:
                    keyboardHeight > 0
                      ? keyboardHeight + 16
                      : 4,
                },
              ]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.inputLabel}>
                ИМЯ
              </Text>

              <TextInput
                style={styles.input}
                value={clientName}
                onChangeText={setClientName}
                placeholder="Имя клиента"
                placeholderTextColor="#999999"
                editable={!savingClient}
                autoCapitalize="words"
              />

              <Text style={styles.inputLabel}>
                ТЕЛЕФОН
              </Text>

              <TextInput
                style={styles.input}
                value={clientPhone}
                onChangeText={setClientPhone}
                placeholder="+7 777 123 45 67"
                placeholderTextColor="#999999"
                keyboardType="phone-pad"
                editable={!savingClient}
              />

              <View style={styles.sheetActions}>
                <Pressable
                  style={styles.cancelButton}
                  onPress={closeEditModal}
                  disabled={savingClient}
                >
                  <Text style={styles.cancelButtonText}>
                    Отмена
                  </Text>
                </Pressable>

                <Pressable
                  style={[
                    styles.saveButton,
                    savingClient && styles.buttonDisabled,
                  ]}
                  onPress={() => void saveClient()}
                  disabled={savingClient}
                >
                  {savingClient ? (
                    <ActivityIndicator
                      size="small"
                      color="#FFFFFF"
                    />
                  ) : (
                    <Text style={styles.saveButtonText}>
                      Сохранить
                    </Text>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal visible={addressModal} transparent animationType="slide" onRequestClose={closeAddressModal}>
        <View style={styles.bottomSheetOverlay}>
          <Pressable style={styles.bottomSheetBackdrop} onPress={closeAddressModal} disabled={savingAddress} />
          <View style={styles.bottomSheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{editingAddress ? 'Изменить адрес' : 'Новый адрес'}</Text>
              <Pressable style={styles.closeButton} onPress={closeAddressModal} disabled={savingAddress}>
                <Text style={styles.closeText}>×</Text>
              </Pressable>
            </View>
            <ScrollView style={styles.sheetScroll} contentContainerStyle={[styles.sheetContent, { paddingBottom: keyboardHeight > 0 ? keyboardHeight + 16 : 30 }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}>
              <Text style={styles.inputLabel}>НАЗВАНИЕ (НЕОБЯЗАТЕЛЬНО)</Text>
              <TextInput style={styles.input} value={addressLabel} onChangeText={setAddressLabel} placeholder="Дом, работа" placeholderTextColor="#999999" editable={!savingAddress} />
              <Text style={styles.inputLabel}>АДРЕС</Text>
              <TextInput style={[styles.input, styles.addressInput]} value={addressText} onChangeText={setAddressText} placeholder="Улица, дом, квартира" placeholderTextColor="#999999" multiline editable={!savingAddress} />
              <View style={styles.sheetActions}>
                <Pressable style={styles.cancelButton} onPress={closeAddressModal} disabled={savingAddress}><Text style={styles.cancelButtonText}>Отмена</Text></Pressable>
                <Pressable style={[styles.saveButton, (savingAddress || !addressText.trim()) && styles.buttonDisabled]} onPress={() => void saveAddress()} disabled={savingAddress || !addressText.trim()}>
                  {savingAddress ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.saveButtonText}>Сохранить</Text>}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

function getOrderDate(order: ClientDetails['orders'][number]) {
  const value = order.order_date;
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Date(value || order.created_at);
}

function formatMoney(value: string | number) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) : String(value);
}

function getStatusIcon(status: string): keyof typeof Ionicons.glyphMap {
  switch (status) {
    case 'DRAFT': return 'document-text-outline';
    case 'ACCEPTED': return 'checkmark-outline';
    case 'IN_PROGRESS': return 'time-outline';
    case 'AWAITING_PICKUP': return 'bag-handle-outline';
    case 'COMPLETED': return 'checkmark-circle-outline';
    case 'CANCELLED': return 'close-circle-outline';
    default: return 'ellipse-outline';
  }
}

function getStatusLabel(status: string) {
  switch (status) {
    case 'DRAFT':
      return 'Черновик';
    case 'ACCEPTED':
      return 'Принят';
    case 'IN_PROGRESS':
      return 'В работе';
    case 'AWAITING_PICKUP':
      return 'Ожидает клиента';
    case 'COMPLETED':
      return 'Завершён';
    case 'CANCELLED':
      return 'Отменён';
    default:
      return status;
  }
}

function getStatusTextStyle(status: string) {
  switch (status) {
    case 'DRAFT':
      return { color: '#555555' };

    case 'ACCEPTED':
    case 'IN_PROGRESS':
      return { color: '#286090' };

    case 'AWAITING_PICKUP':
      return { color: '#806A2F' };

    case 'COMPLETED':
      return { color: '#287044' };

    case 'CANCELLED':
      return { color: '#A33A3A' };

    default:
      return { color: '#555555' };
  }
}

const styles = StyleSheet.create({
  monthHeading: { fontSize: 13, fontWeight: '500', color: '#888888', marginTop: 12, marginBottom: 12, marginLeft: 4 },
  timelineRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 9 },
  timelineDate: { width: 34, alignItems: 'center', paddingTop: 10 },
  timelineDay: { fontSize: 22, fontWeight: '600', color: '#111111', fontVariant: ['tabular-nums'] },
  timelineMonth: { fontSize: 12, color: '#888888' },
  timelineCard: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#F5F5F5', borderRadius: 16, padding: 12, gap: 8, minHeight: 66 },
  timelineItems: { flex: 1, minWidth: 0, gap: 4 },
  timelineItem: { fontSize: 13, lineHeight: 19, color: '#444444' },
  timelineRight: { width: 108, alignItems: 'flex-end', gap: 5 },
  timelineTotal: { fontSize: 15, fontWeight: '600', color: '#111111', fontVariant: ['tabular-nums'], textAlign: 'right' },
  timelineStatus: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 3 },
  timelineStatusText: { fontSize: 11, flexShrink: 1, textAlign: 'right' },
  addressHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  addressList: { gap: 8, marginBottom: 30 },
  addressRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, backgroundColor: '#F5F5F5', borderRadius: 16 },
  addressIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#EAEAEA', alignItems: 'center', justifyContent: 'center' },
  addressDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#DDDDDD' },
  addressMain: { flex: 1 },
  addressName: { fontSize: 15, fontWeight: '600', color: '#111111', marginBottom: 4 },
  addressValue: { fontSize: 14, lineHeight: 20, color: '#333333' },
  addressHint: { fontSize: 11, color: '#888888', marginTop: 5 },
  addressInput: { height: 100, paddingTop: 14, paddingBottom: 14, textAlignVertical: 'top' },
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  content: {
    padding: 24,
    paddingBottom: 40,
  },

  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#FFFFFF',
  },

  errorText: {
    fontSize: 15,
    color: '#666666',
  },

  header: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  backButton: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'flex-start',
  },

  backIcon: {
    fontSize: 27,
    lineHeight: 32,
    color: '#111111',
    fontWeight: '400',
  },

  editButton: {
    paddingVertical: 8,
    paddingHorizontal: 2,
  },

  editText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#208AEF',
  },

  profileHeader: {
    marginTop: 10,
    marginBottom: 30,
  },

  title: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: '700',
    color: '#111111',
  },

  phone: {
    marginTop: 7,
    fontSize: 15,
    color: '#777777',
  },

  sectionTitle: {
    marginLeft: 4,
    marginBottom: 10,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '600',
    color: '#888888',
    letterSpacing: 0.6,
  },

  infoCard: {
    backgroundColor: '#F7F7F7',
    borderRadius: 12,
    padding: 18,
    marginBottom: 30,
  },

  infoLabel: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '700',
    color: '#999999',
    letterSpacing: 0.6,
  },

  infoValue: {
    marginTop: 7,
    fontSize: 15,
    lineHeight: 21,
    color: '#222222',
  },

  ordersHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  orderCount: {
    minWidth: 28,
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 14,
    textAlign: 'center',
    textAlignVertical: 'center',
    fontSize: 13,
    fontWeight: '600',
    color: '#555555',
  },

  ordersList: {
    marginTop: 2,
  },

  orderCard: {
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    padding: 16,
    marginBottom: 10,
  },

  orderTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },

  orderMain: {
    flex: 1,
    paddingRight: 12,
  },

  orderDate: {
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '600',
    color: '#111111',
  },

  orderId: {
    marginTop: 4,
    fontSize: 12,
    color: '#888888',
  },

  orderTotal: {
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '700',
    color: '#111111',
  },

  items: {
    marginTop: 12,
  },

  item: {
    marginTop: 3,
    fontSize: 14,
    lineHeight: 19,
    color: '#666666',
  },

  orderBottom: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },

  statusText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },

  arrow: {
    fontSize: 25,
    lineHeight: 28,
    color: '#777777',
  },

  emptyState: {
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    paddingHorizontal: 24,
    paddingVertical: 36,
    alignItems: 'center',
  },

  emptyTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    color: '#111111',
  },

  emptyText: {
    marginTop: 7,
    maxWidth: 280,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    color: '#777777',
  },

  // BOTTOM SHEET

  bottomSheetOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
  },

  bottomSheetBackdrop: {
    flex: 1,
  },

  bottomSheet: {
    maxHeight: '90%',
    paddingHorizontal: 24,
    paddingTop: 10,
    paddingBottom: 10,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: '#FFFFFF',
  },

  sheetScroll: {
    flexShrink: 1,
    minHeight: 0,
  },

  sheetContent: {
    paddingBottom: 4,
  },

  sheetHandle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D5D5D5',
    marginBottom: 20,
  },

  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },

  sheetTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    color: '#111111',
  },

  closeButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },

  closeText: {
    fontSize: 30,
    lineHeight: 32,
    fontWeight: '300',
    color: '#555555',
  },

  inputLabel: {
    marginBottom: 7,
    marginLeft: 2,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.6,
  },

  input: {
    height: 50,
    backgroundColor: '#F7F7F7',
    borderWidth: 1,
    borderColor: '#DDDDDD',
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#111111',
    marginBottom: 16,
  },

  sheetActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },

  cancelButton: {
    flex: 1,
    minHeight: 50,
    borderRadius: 10,
    backgroundColor: '#EAEAEA',
    alignItems: 'center',
    justifyContent: 'center',
  },

  cancelButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333333',
  },

  saveButton: {
    flex: 1,
    minHeight: 50,
    borderRadius: 10,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
  },

  saveButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  buttonDisabled: {
    opacity: 0.55,
  },
});
