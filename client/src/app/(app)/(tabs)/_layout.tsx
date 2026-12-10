import { Tabs, router, usePathname } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  Animated,
  Easing,
  View,
  Pressable,
  StyleSheet,
  Text,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { useEffect, useRef } from 'react';

function FloatingTabBar() {
  const pathname = usePathname();

  const tabs = [
    {
      name: 'Сегодня',
      route: '/',
      icon: 'home-outline' as const,
    },
    {
      name: 'Заказы',
      route: '/orders',
      icon: 'receipt-outline' as const,
    },
    {
      name: 'Календарь',
      route: '/calendar',
      icon: 'calendar-outline' as const,
    },
    {
      name: 'Клиенты',
      route: '/clients',
      icon: 'people-outline' as const,
    },
    {
      name: 'Ещё',
      route: '/more',
      icon: 'ellipsis-horizontal' as const,
    },
  ];

  const isActive = (route: string) => {
    if (route === '/') {
      return pathname === '/' || pathname === '/index';
    }

    return (
      pathname === route ||
      pathname.startsWith(`${route}/`)
    );
  };

  const handlePress = (route: string) => {
    if (!isActive(route)) {
      router.replace(route as any);
    }
  };

  return (
    <View style={styles.bar}>
      {tabs.map((tab) => {
        const active = isActive(tab.route);

        return (
          <Pressable
            key={tab.name}
            onPress={() => handlePress(tab.route)}
            accessibilityRole="tab"
            accessibilityLabel={tab.name}
            accessibilityState={{ selected: active }}
            style={({ pressed }) => [
              styles.tab,
              pressed && styles.pressed,
            ]}
          >
            <View
  style={[
    styles.tabIndicator,
    active && styles.activeIndicator,
  ]}
/>
            <Ionicons
              name={tab.icon}
              size={24}
              color={
                active ? '#B83A3A' : '#888888'
              }
            />

            <Text
              numberOfLines={1}
              style={[
                styles.label,
                active && styles.activeLabel,
              ]}
            >
              {tab.name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function TabsLayout() {
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  const opacity = useRef(
    new Animated.Value(1)
  ).current;

  const translateY = useRef(
    new Animated.Value(0)
  ).current;

  useEffect(() => {
    opacity.setValue(0);
    translateY.setValue(4);

    const animation = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 500,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),

      Animated.timing(translateY, {
        toValue: 0,
        duration: 500,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);

    animation.start();

    return () => animation.stop();
  }, [pathname, opacity, translateY]);

  return (
    <SafeAreaView
      style={styles.safeArea}
      edges={['top']}
    >
      <View style={styles.container}>
        <Animated.View
          style={[
            styles.tabsContainer,
            {
              opacity,
              transform: [{ translateY }],
            },
          ]}
        >
          <Tabs
            screenOptions={{
              headerShown: false,
              tabBarStyle: {
                display: 'none',
              },
            }}
          >
            <Tabs.Screen name="index" />
            <Tabs.Screen name="orders" />
            <Tabs.Screen name="calendar" />
            <Tabs.Screen name="clients" />
            <Tabs.Screen name="more" />
          </Tabs>
        </Animated.View>

        <View
          style={[
            styles.bottomArea,
            {
              paddingBottom: insets.bottom,
            },
          ]}
        >
          <FloatingTabBar />
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  tabsContainer: {
    flex: 1,
  },

  bottomArea: {
  backgroundColor: '#FFFFFF',
},

bar: {
  width: '100%',
  height: 62,

  paddingHorizontal: 8,

  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',

  backgroundColor: '#FFFFFF',

  borderTopWidth: 1,
  borderTopColor: '#EEEEEE',
},

tab: {
  flex: 1,
  height: '100%',

  alignItems: 'center',
  justifyContent: 'center',

  paddingTop: 5,
  gap: 5,
},

tabIndicator: {
  position: 'absolute',
  top: -1,

  width: 28,
  height: 3,

  borderBottomLeftRadius: 3,
  borderBottomRightRadius: 3,

  backgroundColor: 'transparent',
},

activeIndicator: {
  backgroundColor: '#B83A3A',
},

  label: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '500',
    color: '#888888',
  },

  activeLabel: {
    color: '#B83A3A',
    fontWeight: '600',
  },

  pressed: {
    opacity: 0.6,
  },
});