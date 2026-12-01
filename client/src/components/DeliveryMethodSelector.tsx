import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef } from 'react';

import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { DeliveryType } from '@/types/order';


type Props = {
  value: DeliveryType;
  onChange: (value: DeliveryType) => void;
  disabled?: boolean;
};


const ACCENT_COLOR = '#B83A3A';
const INACTIVE_COLOR = '#F3F3F3';


export default function DeliveryMethodSelector({
  value,
  onChange,
  disabled = false,
}: Props) {
  const getPosition = (type: DeliveryType) => {
    if (type === 'PICKUP') return -1;
    if (type === 'DELIVERY') return 1;

    return 0;
  };

  const animation = useRef(
    new Animated.Value(getPosition(value))
  ).current;


  useEffect(() => {
    const spring = Animated.spring(animation, {
      toValue: getPosition(value),
      stiffness: 170,
      damping: 14,
      mass: 0.8,
      useNativeDriver: true,
    });

    spring.start();

    return () => spring.stop();
  }, [value, animation]);


  const rotation = animation.interpolate({
    inputRange: [-1, 0, 1],
    outputRange: ['-7deg', '0deg', '7deg'],
  });


  const isPickup = value === 'PICKUP';
  const isDelivery = value === 'DELIVERY';
  const isNeutral = value === null;


  return (
    <View
      style={[
        styles.container,
        disabled && styles.disabled,
      ]}
    >
      <Text style={styles.sectionTitle}>
        ПОЛУЧЕНИЕ ЗАКАЗА
      </Text>

      <View style={styles.scaleContainer}>

        {/* Опора весов */}

        <View
          pointerEvents="none"
          style={styles.supportContainer}
        >
          <View style={styles.supportTriangle} />
          <View style={styles.supportBase} />
        </View>


        {/* Подвижная часть весов */}

        <Animated.View
          style={[
            styles.balance,
            {
              transform: [
                { rotate: rotation },
              ],
            },
          ]}
        >
          <View style={styles.beam} />

          <View style={styles.optionsRow}>

            {/* Самовывоз */}

            <Pressable
              disabled={disabled}
              onPress={() => onChange('PICKUP')}
              accessibilityRole="button"
              accessibilityState={{
                selected: isPickup,
                disabled,
              }}
              style={[
                styles.option,
                isPickup && styles.optionActive,
              ]}
            >
              <Ionicons
                name="bag-handle-outline"
                size={21}
                color={
                  isPickup ? '#FFFFFF' : '#888888'
                }
              />

              <Text
                style={[
                  styles.optionText,
                  isPickup && styles.optionTextActive,
                ]}
              >
                Самовывоз
              </Text>
            </Pressable>


            {/* Доставка */}

            <Pressable
              disabled={disabled}
              onPress={() => onChange('DELIVERY')}
              accessibilityRole="button"
              accessibilityState={{
                selected: isDelivery,
                disabled,
              }}
              style={[
                styles.option,
                isDelivery && styles.optionActive,
              ]}
            >
              <Ionicons
                name="car-outline"
                size={22}
                color={
                  isDelivery ? '#FFFFFF' : '#888888'
                }
              />

              <Text
                style={[
                  styles.optionText,
                  isDelivery && styles.optionTextActive,
                ]}
              >
                Доставка
              </Text>
            </Pressable>

          </View>
        </Animated.View>


        {/* Центральная точка — сброс выбора */}

        <Pressable
          disabled={disabled}
          onPress={() => onChange(null)}
          accessibilityRole="button"
          accessibilityLabel="Сбросить способ получения"
          accessibilityState={{
            selected: isNeutral,
            disabled,
          }}
          style={styles.centerButton}
        >
          <View
            style={[
              styles.centerDot,
              isNeutral && styles.centerDotActive,
            ]}
          />
        </Pressable>

      </View>
    </View>
  );
}


const styles = StyleSheet.create({
  container: {
    width: '100%',
  },

  disabled: {
    opacity: 0.5,
  },

  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#888888',
    letterSpacing: 0.7,
    marginBottom: 30,
  },

  scaleContainer: {
    height: 146,
    width: '100%',
    position: 'relative',
    justifyContent: 'center',
  },

  balance: {
    position: 'absolute',
    top: 0,
    left: 8,
    right: 8,
    height: 146,
    zIndex: 2,
  },

  beam: {
    position: 'absolute',
    top: 70.5,
    left: 0,
    right: 0,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#C5C5C5',
  },

  optionsRow: {
    position: 'absolute',
    top: 3,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },

  option: {
    width: '43%',
    height: 62,
    borderRadius: 15,
    backgroundColor: INACTIVE_COLOR,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },

  optionActive: {
    backgroundColor: ACCENT_COLOR,
  },

  optionText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#777777',
  },

  optionTextActive: {
    color: '#FFFFFF',
  },

  supportContainer: {
    position: 'absolute',
    top: 73,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 1,
  },

  supportTriangle: {
    width: 0,
    height: 0,
    borderLeftWidth: 22,
    borderRightWidth: 22,
    borderBottomWidth: 47,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: '#D5D5D5',
  },

  supportBase: {
    width: 56,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#D5D5D5',
  },

  centerButton: {
    position: 'absolute',
    top: 51,
    left: '50%',
    marginLeft: -22,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 3,
  },

  centerDot: {
    width: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: '#999999',
    borderWidth: 3,
    borderColor: '#FFFFFF',
  },

  centerDotActive: {
    backgroundColor: ACCENT_COLOR,
  },
});