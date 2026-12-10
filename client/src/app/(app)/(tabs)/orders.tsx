import { Ionicons } from '@expo/vector-icons';
import {
  router,
  useFocusEffect,
  useLocalSearchParams,
} from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useAuth } from '@/context/AuthContext';
import { getOrders } from '@/services/ordersService';
import { Order } from '@/types/order';

type OrderTab = 'accepted' | 'drafts' | 'completed' | 'cancelled';
type ListOrder = Order & {
  is_overdue?: boolean;
  has_debt?: boolean;
  remaining_amount?: string | number;
  retained_amount?: string | number;
  payment_status?: string;
  client_phone?: string | null;
};

function localDate(value: string | null | undefined) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => parts.find(p => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function formatMoney(value: string | number) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) : String(value);
}


function formatOrderDate(
  dateString: string | null | undefined
) {
  if (!dateString) {
    return '';
  }

  const match = localDate(dateString).match(
    /^(\d{4})-(\d{2})-(\d{2})/
  );

  if (match) {
    const [, year, month, day] = match;

    const months = ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июня', 'июля', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
    const currentYear = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Almaty', year: 'numeric' }).format(new Date());
    return `${Number(day)} ${months[Number(month) - 1]}${year === currentYear ? '' : ` ${year}`}`;
  }

  const date = new Date(dateString);

  if (Number.isNaN(date.getTime())) {
    return dateString;
  }

  return date.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatOrderTime(
  timeString: string | null | undefined
) {
  if (!timeString) {
    return '';
  }

  const match = timeString.match(
    /^(\d{1,2}):(\d{2})/
  );

  if (match) {
    const hour = match[1].padStart(2, '0');
    const minute = match[2];

    return `${hour}:${minute}`;
  }

  return timeString;
}

function getOrderTimestamp(order: Order) {
  const date = localDate(order.order_date);
  if (!date) return null;
  return Date.parse(`${date}T${order.order_time?.slice(0, 5) || '23:59'}:00Z`);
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

export default function Orders() {
  const { token } = useAuth();

  const { from } = useLocalSearchParams<{
    from?: string;
  }>();

  const showBack = from === 'today';

  const [orders, setOrders] = useState<ListOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] =
    useState<OrderTab>('accepted');

  const [sortAscending, setSortAscending] =
    useState(true);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoadError('');
      if (!token) {
        setOrders([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }
      void getOrders(token).then(data => {
        if (active) setOrders(data);
      }).catch(error => {
        if (active) setLoadError(error instanceof Error ? error.message : 'Не удалось загрузить заказы');
      }).finally(() => {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      });
      return () => { active = false; };
    }, [token, reloadKey])
  );

  const refresh = () => {
    setRefreshing(true);
    setReloadKey(value => value + 1);
  };

  const filteredOrders = useMemo(() => {
    let result = orders;

    if (activeTab === 'accepted') {
      result = result.filter(
        (order) =>
          order.status === 'ACCEPTED' ||
          order.status === 'IN_PROGRESS' ||
          order.status === 'AWAITING_PICKUP'
      );
    }

    if (activeTab === 'drafts') {
      result = result.filter(
        (order) => order.status === 'DRAFT'
      );
    }

    if (activeTab === 'completed') {
      result = result.filter(
        (order) => order.status === 'COMPLETED'
      );
    }

    if (activeTab === 'cancelled') {
      result = result.filter(order => order.status === 'CANCELLED');
    }

    const searchValue =
      search.trim().toLowerCase();

    if (searchValue) {
      result = result.filter(order => (order.client_name?.toLowerCase() || '').includes(searchValue));
    }

    result = [...result].sort((a, b) => {
      const dateA = getOrderTimestamp(a);
      const dateB = getOrderTimestamp(b);

      if (dateA === null || dateB === null) {
        if (dateA === null && dateB === null) return b.created_at.localeCompare(a.created_at);
        return dateA === null ? 1 : -1;
      }
      const dayA = localDate(a.order_date);
      const dayB = localDate(b.order_date);
      if (dayA === dayB && !!a.order_time !== !!b.order_time) return a.order_time ? -1 : 1;
      return (sortAscending ? dateA - dateB : dateB - dateA) || a.id.localeCompare(b.id);
    });

    return result;
  }, [
    orders,
    activeTab,
    search,
    sortAscending,
  ]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={
        styles.contentContainer
      }
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      <View style={showBack ? styles.todayHeader : styles.header}>
      {showBack ? (
        <Pressable
          onPress={() => router.back()}
          hitSlop={8}
          style={styles.todayBackButton}
        >
          <Text style={styles.todayBackButtonText}>
            ←
          </Text>
        </Pressable>
      ) : null}

      <View
        style={
          showBack
            ? styles.todayHeaderText
            : styles.headerLeft
        }
      >
        <Text
          style={
            showBack
              ? styles.todayTitle
              : styles.title
          }
        >
          Заказы
        </Text>

        <Text
          style={
            showBack
              ? styles.todayCount
              : styles.count
          }
        >
          Заказов: {orders.length}
        </Text>
      </View>

      <Pressable
        style={styles.addButton}
        onPress={() => router.push('/new-order')}
        hitSlop={8}
      >
        <Text style={styles.addButtonText}>
          +
        </Text>
      </Pressable>
    </View>

      <TextInput
        style={styles.searchInput}
        placeholder="Поиск по клиенту"
        placeholderTextColor="#999"
        value={search}
        onChangeText={setSearch}
      />

      <View style={styles.tabs}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabList}>
          {([
            ['accepted', 'Принятые'], ['drafts', 'Черновики'],
            ['completed', 'Завершённые'], ['cancelled', 'Отменённые'],
          ] as const).map(([key, label]) => (
            <Pressable key={key} style={[styles.tab, activeTab === key && styles.tabActive]} onPress={() => setActiveTab(key)}>
              <Text style={[styles.tabText, activeTab === key && styles.tabTextActive]}>{label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <Pressable
          style={styles.sortButton}
          onPress={() =>
            setSortAscending((value) => !value)
          }
          hitSlop={8}
        >
          <Text style={styles.sortIcon}>
            {sortAscending ? '↑' : '↓'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.list}>
        {loadError ? (
          <View style={styles.errorCard}>
            <Text style={styles.emptyTitle}>Не удалось обновить заказы</Text>
            <Text style={styles.emptyText}>{loadError}</Text>
            <Pressable onPress={refresh} disabled={refreshing} style={styles.retryButton}><Text style={styles.retryText}>Повторить</Text></Pressable>
          </View>
        ) : null}
        {filteredOrders.length === 0 ? (!loadError && (
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>
              Заказов нет
            </Text>

            <Text style={styles.emptyText}>
              {search.trim() ? 'Попробуйте изменить запрос' : 'В этом разделе пока нет заказов'}
            </Text>
          </View>
        )) : (
          filteredOrders.map((order) => {
            const formattedDate = formatOrderDate(order.order_date);
            const formattedTime = formatOrderTime(order.order_time);
            const dateLabel = [formattedDate, formattedTime].filter(Boolean).join(' · ') || 'Без даты';
            const overdue = order.is_overdue === true && activeTab === 'accepted';
            const financial = order.status !== 'DRAFT' && order.status !== 'CANCELLED';
            const paid = order.payment_status === 'PAID';
            const total = Number(order.total);
            const remaining = Number(order.remaining_amount);
            const known = paid || (order.remaining_amount != null && Number.isFinite(remaining));
            const fraction = paid ? 1 : total > 0 && known ? Math.max(0, Math.min(1, (total - remaining) / total)) : 0;
            const percent = paid ? 100 : Math.min(99, Math.round(fraction * 100));
            const retained = Number(order.retained_amount || 0);
            const paymentLabel = paid ? '✓ Оплачен' : known ? `Ост. ${formatMoney(remaining)} ₸` : 'Оплата не указана';
            const palette = paid
              ? { background: '#EAF1EB', track: '#D5E3D7', fill: '#67947B', text: '#397B54' }
              : fraction > 0
                ? { background: '#F3EFE5', track: '#E3DAC5', fill: '#B5A075', text: '#777777' }
                : { background: '#F0F0F0', track: '#DDDDDD', fill: '#999999', text: '#777777' };

            return (
              <Pressable
                key={order.id}
                style={styles.orderCard}
                onPress={() =>
                  router.push({
                    pathname: '/order-details',
                    params: {
                      id: order.id,
                    },
                  })
                }
              >
                <View style={styles.cardBody}>
                  <View style={styles.cardHeader}>
                    <Text style={styles.clientName} numberOfLines={1}>{order.client_name || 'Без клиента'}</Text>
                    <Text style={styles.statusText} numberOfLines={1}>{getStatusLabel(order.status)}</Text>
                  </View>
                  <View style={styles.cardHeader}>
                    <View style={styles.dateRow}>
                      <Ionicons name="time-outline" size={14} color={overdue ? '#B83A3A' : '#999999'} />
                      <Text style={[styles.date, overdue && styles.overdue]} numberOfLines={1}>{dateLabel}</Text>
                    </View>
                    <Text style={styles.total} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{formatMoney(order.total)} ₸</Text>
                  </View>
                </View>
                {financial ? (
                  <View style={[styles.paymentFooter, { backgroundColor: palette.background }]}>
                    {known && <>
                      <Text style={[styles.percent, { color: palette.text }]}>{percent}%</Text>
                      <View style={[styles.progressTrack, { backgroundColor: palette.track }]}>
                        <View style={[styles.progressFill, { backgroundColor: palette.fill, width: `${fraction * 100}%` as `${number}%` }]} />
                      </View>
                    </>}
                    <Text style={[styles.paymentText, { color: palette.text }, !known && { flex: 1 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{paymentLabel}</Text>
                  </View>
                ) : order.status === 'CANCELLED' && retained > 0 ? (
                  <View style={[styles.paymentFooter, { backgroundColor: '#F0F0F0' }]}>
                    <Text style={styles.retainedText}>Удержано: {formatMoney(retained)} ₸</Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  overdue: { color: '#B83A3A' },
  paid: { color: '#397B54' },
  errorCard: { backgroundColor: '#F7F7F7', borderRadius: 16, padding: 16, marginTop: 12, alignItems: 'center' },
  retryButton: { backgroundColor: '#111111', borderRadius: 10, padding: 12, marginTop: 12 },
  retryText: { color: '#FFFFFF', fontWeight: '600' },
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

  // ==========================================
  // HEADER ЧЕРЕЗ TODAY
  // ==========================================

  todayHeader: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  todayBackButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },

  todayBackButtonText: {
    fontSize: 20,
    lineHeight: 30,
    color: '#111111',
  },

  todayHeaderText: {
    flex: 1,
    alignItems: 'center',
  },

  todayTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#111111',
  },

  todayCount: {
    marginTop: 5,
    fontSize: 15,
    color: '#777777',
    textAlign: 'center',
  },

  // ==========================================
  // ОБЫЧНЫЙ HEADER ЧЕРЕЗ TAB
  // ==========================================

  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  headerLeft: {
    flexDirection: 'column',
    alignItems: 'flex-start',
  },

  title: {
    fontSize: 32,
    fontWeight: '700',
    color: '#111111',
  },

  count: {
    marginTop: 8,
    fontSize: 14,
    color: '#777777',
  },

  addButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#111111',
    justifyContent: 'center',
    alignItems: 'center',
  },

  addButtonText: {
    color: '#FFFFFF',
    fontSize: 28,
    lineHeight: 30,
    fontWeight: '300',
  },

  // ==========================================
  // SEARCH
  // ==========================================

  searchInput: {
    marginTop: 24,
    height: 48,
    paddingHorizontal: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
    fontSize: 15,
    color: '#111111',
  },

  // ==========================================
  // TABS
  // ==========================================

  tabs: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#EEEEEE',
  },

  tabList: { gap: 4 },
  tab: {
    paddingHorizontal: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },

  tabActive: {
    borderBottomWidth: 2,
    borderBottomColor: '#111111',
  },

  tabText: {
    fontSize: 14,
    color: '#777777',
  },

  tabTextActive: {
    color: '#111111',
    fontWeight: '600',
  },

  sortButton: {
    width: 32,
    height: 32,
    marginLeft: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },

  sortIcon: {
    fontSize: 20,
    fontWeight: '600',
    color: '#111111',
  },

  // ==========================================
  // LIST
  // ==========================================

  list: {
    marginTop: 8,
  },

  orderCard: {
    marginTop: 12, borderRadius: 16, backgroundColor: '#F8F8F8', overflow: 'hidden',
  },
  cardBody: { padding: 12, gap: 4 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 24 },
  clientName: { flex: 1, fontSize: 18, fontWeight: '600', color: '#111111' },
  statusText: { fontSize: 12, color: '#888888', flexShrink: 0 },
  total: { fontSize: 19, fontWeight: '600', color: '#111111', flexShrink: 1, fontVariant: ['tabular-nums'] },
  dateRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
  date: { fontSize: 12, color: '#888888', flexShrink: 1 },
  paymentFooter: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  percent: { width: 40, flexShrink: 0,fontSize: 12, fontWeight: '400', fontVariant: ['tabular-nums'] },
  progressTrack: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: 4, borderRadius: 2 },
  paymentText: { width: 110, fontSize: 12, textAlign: 'right', fontVariant: ['tabular-nums'] },
  retainedText: { fontSize: 12, color: '#777777', flex: 1, textAlign: 'right' },

  emptyState: {
    paddingVertical: 60,
    alignItems: 'center',
  },

  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#111111',
  },

  emptyText: {
    marginTop: 8,
    fontSize: 14,
    color: '#888888',
  },
});