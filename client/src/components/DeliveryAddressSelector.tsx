import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';

import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { getClientAddresses } from '@/services/clientsService';
import type { ClientAddress } from '@/types/client';


export type DeliveryAddressValue = {
  address: string;
  address_id: string | null;
  address_label: string | null;
  save_address: boolean;
};


type Props = {
  token: string;
  clientId: string | null | undefined;
  value: DeliveryAddressValue | null;
  onChange: (value: DeliveryAddressValue | null) => void;
  autoSelect?: boolean;
  disabled?: boolean;
};


const ACCENT = '#B83A3A';


export default function DeliveryAddressSelector({
  token,
  clientId,
  value,
  onChange,
  autoSelect = true,
  disabled = false,
}: Props) {
  const [addresses, setAddresses] =
    useState<ClientAddress[]>([]);

  const [loading, setLoading] = useState(Boolean(clientId));
  const [loadedClientId, setLoadedClientId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  const [visible, setVisible] = useState(false);
  const [adding, setAdding] = useState(false);

  const [addressText, setAddressText] = useState('');
  const [labelText, setLabelText] = useState('');
  const [saveAddress, setSaveAddress] = useState(true);

  const [keyboardHeight, setKeyboardHeight] = useState(0);


  const ready = !clientId || (loadedClientId === clientId && !loading);
  const savedAddresses = ready ? addresses.filter(item => item.client_id === clientId) : [];
  const showForm = adding || !clientId || (ready && savedAddresses.length === 0);

  // Отслеживание клавиатуры

  useEffect(() => {
    const show = Keyboard.addListener(
      'keyboardWillShow',
      (event) => {
        setKeyboardHeight(event.endCoordinates.height);
      }
    );

    const hide = Keyboard.addListener(
      'keyboardWillHide',
      () => {
        setKeyboardHeight(0);
      }
    );

    return () => {
      show.remove();
      hide.remove();
    };
  }, []);


  // Загрузка сохранённых адресов

  useEffect(() => {
    let cancelled = false;

    setLoadedClientId(null);
    setAddresses([]);
    setLoadError(false);

    if (!token || !clientId) {
      setLoading(false);
      return;
    }

    const loadAddresses = async () => {
      try {
        setLoading(true);

        const result = await getClientAddresses(
          token,
          clientId
        );

        if (!cancelled) {
          setAddresses(result);
        }

      } catch (error) {
        console.error('Failed to load addresses:', error);

        if (!cancelled) {
          setLoadError(true);
        }

      } finally {
        if (!cancelled) {
          setLoadedClientId(clientId);
          setLoading(false);
        }
      }
    };

    loadAddresses();

    return () => {
      cancelled = true;
    };
  }, [token, clientId]);


  // Автоматическая подстановка последнего адреса

  useEffect(() => {
    if (
      autoSelect &&
      !visible &&
      clientId &&
      !loading &&
      !value &&
      addresses.length > 0 &&
      addresses[0].client_id === clientId
    ) {
      const firstAddress = addresses[0];

      onChange({
        address: firstAddress.address,
        address_id: firstAddress.id,
        address_label: firstAddress.label,
        save_address: false,
      });
    }
  }, [
    addresses,
    autoSelect,
    visible,
    clientId,
    loading,
    value,
    onChange,
  ]);


  const closeModal = () => {
    Keyboard.dismiss();
    setVisible(false);
    setAdding(false);
  };


  const openModal = () => {
    setAdding(false);
    setAddressText(value?.address || '');
    setLabelText(value?.address_label || '');
    setSaveAddress(Boolean(clientId) && (value ? value.save_address : true));
    setVisible(true);
  };


  const handleSelectAddress = (
    selectedAddress: ClientAddress
  ) => {
    onChange({
      address: selectedAddress.address,
      address_id: selectedAddress.id,
      address_label: selectedAddress.label,
      save_address: false,
    });

    closeModal();
  };


  const handleAddAddress = () => {
    setAddressText('');
    setLabelText('');
    setSaveAddress(Boolean(clientId));
    setAdding(true);
  };


  const handleConfirmNewAddress = () => {
    const address = addressText.trim();

    if (!address) return;

    onChange({
      address,
      address_id: null,
      address_label: labelText.trim() || null,
      save_address: Boolean(clientId) && saveAddress,
    });

    closeModal();
  };


  const handleEditCurrentAddress = () => {
    setAddressText(value?.address || '');
    setLabelText(value?.address_label || '');
    setSaveAddress(Boolean(clientId));
    setAdding(true);
  };


  return (
    <View style={styles.container}>

      <Text style={styles.sectionTitle}>
        АДРЕС ДОСТАВКИ
      </Text>

      {/* Основное поле адреса */}

      <Pressable
        disabled={disabled}
        onPress={openModal}
        style={[
          styles.addressField,
          disabled && styles.disabled,
        ]}
      >
        <View style={styles.fieldIcon}>
          <Ionicons
            name="location-outline"
            size={23}
            color={value ? ACCENT : '#999999'}
          />
        </View>

        <View style={styles.fieldContent}>

          {value?.address_label ? (
            <Text style={styles.addressLabel}>
              {value.address_label}
            </Text>
          ) : null}

          <Text
            style={[
              styles.addressText,
              !value && styles.placeholder,
            ]}
          >
            {value?.address || 'Укажите адрес доставки'}
          </Text>

        </View>

        {loading ? (
          <ActivityIndicator
            size="small"
            color="#999999"
          />
        ) : (
          <Ionicons
            name="chevron-forward"
            size={18}
            color="#AAAAAA"
          />
        )}

      </Pressable>


      {/* Нижнее модальное окно */}

      <Modal
        visible={visible}
        transparent
        animationType="slide"
        onRequestClose={closeModal}
      >
        <View style={styles.modalOverlay}>

          <Pressable
            style={StyleSheet.absoluteFillObject}
            onPress={closeModal}
          />

          <View
            style={[
              styles.bottomSheet,
              {
                paddingBottom:
                  keyboardHeight > 0
                    ? keyboardHeight + 16
                    : 40,
              },
            ]}
          >

            <View style={styles.sheetHandle} />

            <View style={styles.modalHeader}>

              <Text style={styles.modalTitle}>
                Адрес доставки
              </Text>

              <Pressable
                onPress={closeModal}
                hitSlop={12}
                style={styles.closeButton}
              >
                <Ionicons
                  name="close"
                  size={23}
                  color="#777777"
                />
              </Pressable>

            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              bounces={false}
            >

              {clientId ? (
                <>

                  {!ready ? (
                    <ActivityIndicator
                      color={ACCENT}
                      style={styles.loader}
                    />
                  ) : null}

                  {loadError ? (
                    <Text style={styles.errorText}>
                      Не удалось загрузить сохранённые адреса.
                      Вы можете указать адрес вручную.
                    </Text>
                  ) : null}

                  {savedAddresses.length > 0 ? (
                    <Text style={styles.listTitle}>
                      СОХРАНЁННЫЕ АДРЕСА
                    </Text>
                  ) : null}


                  {savedAddresses.map((item) => {
                    const selected =
                      value?.address_id === item.id ||
                      (!value?.address_id && value?.address === item.address);

                    return (
                      <Pressable
                        key={item.id}
                        onPress={() =>
                          handleSelectAddress(item)
                        }
                        style={[
                          styles.savedAddress,
                          selected &&
                            styles.savedAddressSelected,
                        ]}
                      >
                        <View style={styles.savedIcon}>
                          <Ionicons
                            name="location-outline"
                            size={22}
                            color={
                              selected
                                ? ACCENT
                                : '#888888'
                            }
                          />
                        </View>

                        <View style={styles.savedContent}>

                          {item.label ? (
                            <Text style={styles.savedLabel}>
                              {item.label}
                            </Text>
                          ) : null}

                          <Text style={styles.savedText}>
                            {item.address}
                          </Text>

                        </View>

                        {selected ? (
                          <Ionicons
                            name="checkmark-circle"
                            size={23}
                            color={ACCENT}
                          />
                        ) : (
                          <View style={styles.emptyCircle} />
                        )}

                      </Pressable>
                    );
                  })}


                  {value && savedAddresses.length > 0 && !showForm ? (
                    <Pressable
                      onPress={handleEditCurrentAddress}
                      style={styles.secondaryButton}
                    >
                      <Ionicons
                        name="pencil-outline"
                        size={19}
                        color="#555555"
                      />

                      <Text style={styles.secondaryButtonText}>
                        Изменить текущий адрес
                      </Text>
                    </Pressable>
                  ) : null}


                  {savedAddresses.length > 0 && !showForm ? (
                  <Pressable
                    onPress={handleAddAddress}
                    style={styles.addButton}
                  >
                    <Ionicons
                      name="add"
                      size={23}
                      color="#3478C6"
                    />

                    <Text style={styles.addButtonText}>
                      Добавить новый адрес
                    </Text>
                  </Pressable>
                  ) : null}

                </>
              ) : null}
              {showForm ? (
                <>

                  {/* Форма нового адреса */}

                  {clientId ? (
                    <>

                      <Text style={styles.inputLabel}>
                        Название адреса (необязательно)
                      </Text>

                      <TextInput
                        value={labelText}
                        onChangeText={setLabelText}
                        placeholder="Например, Дом или Работа"
                        placeholderTextColor="#AAAAAA"
                        style={styles.input}
                      />

                    </>
                  ) : null}


                  <Text style={styles.inputLabel}>
                    Адрес доставки
                  </Text>

                  <TextInput
                    value={addressText}
                    onChangeText={setAddressText}
                    placeholder="Улица, дом, квартира"
                    placeholderTextColor="#AAAAAA"
                    multiline
                    textAlignVertical="top"
                    style={[
                      styles.input,
                      styles.addressInput,
                    ]}
                  />


                  {clientId ? (
                    <Pressable
                      onPress={() =>
                        setSaveAddress((current) => !current)
                      }
                      style={styles.checkboxRow}
                    >
                      <Ionicons
                        name={
                          saveAddress
                            ? 'checkbox'
                            : 'square-outline'
                        }
                        size={24}
                        color={
                          saveAddress
                            ? ACCENT
                            : '#AAAAAA'
                        }
                      />

                      <View style={styles.checkboxContent}>

                        <Text style={styles.checkboxText}>
                          Сохранить в адресах клиента
                        </Text>

                        <Text style={styles.checkboxHint}>
                          Адрес будет доступен при следующих
                          заказах
                        </Text>

                      </View>
                    </Pressable>
                  ) : (
                    <Text style={styles.infoText}>
                      Адрес будет сохранён только в этом заказе.
                    </Text>
                  )}


                  <Pressable
                    disabled={!addressText.trim()}
                    onPress={handleConfirmNewAddress}
                    style={[
                      styles.confirmButton,
                      !addressText.trim() &&
                        styles.confirmButtonDisabled,
                    ]}
                  >
                    <Text style={styles.confirmButtonText}>
                      Выбрать адрес
                    </Text>
                  </Pressable>


                  {savedAddresses.length > 0 ? (
                    <Pressable
                      onPress={() => {
                        Keyboard.dismiss();
                        setAdding(false);
                      }}
                      style={styles.backButton}
                    >
                      <Text style={styles.backButtonText}>
                        Отменить ввод
                      </Text>
                    </Pressable>
                  ) : null}

                </>
              ) : null}

            </ScrollView>

          </View>

        </View>
      </Modal>

    </View>
  );
}


const styles = StyleSheet.create({
  container: {
    width: '100%',
  },

  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.7,
    color: '#888888',
    marginBottom: 10,
  },

  addressField: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F6F6F6',
    borderRadius: 16,
    minHeight: 68,
    paddingHorizontal: 15,
    paddingVertical: 14,
    gap: 12,
    marginBottom: 15
  },

  disabled: {
    opacity: 0.5,
  },

  fieldIcon: {
    alignItems: 'center',
    justifyContent: 'center',
  },

  fieldContent: {
    flex: 1,
    gap: 4,
  },

  addressLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#222222',
  },

  addressText: {
    fontSize: 14,
    lineHeight: 20,
    color: '#555555',
  },

  placeholder: {
    color: '#999999',
  },

  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
  },

  bottomSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    maxHeight: '90%',
    paddingHorizontal: 24,
    paddingTop: 10,
  },

  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D8D8D8',
    alignSelf: 'center',
    marginBottom: 20,
  },

  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },

  modalTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#222222',
  },

  closeButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F3F3F3',
    alignItems: 'center',
    justifyContent: 'center',
  },

  listTitle: {
    fontSize: 11,
    fontWeight: '600',
    color: '#999999',
    letterSpacing: 0.6,
    marginBottom: 12,
  },

  savedAddress: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: '#F6F6F6',
    marginBottom: 10,
  },

  savedAddressSelected: {
    borderColor: 'transparent',
    backgroundColor: '#F6F6F6',
  },

  savedIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#EAEAEA',
    alignItems: 'center',
    justifyContent: 'center',
  },

  savedContent: {
    flex: 1,
    gap: 4,
  },

  savedLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: '#222222',
  },

  savedText: {
    fontSize: 14,
    color: '#666666',
    lineHeight: 20,
  },

  emptyCircle: {
    width: 21,
    height: 21,
    borderWidth: 1.5,
    borderColor: '#CCCCCC',
    borderRadius: 11,
  },

  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 54,
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: 16,
    marginTop: 12,
  },

  addButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#3478C6',
  },

  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },

  secondaryButtonText: {
    fontSize: 14,
    color: '#555555',
    fontWeight: '500',
  },

  inputLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: '#444444',
    marginBottom: 8,
  },

  input: {
    backgroundColor: '#F5F5F5',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 15,
    fontSize: 16,
    color: '#222222',
    marginBottom: 20,
  },

  addressInput: {
    minHeight: 100,
  },

  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 24,
  },

  checkboxContent: {
    flex: 1,
    gap: 5,
  },

  checkboxText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#333333',
  },

  checkboxHint: {
    fontSize: 12,
    color: '#999999',
    lineHeight: 17,
  },

  infoText: {
    fontSize: 13,
    color: '#888888',
    lineHeight: 19,
    marginBottom: 24,
  },

  errorText: {
    fontSize: 13,
    color: ACCENT,
    lineHeight: 19,
    marginBottom: 16,
  },

  loader: {
    marginVertical: 20,
  },

  confirmButton: {
    backgroundColor: '#222222',
    minHeight: 54,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },

  confirmButtonDisabled: {
    backgroundColor: '#CCCCCC',
  },

  confirmButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  backButton: {
    paddingVertical: 16,
    alignItems: 'center',
  },

  backButtonText: {
    fontSize: 14,
    color: '#777777',
  },
});