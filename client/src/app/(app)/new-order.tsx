import {
  router,
  useNavigation,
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
import { usePreventRemove } from '@react-navigation/native';
import { ApiError } from '@/services/api';
import { createOrder } from '@/services/ordersService';
import { OrderItem } from '@/types/orderItem';
import type { DeliveryType } from '@/types/order';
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

export default function NewOrder() {
  const { token } = useAuth();
  const navigation = useNavigation();
  const lock = useRef(false);
  const exitLock = useRef(false);
  const pendingRequest = useRef<{ body: string; key: string } | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState('');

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

  const { clientId } = useLocalSearchParams<{
    clientId?: string;
  }>();

  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const [clients, setClients] = useState<Client[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const [selectedClientId, setSelectedClientId] =
    useState<string | null | undefined>();

  const [items, setItems] = useState<OrderItem[]>([]);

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

  useEffect(() => {
    setAddressSelection((current) =>
      current?.clientId === addressClientId ? current : null
    );
  }, [addressClientId]);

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

  const loadData = async () => {
    if (!token) {
      setLoading(false);
      return;
    }

    try {
      const clientsData = await getClients(token);
      const productsData = await getProducts(token);

      setClients(clientsData);
      setProducts(productsData);
    } catch (error) {
      console.error(error);

      Alert.alert(
        'Ошибка',
        'Не удалось загрузить данные'
      );
    } finally {
      setLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadData();

      const selectedClient = consumeSelectedClient();

      if (selectedClient !== undefined) {
        setSelectedClientId(selectedClient);
      }

      const selectedProducts = consumeSelectedProducts();

      if (selectedProducts !== undefined) {
        setItems((currentItems) => {
          const existingIds = new Set(
            currentItems.map((item) => item.product_id)
          );

          const newItems = selectedProducts
            .filter((product) => !existingIds.has(product.id))
            .map((product) => ({
              product_id: product.id,
              name: product.name,
              quantity: 1,
              price: Number(product.price),
              unit: product.unit,
            }));

          const selectedIds = new Set(selectedProducts.map((product) => product.id));
          return [
            ...currentItems.filter((item) => item.product_id != null && selectedIds.has(item.product_id)),
            ...newItems,
          ];
        });
      }
    }, [token])
  );

  useEffect(() => {
    if (!clientId || clients.length === 0) {
      return;
    }

    const clientExists = clients.some(
      (client) => client.id === clientId
    );

    if (clientExists) {
      setSelectedClientId((current) =>
        current === undefined ? clientId : current
      );
    }
  }, [clientId, clients]);

  const selectedClient = clients.find(
    (client) => client.id === selectedClientId
  );

  // ТОВАРЫ

  const changeItemQuantity = (
    productId: string,
    change: number
  ) => {
    setItems((current) =>
      current
        .map((item) => {
          if (item.product_id !== productId) {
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

  const orderTotal = Number(items.reduce(
    (sum, item) => sum + Number(item.price) * Number(item.quantity), 0
  ).toFixed(2));
  const normalizedDiscount = discountValue.trim().replace(',', '.');
  const numericDiscount = Number(normalizedDiscount);
  const discountError = discountType === null ? '' :
    !/^\d+(\.\d{1,2})?$/.test(normalizedDiscount) || !Number.isFinite(numericDiscount)
      ? 'Введите корректную скидку (до двух знаков после запятой)' :
    discountType === 'PERCENT' && numericDiscount > 100 ? 'Скидка не может превышать 100%' :
    discountType === 'FIXED' && numericDiscount > orderTotal ? 'Скидка не может превышать стоимость товаров' : '';
  const finalTotal = Number((orderTotal - (discountError ? 0 :
    discountType === 'PERCENT' ? orderTotal * numericDiscount / 100 :
    discountType === 'FIXED' ? numericDiscount : 0)).toFixed(2));
  const discountAmount = Number((orderTotal - finalTotal).toFixed(2));
  const dirty = Boolean(selectedClientId || items.length || orderDate || orderTime || deliveryType || discountType);
  usePreventRemove(!destination && (dirty || creating), ({ data }) => {
    if (lock.current || exitLock.current) return;
    exitLock.current = true;
    Alert.alert('Несохранённые изменения', 'Выйти без сохранения заказа?', [
      { text: 'Продолжить', style: 'cancel', onPress: () => { exitLock.current = false; } },
      { text: 'Не сохранять', style: 'destructive', onPress: () => {
        exitLock.current = false;
        navigation.dispatch(data.action);
      } },
    ], { cancelable: false });
  });
  useEffect(() => {
    if (destination) router.replace({ pathname: '/order-details', params: { id: destination } });
  }, [destination]);

  const handleCreateOrder = async (status: 'DRAFT' | 'ACCEPTED') => {
    if (!token || lock.current || destination) return;
    setSubmitError('');
    if (discountError) { setSubmitError(discountError); return; }
    if (!Number.isFinite(orderTotal) || orderTotal > 9999999999.99) {
      setSubmitError('Некорректная стоимость заказа'); return;
    }
    if (items.some(item => !products.some(product => product.id === item.product_id))) { setSubmitError('Некоторые товары недоступны. Обновите состав заказа'); return; }
    if (status === 'ACCEPTED') {
      if (!selectedClient) { setSubmitError('Выберите клиента'); return; }
      if (!items.length) { setSubmitError('Добавьте хотя бы один товар'); return; }
      if (!orderDate) { setSubmitError('Укажите дату заказа'); return; }
      if (deliveryType === 'DELIVERY' && !deliveryAddress?.address.trim()) {
        setSubmitError('Укажите адрес доставки'); return;
      }
    }
    const payload = {
      status,
      client_id: selectedClientId ?? undefined,
      delivery_type: deliveryType,
      address: deliveryType === 'DELIVERY' ? deliveryAddress?.address ?? null : null,
      address_id: deliveryType === 'DELIVERY' ? deliveryAddress?.address_id ?? null : null,
      address_label: deliveryType === 'DELIVERY' ? deliveryAddress?.address_label ?? null : null,
      save_address: deliveryType === 'DELIVERY' && Boolean(selectedClientId) && Boolean(deliveryAddress?.save_address),
      order_date: orderDate || undefined,
      order_time: orderTime || undefined,
      discount_type: discountType || undefined,
      discount_value: discountType ? numericDiscount : undefined,
      items: items.map(item => ({ product_id: item.product_id ?? undefined, name: item.name,
        quantity: item.quantity, price: item.price, unit: item.unit })),
    };
    const body = JSON.stringify(payload);
    if (pendingRequest.current && pendingRequest.current.body !== body) {
      setSubmitError('Предыдущий запрос мог сохраниться. Повторите его с прежними данными или проверьте список заказов.'); return;
    }
    if (!pendingRequest.current) pendingRequest.current = { body, key: `order-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}` };
    lock.current = true;
    setCreating(true);
    Keyboard.dismiss();
    try {
      const result = await createOrder(token, payload, pendingRequest.current.key);
      pendingRequest.current = null;
      setDestination(result.id);
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.code !== 'OPERATION_IN_PROGRESS') pendingRequest.current = null;
      setSubmitError(error instanceof Error ? error.message : 'Не удалось создать заказ');
    } finally {
      lock.current = false;
      setCreating(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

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
            Новый заказ
          </Text>

          <View style={styles.headerSpacer} />
        </View>

        <View style={styles.form} pointerEvents={creating || destination ? 'none' : 'auto'}>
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
                    key={item.product_id}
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
                            item.product_id!,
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
                            item.product_id!,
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
                keyboardType="decimal-pad"
                editable={!creating && !destination}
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

          {!!discountError && <Text style={styles.formError}>{discountError}</Text>}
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

          {!!submitError && <Text style={styles.formError}>{submitError}</Text>}
          {/* СОЗДАТЬ */}

          <Pressable
            style={[
              styles.createButton,
              creating && styles.createButtonDisabled,
            ]}
            onPress={() => void handleCreateOrder('ACCEPTED')}
            disabled={creating}
          >
            <Text style={styles.createButtonText}>
              {creating
                ? 'Создаём...'
                : 'Принять заказ'}
            </Text>
          </Pressable>
          <Pressable style={[styles.draftButton, creating && styles.createButtonDisabled]}
            disabled={creating || !!destination} onPress={() => void handleCreateOrder('DRAFT')}>
            <Text style={styles.draftButtonText}>Сохранить черновик</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  formError: { color: '#B83A3A', fontSize: 13, marginTop: 10 },
  draftButton: { marginTop: 10, height: 54, borderRadius: 16, backgroundColor: '#F7F7F7', alignItems: 'center', justifyContent: 'center' },
  draftButtonText: { fontSize: 15, fontWeight: '600', color: '#555555' },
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
    marginTop: 5,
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