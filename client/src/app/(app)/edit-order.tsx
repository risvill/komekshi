import {
  router,
  useFocusEffect,
  useLocalSearchParams,
} from 'expo-router';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  consumeSelectedClient,
  consumeSelectedProducts,
} from '@/services/orderSelection';

import { SafeAreaView } from 'react-native-safe-area-context';

import {
  ActivityIndicator,
  Alert,
  Keyboard,
  LayoutAnimation,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import DateTimePicker from '@react-native-community/datetimepicker';

import { useAuth } from '@/context/AuthContext';
import { getClients } from '@/services/clientsService';
import { Client } from '@/types/client';
import { getProducts } from '@/services/productsService';
import { Product } from '@/types/product';
import { getOrders, updateOrder } from '@/services/ordersService';
import { getPaymentsForOrder } from '@/services/paymentsService';
import { useNavigation } from 'expo-router';
import { usePreventRemove } from '@react-navigation/native';
import { ApiError } from '@/services/api';
import { getAccounts, type Account } from '@/services/accountsService';

type EditItem = { key: string; id?: string; product_id: string | null; name: string; quantity: number; price: number; unit: 'piece' | 'portion' };
import type { DeliveryType, Order } from '@/types/order';
import DeliveryMethodSelector from '@/components/DeliveryMethodSelector';
import DeliveryAddressSelector, { type DeliveryAddressValue } from '@/components/DeliveryAddressSelector';

function formatPhoneNumber(phone: string) {
  const digits = phone.replace(/\D/g, '');
  let normalized = digits;

  if (normalized.startsWith('8')) {
    normalized = '7' + normalized.slice(1);
  }

  if (normalized.startsWith('7')) {
    normalized = normalized.slice(1);
  }

  if (normalized.length !== 10) {
    return phone;
  }

  return `+7 ${normalized.slice(0, 3)} ${normalized.slice(3, 6)} ${normalized.slice(6, 8)} ${normalized.slice(8, 10)}`;
}

export default function EditOrder() {
  const { token } = useAuth();

  const scrollRef = useRef<ScrollView>(null);
  const discountInputRef = useRef<TextInput>(null);
  const currentScrollY = useRef(0);
  const previousScrollY = useRef(0);
  const discountFocused = useRef(false);
  const keyboardTopY = useRef<number | null>(null);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [keyboardHeight, setKeyboardHeight] = useState(0);

  // КЛАВИАТУРА

  const alignDiscountAboveKeyboard = () => {
    if (!discountFocused.current || keyboardTopY.current === null) return;

    discountInputRef.current?.measureInWindow((_x, y, _width, height) => {
      if (!discountFocused.current || keyboardTopY.current === null) return;

      const desiredBottom = keyboardTopY.current - 100;
      const actualBottom = y + height;
      const distance = actualBottom - desiredBottom;

      if (Math.abs(distance) > 2) {
        scrollRef.current?.scrollTo({
          y: Math.max(0, currentScrollY.current + distance),
          animated: true,
        });
      }
    });
  };

  const scheduleDiscountAlignment = (delay = 250) => {
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(alignDiscountAboveKeyboard, delay);
  };

  const handleDiscountFocus = () => {
    if (!discountFocused.current) {
      previousScrollY.current = currentScrollY.current;
    }

    discountFocused.current = true;

    if (keyboardTopY.current !== null) {
      scheduleDiscountAlignment(80);
    }
  };

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (event) => {
        keyboardTopY.current = event.endCoordinates.screenY;
        setKeyboardHeight(event.endCoordinates.height);

        if (discountFocused.current) {
          scheduleDiscountAlignment(300);
        }
      }
    );

    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => {
        keyboardTopY.current = null;

        if (scrollTimer.current) {
          clearTimeout(scrollTimer.current);
        }

        const shouldRestore = discountFocused.current;
        discountFocused.current = false;
        setKeyboardHeight(0);

        if (shouldRestore) {
          scrollTimer.current = setTimeout(() => {
            scrollRef.current?.scrollTo({
              y: previousScrollY.current,
              animated: true,
            });
          }, 100);
        }
      }
    );

    return () => {
      show.remove();
      hide.remove();

      if (scrollTimer.current) {
        clearTimeout(scrollTimer.current);
      }
    };
  }, []);

  // СОСТОЯНИЯ

  const { id } = useLocalSearchParams<{ id: string }>();
  const navigation = useNavigation();
  const [original, setOriginal] = useState<Order | null>(null);
  const [paidAmount, setPaidAmount] = useState(0);
  const initialized = useRef(false);
  const lock = useRef(false);
  const exitLock = useRef(false);
  const [saved, setSaved] = useState(false);
  const [savedWarning, setSavedWarning] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState('');
  const [refund, setRefund] = useState<{ amount: number; paid: number; total: number } | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [refundAccount, setRefundAccount] = useState('');
  const [accountsExpanded, setAccountsExpanded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const editable = !!original && ['DRAFT', 'ACCEPTED', 'IN_PROGRESS', 'AWAITING_PICKUP'].includes(original.status);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const [clients, setClients] = useState<Client[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const [selectedClientId, setSelectedClientId] =
    useState<string | null | undefined>();

  const [items, setItems] = useState<EditItem[]>([]);

  const [orderDate, setOrderDate] = useState('');
  const [orderTime, setOrderTime] = useState('');
  const [deliveryType, setDeliveryType] = useState<DeliveryType>(null);
  const [addressSelection, setAddressSelection] = useState<{
    clientId: string | null;
    value: DeliveryAddressValue | null;
  } | null>(null);

  const addressClientId = selectedClientId ?? null;
  const deliveryAddress = addressSelection?.clientId === addressClientId
    ? addressSelection.value
    : null;



  const handleDeliveryChange = (next: DeliveryType) => {
    if (next === deliveryType) return;
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setDeliveryType(next);
    if (next !== 'DELIVERY') setAddressSelection(null);
  };


  const [discountType, setDiscountType] = useState<
    'PERCENT' | 'FIXED' | null
  >(null);

  const [discountValue, setDiscountValue] = useState('');

  // ВЫБОР ДАТЫ И ВРЕМЕНИ

  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);

  const [draftDate, setDraftDate] = useState(new Date());
  const [draftTime, setDraftTime] = useState(new Date());

  const openDatePicker = () => {
    setShowTimePicker(false);

    setDraftDate(
      orderDate
        ? new Date(`${orderDate}T12:00:00`)
        : new Date()
    );

    setShowDatePicker(true);
  };

  const openTimePicker = () => {
    setShowDatePicker(false);

    const next = new Date();

    if (orderTime) {
      const [hours, minutes] = orderTime.split(':').map(Number);
      next.setHours(hours, minutes, 0, 0);
    }

    setDraftTime(next);
    setShowTimePicker(true);
  };

  const saveDate = (date: Date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');

    setOrderDate(`${year}-${month}-${day}`);
    setShowDatePicker(false);
  };

  const saveTime = (date: Date) => {
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');

    setOrderTime(`${hours}:${minutes}`);
    setShowTimePicker(false);
  };

  // ЗАГРУЗКА ДАННЫХ
  useFocusEffect(useCallback(() => {
    let active = true;
    if (!token || !id) { setLoading(false); return; }
    const load = async () => {
      try {
        const [clientsData, productsData, orders, payments] = await Promise.all([
          getClients(token), getProducts(token), getOrders(token), getPaymentsForOrder(token, id),
        ]);
        if (!active) return;
        setClients(clientsData);
        setProducts(productsData);

        const found = orders.find(o => o.id === id);
        if (!found) { setOriginal(null); return; }
        const finance = found as Order & { paid_amount?: number | string; refunded_amount?: number | string };
        setPaidAmount(Number(finance.paid_amount ?? Math.max(0, payments.reduce((sum, p) => sum + Number(p.amount), 0) - Number(finance.refunded_amount ?? 0))));
        setLoadError('');
        if (!initialized.current) {
          setOriginal(found);
          setSelectedClientId(found.client_id);
          setItems(found.items.map(item => ({ ...item, key: item.id, quantity: Number(item.quantity), price: Number(item.price) })));
          setOrderDate(found.order_date?.slice(0, 10) ?? '');
          setOrderTime(found.order_time?.slice(0, 5) ?? '');
          setDiscountType(found.discount_type);
          setDiscountValue(found.discount_value == null ? '' : String(found.discount_value));
          setDeliveryType(found.delivery_type ?? null);
          setAddressSelection(found.address ? { clientId: found.client_id, value: { address: found.address, address_id: null, address_label: null, save_address: false } } : null);
          initialized.current = true;
        } else {
          setOriginal(current => current ? { ...current, status: found.status } : found);
          const chosen = consumeSelectedClient();
          if (chosen !== undefined) {
            setSelectedClientId(chosen);
            setAddressSelection(current => current?.clientId === chosen ? current : null);
          }
          const selected = consumeSelectedProducts();
          if (selected !== undefined) {
            const ids = new Set(selected.map(p => p.id));
            const available = new Set(productsData.map(p => p.id));
            setItems(current => [
              ...current.filter(item => !item.product_id || !available.has(item.product_id) || ids.has(item.product_id)),
              ...selected.filter(p => !current.some(item => item.product_id === p.id)).map(p => ({ key: `new-${p.id}`, product_id: p.id, name: p.name, quantity: 1, price: Number(p.price), unit: p.unit })),
            ]);
          }
        }
      } catch (error) {
        if (active) setLoadError('Не удалось загрузить данные заказа');
      } finally { if (active) setLoading(false); }
    };
    load();
    return () => { active = false; };
  }, [token, id, reload]));

  const selectedClient = clients.find(
    (client) => client.id === selectedClientId
  );

  // ТОВАРЫ

  const changeItemQuantity = (
    itemKey: string,
    change: number
  ) => {
    setItems((current) =>
      current
        .map((item) => {
          if (item.key !== itemKey) {
            return item;
          }

          const newQuantity = item.quantity + change;

          return {
            ...item,
            quantity: newQuantity,
          };
        })
        .filter((item) => item.quantity > 0)
    );
  };

  const orderTotal = Number(items.reduce((sum, item) => sum + item.price * item.quantity, 0).toFixed(2));
  const discountText = discountValue.trim().replace(',', '.');
  const discount = Number(discountText);
  const discountError = !discountType ? '' :
    !/^\d+(\.\d{1,2})?$/.test(discountText) || !Number.isFinite(discount) ? 'Введите корректную скидку' :
    discountType === 'PERCENT' && discount > 100 ? 'Скидка не может превышать 100%' :
    discountType === 'FIXED' && discount > orderTotal ? 'Скидка превышает стоимость заказа' : '';
  const discountAmount = Number((discountError ? 0 : discountType === 'PERCENT' ? orderTotal * discount / 100 : discountType === 'FIXED' ? discount : 0).toFixed(2));
  const finalTotal = Number((orderTotal - discountAmount).toFixed(2));

  const changed = !!original && (
    selectedClientId !== original.client_id ||
    orderDate !== (original.order_date?.slice(0, 10) ?? '') ||
    orderTime !== (original.order_time?.slice(0, 5) ?? '') ||
    discountType !== original.discount_type ||
    (discountType !== null && discount !== Number(original.discount_value)) ||
    deliveryType !== (original.delivery_type ?? null) ||
    (deliveryType === 'DELIVERY' && ((deliveryAddress?.address ?? null) !== original.address || !!deliveryAddress?.address_id || !!deliveryAddress?.save_address)) ||
    items.length !== original.items.length ||
    items.some(item => !original.items.some(old => old.id === item.id && Number(old.quantity) === item.quantity))
  );

  usePreventRemove(!saved && (changed || creating), ({ data }) => {
    if (lock.current || exitLock.current) return;
    exitLock.current = true;
    Alert.alert('Несохранённые изменения', 'Выйти без сохранения?', [
      { text: 'Остаться', style: 'cancel', onPress: () => { exitLock.current = false; } },
      { text: 'Выйти', style: 'destructive', onPress: () => { exitLock.current = false; navigation.dispatch(data.action); } },
    ], { cancelable: false });
  });

  useEffect(() => {
    if (!saved) return;
    if (savedWarning) Alert.alert('Заказ перенесён', savedWarning, [{text:'Понятно',onPress:()=>router.back()}], {cancelable:false});
    else router.back();
  }, [saved, savedWarning]);

  const handleCreateOrder = async (confirmed = false) => {
    if (!token || !id || !editable || !changed || lock.current || saved || loadError) return;
    setSubmitError('');
    if (original?.status !== 'DRAFT') {
      if (!selectedClient) { setSubmitError('Выберите клиента'); return; }
      if (!orderDate) { setSubmitError('Укажите дату заказа'); return; }
      if (!items.length) { setSubmitError('Добавьте хотя бы один товар'); return; }
      if (deliveryType === 'DELIVERY' && !deliveryAddress?.address.trim()) { setSubmitError('Укажите адрес доставки'); return; }
    }
    if (discountError) { setSubmitError(discountError); return; }
    if (confirmed && (!refund || !accounts.some(a => a.id === refundAccount && a.is_active && Number(a.balance) >= refund.amount))) {
      setSubmitError('Выберите счёт с достаточным балансом'); return;
    }
    lock.current = true;
    setCreating(true);
    Keyboard.dismiss();
    try {
      const result = await updateOrder(token, id, {
        client_id: selectedClientId ?? null,
        delivery_type: deliveryType,
        address: deliveryType === 'DELIVERY' ? deliveryAddress?.address ?? null : null,
        address_id: deliveryType === 'DELIVERY' ? deliveryAddress?.address_id ?? null : null,
        address_label: deliveryType === 'DELIVERY' ? deliveryAddress?.address_label ?? null : null,
        save_address: deliveryType === 'DELIVERY' && !!selectedClientId && !!deliveryAddress?.save_address,
        order_date: orderDate || null,
        order_time: orderTime || null,
        discount_type: discountType,
        discount_value: discountType ? discount : null,
        items: items.map(item => ({ id: item.id, product_id: item.product_id, quantity: item.quantity })),
        ...(confirmed && refund ? { confirm_refund: true, refund_account_id: refundAccount, refund_amount: refund.amount } : {}),
      });
      setRefund(null);
      setSaved(true);
      const warning = (result as Order & { schedule_warning?: { message: string } }).schedule_warning;
      setSavedWarning(warning?.message ?? null);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'ORDER_REFUND_REQUIRED') {
        const d = error.data as { required_refund: number; net_paid_amount: number; new_total: number };
        setRefund({ amount: Number(d.required_refund), paid: Number(d.net_paid_amount), total: Number(d.new_total) });
        setAccounts([]); setRefundAccount(''); setAccountsExpanded(false);
        try { const list = (await getAccounts(token)).filter(a => a.is_active); setAccounts(list); setRefundAccount(list.find(a => Number(a.balance) >= Number(d.required_refund))?.id ?? ''); }
        catch { setSubmitError('Не удалось загрузить счета. Закройте окно и повторите сохранение.'); }
      } else {
        if (error instanceof ApiError && error.code === 'ORDER_REFUND_CHANGED') setRefund(null);
        setSubmitError(error instanceof Error ? error.message : 'Не удалось сохранить заказ');
      }
    } finally { lock.current = false; setCreating(false); }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  if (loadError) return <View style={styles.center}><Text>{loadError}</Text><Pressable onPress={() => { setLoading(true); setReload(n => n + 1); }}><Text style={{padding: 20}}>Повторить</Text></Pressable><Pressable onPress={() => router.back()}><Text>Назад</Text></Pressable></View>;
  if (!original || !editable) return (
    <View style={styles.center}>
      <Text>{original ? 'Этот заказ нельзя редактировать' : 'Заказ не найден'}</Text>
      <Pressable onPress={() => router.back()}><Text style={{ padding: 20 }}>← Назад</Text></Pressable>
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top']}>
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={[
          styles.contentContainer,
          {
            paddingBottom:
              keyboardHeight > 0
                ? keyboardHeight + 180
                : 30,
          },
        ]}
        onScroll={(event) => {
          currentScrollY.current =
            event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        automaticallyAdjustKeyboardInsets={false}
      >
        {/* HEADER */}

        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            hitSlop={8}
            style={styles.backButtonContainer}
          >
            <Text style={styles.backButton}>←</Text>
          </Pressable>

          <Text style={styles.title}>
            Редактирование
          </Text>

          <View style={styles.headerSpacer} />
        </View>

        <View style={styles.form} pointerEvents={creating || saved || refund ? "none" : "auto"}>
          <Text style={styles.sectionLabel}>ЗАКАЗ №{original.id.slice(0, 8).toUpperCase()} · {({ DRAFT: 'Черновик', ACCEPTED: 'Принят', IN_PROGRESS: 'В работе', AWAITING_PICKUP: 'Ожидает выдачи' } as Record<string, string>)[original.status]}</Text>
          {/* КЛИЕНТ */}

          <Text style={styles.sectionLabel}>
            КЛИЕНТ
          </Text>

          <Pressable
            style={styles.selector}
            onPress={() =>
              router.push({
                pathname: '/select-client',
                params: {
                  selectedClientId: selectedClientId || '',
                },
              })
            }
          >
            <View style={styles.selectorContent}>
              <Text
                style={[
                  styles.selectorText,
                  !selectedClient && selectedClientId !== null && styles.placeholderText,
                ]}
              >
                {selectedClient
                  ? selectedClient.name
                  : selectedClientId === null
                     ? 'Без клиента'
                     : 'Выберите клиента'}
              </Text>

              {selectedClient?.phone && (
                <Text style={styles.selectorSubtext}>
                  {formatPhoneNumber(selectedClient.phone)}
                </Text>
              )}
            </View>

            <Text style={styles.chevron}>›</Text>
          </Pressable>

          {/* ТОВАРЫ */}

          <Text
            style={[
              styles.sectionLabel,
              styles.productsSectionLabel,
            ]}
          >
            ТОВАРЫ
          </Text>

          <Pressable
            style={styles.addProductsButton}
            onPress={() =>
              router.push({
                pathname: '/select-product',
                params: {
                  selectedProductIds: items
                    .map((item) => item.product_id)
                    .join(','),
                },
              })
            }
          >
            <View style={styles.addProductsIcon}>
              <Text style={styles.addProductsIconText}>
                +
              </Text>
            </View>

            <View style={styles.addProductsContent}>
              <Text style={styles.addProductsTitle}>
                Добавить товары
              </Text>

              <Text style={styles.addProductsSubtitle}>
                {items.length > 0
                  ? `${items.length} ${
                      items.length === 1
                        ? 'товар'
                        : items.length < 5
                          ? 'товара'
                          : 'товаров'
                    } в заказе`
                  : 'Выберите товары для заказа'}
              </Text>
            </View>

            <Text style={styles.chevron}>›</Text>
          </Pressable>

          {/* В ЗАКАЗЕ */}

          {items.length > 0 && (
            <View style={styles.selectedSection}>
              <Text style={styles.sectionLabel}>
                В ЗАКАЗЕ
              </Text>

              <View style={styles.selectedItemsCard}>
                {items.map((item, index) => (
                  <View
                    key={item.key}
                    style={[
                      styles.itemRow,
                      index === items.length - 1 &&
                        styles.itemRowLast,
                    ]}
                  >
                    <View style={styles.itemInfo}>
                      <Text style={styles.itemName}>
                        {item.name}
                      </Text>

                      <Text style={styles.itemDetails}>
                        {item.price} ₸ /{' '}
                        {item.unit === 'piece'
                          ? 'шт.'
                          : 'порция'}
                      </Text>
                    </View>

                    <View style={styles.quantityControls}>
                      <Pressable
                        style={styles.quantityButton}
                        onPress={() =>
                          changeItemQuantity(
                            item.key,
                            -1
                          )
                        }
                      >
                        <Text style={styles.quantityButtonText}>
                          −
                        </Text>
                      </Pressable>

                      <Text style={styles.quantity}>
                        {item.quantity}
                      </Text>

                      <Pressable
                        style={styles.quantityButton}
                        onPress={() =>
                          changeItemQuantity(
                            item.key,
                            1
                          )
                        }
                      >
                        <Text style={styles.quantityButtonText}>
                          +
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* ДАТА И ВРЕМЯ */}

          <View style={styles.dateTimeSection}>
            <View style={styles.dateTimeColumn}>
              <Text style={styles.sectionLabel}>
                ДАТА
              </Text>

              <Pressable
                style={styles.dateTimeButton}
                onPress={openDatePicker}
              >
                <Text
                  style={[
                    styles.dateTimeText,
                    !orderDate && styles.placeholderText,
                  ]}
                >
                  {orderDate || 'Выберите дату'}
                </Text>
              </Pressable>
            </View>

            <View style={styles.dateTimeColumn}>
              <Text style={styles.sectionLabel}>
                ВРЕМЯ
              </Text>

              <Pressable
                style={styles.dateTimeButton}
                onPress={openTimePicker}
              >
                <Text
                  style={[
                    styles.dateTimeText,
                    !orderTime && styles.placeholderText,
                  ]}
                >
                  {orderTime || 'Выберите время'}
                </Text>
              </Pressable>
            </View>
          </View>

          {/* КАРУСЕЛЬ ДАТЫ */}

          {showDatePicker && (
            <View style={styles.pickerContainer}>
              <DateTimePicker
                value={draftDate}
                mode="date"
                display="spinner"
                onChange={(event, date) => {
                  if (event.type === 'dismissed') {
                    setShowDatePicker(false);
                    return;
                  }

                  if (!date) return;

                  setDraftDate(date);

                  if (Platform.OS !== 'ios') {
                    saveDate(date);
                  }
                }}
              />

              {Platform.OS === 'ios' && (
                <View style={styles.pickerActions}>
                  <Pressable
                    onPress={() => setShowDatePicker(false)}
                    hitSlop={8}
                  >
                    <Text style={styles.pickerCancel}>
                      Отмена
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => saveDate(draftDate)}
                    hitSlop={8}
                  >
                    <Text style={styles.pickerDone}>
                      Готово
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}

          {/* КАРУСЕЛЬ ВРЕМЕНИ */}

          {showTimePicker && (
            <View style={styles.pickerContainer}>
              <DateTimePicker
                value={draftTime}
                mode="time"
                display="spinner"
                is24Hour={true}
                onChange={(event, date) => {
                  if (event.type === 'dismissed') {
                    setShowTimePicker(false);
                    return;
                  }

                  if (!date) return;

                  setDraftTime(date);

                  if (Platform.OS !== 'ios') {
                    saveTime(date);
                  }
                }}
              />

              {Platform.OS === 'ios' && (
                <View style={styles.pickerActions}>
                  <Pressable
                    onPress={() => setShowTimePicker(false)}
                    hitSlop={8}
                  >
                    <Text style={styles.pickerCancel}>
                      Отмена
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => saveTime(draftTime)}
                    hitSlop={8}
                  >
                    <Text style={styles.pickerDone}>
                      Готово
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}

          {/* ПОЛУЧЕНИЕ ЗАКАЗА */}

          <View style={styles.deliverySection}>
            <DeliveryMethodSelector
              value={deliveryType}
              onChange={handleDeliveryChange}
              disabled={creating}
            />
            {deliveryType === 'DELIVERY' && token && (
              <DeliveryAddressSelector
                key={addressClientId ?? 'no-client'}
                token={token}
                clientId={selectedClientId}
                value={deliveryAddress}
                onChange={(value) => setAddressSelection({ clientId: addressClientId, value })}
                disabled={creating}
              />
            )}
          </View>

          {/* СКИДКА */}

          <Text
            style={[
              styles.sectionLabel,
              styles.discountSectionLabel,
            ]}
          >
            СКИДКА
          </Text>

          <View style={styles.discountTypes}>
            <Pressable
              style={[
                styles.discountTypeButton,
                discountType === null &&
                  styles.discountTypeButtonActive,
              ]}
              onPress={() => {
                setDiscountType(null);
                setDiscountValue('');
              }}
            >
              <Text
                style={[
                  styles.discountTypeText,
                  discountType === null &&
                    styles.discountTypeTextActive,
                ]}
              >
                Нет
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.discountTypeButton,
                discountType === 'PERCENT' &&
                  styles.discountTypeButtonActive,
              ]}
              onPress={() => setDiscountType('PERCENT')}
            >
              <Text
                style={[
                  styles.discountTypeText,
                  discountType === 'PERCENT' &&
                    styles.discountTypeTextActive,
                ]}
              >
                %
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.discountTypeButton,
                discountType === 'FIXED' &&
                  styles.discountTypeButtonActive,
              ]}
              onPress={() => setDiscountType('FIXED')}
            >
              <Text
                style={[
                  styles.discountTypeText,
                  discountType === 'FIXED' &&
                    styles.discountTypeTextActive,
                ]}
              >
                ₸
              </Text>
            </Pressable>
          </View>

          {discountType !== null && (
            <View style={styles.discountInputContainer}>
              <TextInput
                ref={discountInputRef}
                style={styles.discountInput}
                value={discountValue}
                onChangeText={setDiscountValue}
                keyboardType="numeric"
                onFocus={handleDiscountFocus}
                placeholder={
                  discountType === 'PERCENT'
                    ? 'Например, 10'
                    : 'Например, 2000'
                }
                placeholderTextColor="#999999"
              />

              <Text style={styles.discountSuffix}>
                {discountType === 'PERCENT'
                  ? '%'
                  : '₸'}
              </Text>
            </View>
          )}

          {/* ИТОГО */}

          <View style={styles.totalCard}>
            {discountAmount > 0 && (
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>
                  Сумма товаров
                </Text>

                <Text style={styles.totalValue}>
                  {orderTotal} ₸
                </Text>
              </View>
            )}

            {discountAmount > 0 && (
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>
                  Скидка
                </Text>

                <Text style={styles.discountValueText}>
                  −{discountAmount} ₸
                </Text>
              </View>
            )}

            <View
              style={[
                styles.totalRow,
                discountAmount > 0 &&
                  styles.finalTotalRow,
              ]}
            >
              <Text style={styles.finalTotalLabel}>
                Итого
              </Text>

              <Text style={styles.finalTotalValue}>
                {finalTotal} ₸
              </Text>
            </View>
          </View>

          <View style={styles.totalCard}>
            <View style={styles.totalRow}><Text style={styles.totalLabel}>Оплачено</Text><Text style={styles.totalValue}>{paidAmount} ₸</Text></View>
            <View style={styles.totalRow}><Text style={styles.totalLabel}>Осталось оплатить</Text><Text style={styles.totalValue}>{Math.max(0, Math.round((finalTotal - paidAmount) * 100) / 100)} ₸</Text></View>
          </View>
          {discountError ? <Text style={styles.errorText}>{discountError}</Text> : null}
          {submitError && !refund ? <Text style={styles.errorText}>{submitError}</Text> : null}
          {paidAmount > finalTotal && !discountError ? <Text style={styles.errorText}>К возврату: {Number((paidAmount - finalTotal).toFixed(2))} ₸</Text> : null}
          {/* СОХРАНИТЬ */}

          <Pressable
            style={[
              styles.createButton,
              (creating || !changed) && styles.createButtonDisabled,
            ]}
            onPress={() => handleCreateOrder()}
            disabled={creating || !changed}
          >
            <Text style={styles.createButtonText}>
              {creating
                ? 'Сохраняем...' 
                : 'Сохранить изменения'}
            </Text>
          </Pressable>
        </View>
      </ScrollView>
      <Modal visible={refund !== null} transparent animationType="slide" onRequestClose={() => { if (!lock.current) { setRefund(null); setSubmitError(''); } }}>
        <View style={styles.refundOverlay}>
          <ScrollView style={styles.refundSheet} contentContainerStyle={{padding:24,paddingBottom:40}} bounces={false}>
            <View style={styles.handle}/>
            <Text style={styles.refundTitle}>Возврат оплаты</Text>
            <Text style={styles.refundCaption}>К возврату клиенту</Text>
            <Text style={styles.refundAmount}>{refund?.amount ?? 0} ₸</Text>
            <View style={styles.totalCard}>
              <View style={styles.totalRow}><Text style={styles.totalLabel}>Оплачено</Text><Text>{refund?.paid} ₸</Text></View>
              <View style={styles.totalRow}><Text style={styles.totalLabel}>Новая стоимость</Text><Text>{refund?.total} ₸</Text></View>
            </View>
            <Text style={[styles.sectionLabel,{marginTop:20}]}>СО СЧЁТА</Text>
            <Pressable disabled={creating} style={styles.selector} onPress={() => setAccountsExpanded(v => !v)}>
              <View><Text style={styles.selectorText}>{accounts.find(a => a.id === refundAccount)?.name ?? 'Выберите счёт'}</Text>{refundAccount ? <Text style={styles.selectorSubtext}>Баланс: {accounts.find(a => a.id === refundAccount)?.balance} ₸</Text> : null}</View><Text>⌄</Text>
            </Pressable>
            {accountsExpanded && accounts.map(a => <Pressable key={a.id} disabled={creating || Number(a.balance) < (refund?.amount ?? 0)} style={[styles.selector,{marginTop:6,opacity:Number(a.balance)<(refund?.amount??0)?0.4:1}]} onPress={() => {setRefundAccount(a.id);setAccountsExpanded(false);setSubmitError('');}}><Text>{a.name}</Text><Text>{a.balance} ₸</Text></Pressable>)}
            {!accounts.some(a => Number(a.balance) >= (refund?.amount ?? 0)) && !creating ? <Text style={styles.errorText}>Нет счёта с достаточным балансом</Text> : null}
            {submitError ? <Text style={styles.errorText}>{submitError}</Text> : null}
            <Pressable disabled={creating || !refundAccount} style={[styles.createButton,(creating || !refundAccount)&&styles.createButtonDisabled]} onPress={() => handleCreateOrder(true)}><Text style={styles.createButtonText}>{creating ? 'Сохраняем...' : 'Вернуть и сохранить'}</Text></Pressable>
            <Pressable disabled={creating} onPress={() => {setRefund(null);setSubmitError('');}}><Text style={{textAlign:'center',color:'#777777',paddingTop:18}}>Назад</Text></Pressable>
          </ScrollView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  errorText: {color:'#B83A3A',fontSize:13,marginTop:10},
  refundOverlay: {flex:1,justifyContent:'flex-end',backgroundColor:'rgba(0,0,0,0.35)'},
  refundSheet: {backgroundColor:'#FFFFFF',borderTopLeftRadius:24,borderTopRightRadius:24,maxHeight:'90%',flexGrow:0},
  handle: {width:34,height:4,borderRadius:2,backgroundColor:'#DDDDDD',alignSelf:'center',marginBottom:18},
  refundTitle: {fontSize:22,fontWeight:'700',textAlign:'center',color:'#111111',marginBottom:18},
  refundCaption: {fontSize:13,color:'#777777',textAlign:'center'},
  refundAmount: {fontSize:32,fontWeight:'700',color:'#B83A3A',textAlign:'center',marginTop:6},
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  contentContainer: {
    flexGrow: 1,
    padding: 24,
    paddingBottom: 30,
  },

  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  backButtonContainer: {
    width: 32,
    height: 32,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },

  backButton: {
    fontSize: 20,
    lineHeight: 30,
    color: '#111111',
  },

  headerSpacer: {
    width: 32,
  },

  title: {
    fontSize: 20,
    fontWeight: '700',
    color: '#111111',
  },

  form: {
    marginTop: 28,
  },

  sectionLabel: {
    marginBottom: 8,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
    color: '#777777',
  },

  selector: {
    minHeight: 64,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  selectorContent: {
    flex: 1,
    marginRight: 12,
  },

  selectorText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },

  selectorSubtext: {
    marginTop: 4,
    fontSize: 13,
    color: '#888888',
  },

  placeholderText: {
    color: '#999999',
    fontWeight: '500',
  },

  chevron: {
    fontSize: 28,
    lineHeight: 30,
    color: '#777777',
    fontWeight: '300',
  },

  productsSectionLabel: {
    marginTop: 20,
  },

  addProductsButton: {
    minHeight: 68,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
    flexDirection: 'row',
    alignItems: 'center',
  },

  addProductsIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
  },

  addProductsIconText: {
    color: '#FFFFFF',
    fontSize: 22,
    lineHeight: 24,
    fontWeight: '300',
  },

  addProductsContent: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
  },

  addProductsTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },

  addProductsSubtitle: {
    marginTop: 3,
    fontSize: 13,
    color: '#888888',
  },

  selectedSection: {
    marginTop: 20,
  },

  selectedItemsCard: {
    paddingHorizontal: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },

  itemRow: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#EAEAEA',
  },

  itemRowLast: {
    borderBottomWidth: 0,
  },

  itemInfo: {
    flex: 1,
    marginRight: 12,
  },

  itemName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },

  itemDetails: {
    marginTop: 4,
    fontSize: 13,
    color: '#888888',
  },

  quantityControls: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  quantityButton: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#EAEAEA',
    alignItems: 'center',
    justifyContent: 'center',
  },

  quantityButtonText: {
    fontSize: 21,
    lineHeight: 24,
    color: '#111111',
  },

  quantity: {
    minWidth: 36,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },

  dateTimeSection: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 20,
  },

  dateTimeColumn: {
    flex: 1,
  },

  dateTimeButton: {
    minHeight: 52,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },

  dateTimeText: {
    fontSize: 15,
    color: '#111111',
  },

  pickerContainer: {
    marginTop: 8,
    marginBottom: 12,
  },

  pickerActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },

  pickerCancel: {
    fontSize: 16,
    color: '#777777',
  },

  pickerDone: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },

  deliverySection: {
    marginTop: 20,
    gap: 12,
  },

  discountSectionLabel: {
    marginTop: 20,
  },

  discountTypes: {
    flexDirection: 'row',
    gap: 8,
  },

  discountTypeButton: {
    flex: 1,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#F7F7F7',
    alignItems: 'center',
    justifyContent: 'center',
  },

  discountTypeButtonActive: {
    backgroundColor: '#111111',
  },

  discountTypeText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#666666',
  },

  discountTypeTextActive: {
    color: '#FFFFFF',
  },

  discountInputContainer: {
    marginTop: 20,
    flexDirection: 'row',
    alignItems: 'center',
  },

  discountInput: {
    flex: 1,
    height: 52,
    paddingHorizontal: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
    fontSize: 16,
    color: '#111111',
  },

  discountSuffix: {
    width: 36,
    marginLeft: 8,
    fontSize: 16,
    fontWeight: '600',
    color: '#555555',
    textAlign: 'center',
  },

  totalCard: {
    marginTop: 20,
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },

  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },

  finalTotalRow: {
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E2E2',
  },

  totalLabel: {
    fontSize: 14,
    color: '#777777',
  },

  totalValue: {
    fontSize: 14,
    color: '#555555',
  },

  discountValueText: {
    fontSize: 14,
    color: '#A33A3A',
  },

  finalTotalLabel: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111111',
  },

  finalTotalValue: {
    fontSize: 20,
    fontWeight: '700',
    color: '#111111',
  },

  createButton: {
    marginTop: 16,
    height: 54,
    borderRadius: 16,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
  },

  createButtonDisabled: {
    opacity: 0.6,
  },

  createButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});