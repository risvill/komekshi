import { router, useNavigation } from 'expo-router';
import { usePreventRemove } from '@react-navigation/native';
import { useRef, useState } from 'react';
import {
  Alert,
  ActivityIndicator,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useAuth } from '@/context/AuthContext';
import { createProduct } from '@/services/productsService';
import { ApiError } from '@/services/api';
import { SafeAreaView } from 'react-native-safe-area-context';

type ProductPayload = {
  name: string;
  price: number;
  unit: 'piece' | 'portion';
  pieces_per_portion?: number;
  allow_duplicate?: boolean;
};

export default function NewProduct() {
  const { token } = useAuth();
  const navigation = useNavigation();

  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [unit, setUnit] = useState<'piece' | 'portion'>('piece');
  const [piecesPerPortion, setPiecesPerPortion] = useState('');

  const [creating, setCreating] = useState(false);
  const [saved, setSaved] = useState(false);
  const [confirmingDuplicate, setConfirmingDuplicate] = useState(false);

  const createLock = useRef(false);
  const exitAlertLock = useRef(false);

  const hasUnsavedChanges =
    !saved &&
    (
      name.length > 0 ||
      price.length > 0 ||
      unit !== 'piece' ||
      piecesPerPortion.length > 0
    );

  const formDisabled =
    creating || saved || confirmingDuplicate;

  // ==========================================
  // UNSAVED CHANGES
  // ==========================================

  usePreventRemove(
    hasUnsavedChanges || creating || confirmingDuplicate,
    ({ data }) => {
      if (
        createLock.current ||
        confirmingDuplicate ||
        exitAlertLock.current
      ) {
        return;
      }

      exitAlertLock.current = true;

      Alert.alert(
        'Несохранённые изменения',
        'Вы действительно хотите выйти без сохранения товара?',
        [
          {
            text: 'Продолжить',
            style: 'cancel',
            onPress: () => {
              exitAlertLock.current = false;
            },
          },
          {
            text: 'Не сохранять',
            style: 'destructive',
            onPress: () => {
              exitAlertLock.current = false;
              navigation.dispatch(data.action);
            },
          },
        ],
        {
          cancelable: false,
        }
      );
    }
  );

  // ==========================================
  // CREATE PRODUCT
  // ==========================================

  const submitProduct = async (
    payload: ProductPayload
  ) => {
    if (!token || createLock.current || saved) {
      return;
    }

    createLock.current = true;
    setCreating(true);

    try {
      await createProduct(token, payload);

      setSaved(true);
      Keyboard.dismiss();

      Alert.alert(
        'Готово',
        'Товар успешно создан',
        [
          {
            text: 'OK',
            onPress: () => router.back(),
          },
        ],
        {
          cancelable: false,
        }
      );
    } catch (error) {
      // ======================================
      // DUPLICATE PRODUCT
      // ======================================

      if (
        error instanceof ApiError &&
        error.code === 'DUPLICATE_PRODUCT_NAME' &&
        !payload.allow_duplicate
      ) {
        setConfirmingDuplicate(true);

        Alert.alert(
          'Товар уже существует',
          `Товар с названием «${payload.name}» уже есть в каталоге или архиве. Создать ещё один товар с таким названием?`,
          [
            {
              text: 'Отмена',
              style: 'cancel',
              onPress: () => {
                setConfirmingDuplicate(false);
              },
            },
            {
              text: 'Создать всё равно',
              onPress: () => {
                setConfirmingDuplicate(false);

                void submitProduct({
                  ...payload,
                  allow_duplicate: true,
                });
              },
            },
          ],
          {
            cancelable: false,
          }
        );

        return;
      }

      // ======================================
      // SERVER ERRORS
      // ======================================

      console.error(
        'Failed to create product:',
        error
      );

      Alert.alert(
        'Ошибка',
        error instanceof Error
          ? error.message
          : 'Не удалось создать товар'
      );
    } finally {
      createLock.current = false;
      setCreating(false);
    }
  };

  // ==========================================
  // VALIDATION
  // ==========================================

  const handleCreateProduct = () => {
    if (
      !token ||
      createLock.current ||
      saved ||
      confirmingDuplicate
    ) {
      return;
    }

    const normalizedName = name.trim();

    if (!normalizedName) {
      Alert.alert(
        'Ошибка',
        'Введите название товара'
      );
      return;
    }

    // Поддерживаем точку и запятую в цене.

    const normalizedPrice = price
      .trim()
      .replace(',', '.');

    const numericPrice = Number(normalizedPrice);

    if (
      !/^\d+(\.\d{1,2})?$/.test(normalizedPrice) ||
      !Number.isFinite(numericPrice) ||
      numericPrice <= 0 ||
      numericPrice > 9999999999.99
    ) {
      Alert.alert(
        'Ошибка',
        'Введите корректную цену больше нуля. Допускается не более двух знаков после запятой.'
      );
      return;
    }

    // Количество штук в порции должно
    // быть положительным целым числом.

    let pieces: number | undefined;

    if (unit === 'portion') {
      const normalizedPieces =
        piecesPerPortion.trim();

      pieces = Number(normalizedPieces);

      if (
        !/^\d+$/.test(normalizedPieces) ||
        !Number.isInteger(pieces) ||
        pieces <= 0 ||
        pieces > 2147483647
      ) {
        Alert.alert(
          'Ошибка',
          'Укажите целое количество штук в порции больше нуля'
        );
        return;
      }
    }

    Keyboard.dismiss();

    void submitProduct({
      name: normalizedName,
      price: numericPrice,
      unit,
      pieces_per_portion:
        unit === 'portion'
          ? pieces
          : undefined,
    });
  };

  // ==========================================
  // RENDER
  // ==========================================

  return (
    <SafeAreaView
      style={{ flex: 1 }}
      edges={['top']}
    >
      <View style={styles.container}>
        <Text style={styles.title}>
          Новый товар
        </Text>

        {/* НАЗВАНИЕ */}

        <Text style={styles.label}>
          Название
        </Text>

        <TextInput
          style={styles.input}
          placeholder="Например, Red Velvet"
          value={name}
          onChangeText={setName}
          editable={!formDisabled}
        />

        {/* ЦЕНА */}

        <Text style={styles.label}>
          Цена
        </Text>

        <TextInput
          style={styles.input}
          placeholder="Например, 3000"
          value={price}
          onChangeText={setPrice}
          keyboardType="decimal-pad"
          editable={!formDisabled}
        />

        {/* ЕДИНИЦА ИЗМЕРЕНИЯ */}

        <Text style={styles.label}>
          Единица измерения
        </Text>

        <View style={styles.unitRow}>
          <Pressable
            style={[
              styles.unitButton,
              unit === 'piece' &&
                styles.unitButtonActive,
            ]}
            onPress={() => setUnit('piece')}
            disabled={formDisabled}
          >
            <Text
              style={[
                styles.unitText,
                unit === 'piece' &&
                  styles.unitTextActive,
              ]}
            >
              Штука
            </Text>
          </Pressable>

          <Pressable
            style={[
              styles.unitButton,
              unit === 'portion' &&
                styles.unitButtonActive,
            ]}
            onPress={() => setUnit('portion')}
            disabled={formDisabled}
          >
            <Text
              style={[
                styles.unitText,
                unit === 'portion' &&
                  styles.unitTextActive,
              ]}
            >
              Порция
            </Text>
          </Pressable>
        </View>

        {/* КОЛИЧЕСТВО ШТУК В ПОРЦИИ */}

        {unit === 'portion' && (
          <>
            <Text style={styles.label}>
              Штук в порции
            </Text>

            <TextInput
              style={styles.input}
              placeholder="Например, 6"
              value={piecesPerPortion}
              onChangeText={setPiecesPerPortion}
              keyboardType="number-pad"
              editable={!formDisabled}
            />
          </>
        )}

        {/* СОЗДАНИЕ ТОВАРА */}

        <Pressable
          style={[
            styles.button,
            formDisabled &&
              styles.buttonDisabled,
          ]}
          onPress={handleCreateProduct}
          disabled={formDisabled}
        >
          {creating ? (
            <ActivityIndicator
              size="small"
              color="#FFFFFF"
            />
          ) : (
            <Text style={styles.buttonText}>
              {saved
                ? 'Товар создан'
                : 'Создать товар'}
            </Text>
          )}
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

// ==========================================
// STYLES
// ==========================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
  },

  title: {
    fontSize: 30,
    fontWeight: '700',
    marginBottom: 28,
  },

  label: {
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 8,
  },

  input: {
    borderWidth: 1,
    borderColor: '#DDD',
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    marginBottom: 20,
  },

  unitRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 20,
  },

  unitButton: {
    flex: 1,
    padding: 14,
    borderWidth: 1,
    borderColor: '#DDD',
    borderRadius: 12,
    alignItems: 'center',
  },

  unitButtonActive: {
    borderColor: '#208AEF',
    backgroundColor: '#EEF6FF',
  },

  unitText: {
    fontSize: 16,
  },

  unitTextActive: {
    color: '#208AEF',
    fontWeight: '600',
  },

  button: {
    backgroundColor: '#208AEF',
    borderRadius: 12,
    padding: 16,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },

  buttonDisabled: {
    opacity: 0.6,
  },

  buttonText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '600',
  },
});