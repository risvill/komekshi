import DateTimePicker from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/context/AuthContext';
import { getFinancialAnalytics } from '@/services/analyticsService';
import { getOrders } from '@/services/ordersService';

type Period = 'week' | 'month' | 'year' | 'custom';
type ChartMode = 'net' | 'received' | 'refunded';
type Range = { start: string; end: string };

type Money = number | string;

type Summary = {
  total_income: Money;
  received_amount: Money;
  refunded_amount: Money;
  payments_count: number;
  refunds_count: number;
  average_daily_income: Money;
};

type Dynamics = {
  date: string;
  total_income: Money;
  received_amount: Money;
  refunded_amount: Money;
  payments_count: number;
  refunds_count: number;
};

type Account = {
  account_id: string;
  name: string;
  type: string;
  is_active: boolean;
  total_income: Money;
  received_amount: Money;
  refunded_amount: Money;
  payments_count: number;
  refunds_count: number;
};

type Analytics = {
  summary: Summary;
  previous_period: Summary;
  growth: {
    total_income: number | null;
    payments_count: number | null;
    average_daily_income: number | null;
  };
  dynamics: Dynamics[];
  accounts: Account[];
  outstanding: {
    total_outstanding: Money;
    unpaid_orders_count: number;
    completed_orders_debt: Money;
    active_orders_outstanding: Money;
    completed_debt_orders_count: number;
  };
  best_day: {
    date: string;
    total_income: Money;
  } | null;
  best_month: {
    month: string;
    total_income: Money;
  } | null;
  expected_monthly?: {
    month: string;
    net_income: Money;
    expected_amount: Money;
    expected_total: Money;
    previous_months_debt: Money;
  };
};

type DebtOrder = {
  id: string;
  status: string;
  client_name?: string | null;
  order_date?: string | null;
  remaining_amount?: Money;
  total: Money;
  paid_amount?: Money;
};

const COLORS = {
  black: '#222222',
  white: '#FFFFFF',
  gray: '#888888',
  lightGray: '#F5F5F5',
  border: '#EAEAEA',
  red: '#B83A3A',
  blue: '#527DA8',
  lightBlue: '#EDF3F9',
  green: '#397B54',
};

const ACCOUNT_COLORS = [
  '#B83A3A',
  '#527DA8',
  '#333333',
  '#A4ABB5',
  '#C99B79',
  '#7B8C85',
];

const MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

const ACTIVE_STATUSES = [
  'ACCEPTED',
  'IN_PROGRESS',
  'AWAITING_PICKUP',
];

function number(value: unknown): number {
  const result = Number(value ?? 0);
  return Number.isFinite(result) ? result : 0;
}

function formatMoney(value: unknown) {
  return `${number(value).toLocaleString('ru-RU', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })} ₸`;
}

function formatDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

function todayInKazakhstan() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Almaty',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const get = (type: string) =>
    parts.find(part => part.type === type)?.value;

  return `${get('year')}-${get('month')}-${get('day')}`;
}

function parseDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function displayDate(value: string) {
  return value.slice(0, 10).split('-').reverse().join('.');
}

function displayMonth(value: string) {
  const [year, month] = value.split('-');
  return `${MONTHS[Number(month) - 1]} ${year}`;
}

function dayCount(range: Range) {
  return Math.round(
    (Date.parse(range.end) - Date.parse(range.start)) / 86400000
  ) + 1;
}

function shiftRange(range: Range, direction: number): Range {
  const days = dayCount(range);
  const start = parseDate(range.start);
  const end = parseDate(range.end);

  start.setDate(start.getDate() + days * direction);
  end.setDate(end.getDate() + days * direction);

  return {
    start: formatDate(start),
    end: formatDate(end),
  };
}

function getPeriodRange(
  period: Exclude<Period, 'custom'>,
  offset: number
): Range {
  const today = todayInKazakhstan();
  const now = parseDate(today);

  let start = new Date(now);
  let end = new Date(now);

  if (period === 'week') {
    const weekday = (now.getDay() + 6) % 7;

    start.setDate(now.getDate() - weekday + offset * 7);

    end = new Date(start);
    end.setDate(start.getDate() + 6);
  }

  if (period === 'month') {
    start = new Date(
      now.getFullYear(),
      now.getMonth() + offset,
      1,
      12
    );

    end = new Date(
      now.getFullYear(),
      now.getMonth() + offset + 1,
      0,
      12
    );
  }

  if (period === 'year') {
    start = new Date(now.getFullYear() + offset, 0, 1, 12);
    end = new Date(now.getFullYear() + offset, 11, 31, 12);
  }

  return {
    start: formatDate(start),
    end: formatDate(end) > today ? today : formatDate(end),
  };
}

function GrowthLabel({
  value,
  dark = false,
}: {
  value: number | null | undefined;
  dark?: boolean;
}) {
  if (value == null || !Number.isFinite(Number(value))) {
    return (
      <Text style={[
        styles.growthText,
        { color: dark ? '#AAAAAA' : COLORS.gray },
      ]}>
        Нет данных для сравнения
      </Text>
    );
  }

  const color =
    value > 0
      ? dark ? '#9ED6AD' : COLORS.green
      : value < 0
        ? dark ? '#F2A3A3' : COLORS.red
        : dark ? '#AAAAAA' : COLORS.gray;

  return (
    <View style={styles.growthRow}>
      <Ionicons
        name={
          value > 0
            ? 'trending-up'
            : value < 0
              ? 'trending-down'
              : 'remove'
        }
        size={17}
        color={color}
      />

      <Text style={[styles.growthText, { color }]}>
        {value > 0 ? '+' : ''}
        {number(value).toLocaleString('ru-RU', {
          maximumFractionDigits: 1,
        })}%
      </Text>
    </View>
  );
}

function DetailRow({
  label,
  value,
  dark = false,
  red = false,
}: {
  label: string;
  value: string;
  dark?: boolean;
  red?: boolean;
}) {
  return (
    <View style={styles.detailRow}>
      <Text style={[
        styles.detailLabel,
        dark && { color: '#BBBBBB' },
      ]}>
        {label}
      </Text>

      <Text style={[
        styles.detailValue,
        dark && { color: COLORS.white },
        red && { color: dark ? '#F2A3A3' : COLORS.red },
      ]}>
        {value}
      </Text>
    </View>
  );
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>

      {!!subtitle && (
        <Text style={styles.sectionSubtitle}>{subtitle}</Text>
      )}

      {children}
    </View>
  );
}

export default function FinancialAnalyticsScreen() {
  const { token } = useAuth();

  const [period, setPeriod] = useState<Period>('month');
  const [offset, setOffset] = useState(0);

  const [customRange, setCustomRange] = useState<Range>(
    () => getPeriodRange('month', 0)
  );

  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [chartMode, setChartMode] = useState<ChartMode>('net');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const [dateModal, setDateModal] = useState(false);
  const [activeDate, setActiveDate] = useState<'start' | 'end'>('start');
  const [draftStart, setDraftStart] = useState('');
  const [draftEnd, setDraftEnd] = useState('');
  const [dateError, setDateError] = useState('');

  const [debtMode, setDebtMode] =
    useState<'active' | 'completed' | null>(null);

  const [debtOrders, setDebtOrders] = useState<DebtOrder[]>([]);
  const [debtLoading, setDebtLoading] = useState(false);
  const [debtError, setDebtError] = useState('');

  const today = todayInKazakhstan();

  const range =
    period === 'custom'
      ? customRange
      : getPeriodRange(period, offset);

  const canGoNext =
    period === 'custom'
      ? shiftRange(customRange, 1).end <= today
      : offset < 0;

  useFocusEffect(
    useCallback(() => {
      if (!token) {
        setData(null);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      let active = true;

      const load = async () => {
        try {
          setError('');

          const result = await getFinancialAnalytics(
            token,
            range.start,
            range.end
          );

          if (active) {
            setData(result as unknown as Analytics);
          }
        } catch (err) {
          if (active) {
            setError(
              err instanceof Error
                ? err.message
                : 'Не удалось загрузить финансовую аналитику'
            );
          }
        } finally {
          if (active) {
            setLoading(false);
            setRefreshing(false);
          }
        }
      };

      load();

      return () => {
        active = false;
      };
    }, [token, range.start, range.end, reloadKey])
  );

  const handleRefresh = () => {
    setRefreshing(true);
    setReloadKey(value => value + 1);
  };

  const prepareRange = (next: Range) => {
    if (next.start !== range.start || next.end !== range.end) {
      setLoading(true);
      setData(null);
      setError('');
    }

    setSelectedDate(null);
  };

  const openDates = () => {
    setDraftStart(range.start);
    setDraftEnd(range.end);
    setActiveDate('start');
    setDateError('');
    setDateModal(true);
  };

  const applyDates = () => {
    if (
      !draftStart ||
      !draftEnd ||
      draftStart > draftEnd ||
      draftEnd > today
    ) {
      setDateError('Выберите корректный диапазон дат');
      return;
    }

    const next = {
      start: draftStart,
      end: draftEnd,
    };

    if (dayCount(next) > 3660) {
      setDateError('Выберите период не более 10 лет');
      return;
    }

    prepareRange(next);
    setCustomRange(next);
    setPeriod('custom');
    setOffset(0);
    setDateModal(false);
  };

  const changePeriod = (value: Period) => {
    if (value === 'custom') {
      openDates();
      return;
    }

    prepareRange(getPeriodRange(value, 0));
    setPeriod(value);
    setOffset(0);
  };

  const changeOffset = (direction: number) => {
    if (period === 'custom') {
      const next = shiftRange(customRange, direction);

      if (next.end > today) return;

      prepareRange(next);
      setCustomRange(next);
      return;
    }

    const nextOffset = offset + direction;

    if (nextOffset > 0) return;

    prepareRange(getPeriodRange(period, nextOffset));
    setOffset(nextOffset);
  };

  const loadDebtOrders = async (
    mode: 'active' | 'completed'
  ) => {
    if (!token || debtLoading) return;

    setDebtMode(mode);
    setDebtLoading(true);
    setDebtError('');
    setDebtOrders([]);

    try {
      const result = await getOrders(token);

      const orders = (result as unknown as DebtOrder[])
        .filter(order => {
          const matches =
            mode === 'completed'
              ? order.status === 'COMPLETED'
              : ACTIVE_STATUSES.includes(order.status);

          return matches && number(order.remaining_amount) > 0;
        })
        .sort((a, b) =>
          number(b.remaining_amount) -
          number(a.remaining_amount)
        );

      setDebtOrders(orders);
    } catch (err) {
      setDebtError(
        err instanceof Error
          ? err.message
          : 'Не удалось загрузить заказы'
      );
    } finally {
      setDebtLoading(false);
    }
  };

  const grouping =
    period === 'year' || dayCount(range) > 90
      ? 'month'
      : dayCount(range) > 31
        ? 'week'
        : 'day';

  const grouped: Record<string, {
    date: string;
    end: string;
    net: number;
    received: number;
    refunded: number;
    payments: number;
    refunds: number;
  }> = {};

  for (const item of data?.dynamics || []) {
    const date = item.date.slice(0, 10);
    const monday = parseDate(date);

    monday.setDate(
      monday.getDate() - (monday.getDay() + 6) % 7
    );

    const key =
      grouping === 'month'
        ? date.slice(0, 7)
        : grouping === 'week'
          ? formatDate(monday)
          : date;

    if (!grouped[key]) {
      grouped[key] = {
        date,
        end: date,
        net: 0,
        received: 0,
        refunded: 0,
        payments: 0,
        refunds: 0,
      };
    }

    grouped[key].end = date;
    grouped[key].net += number(item.total_income);
    grouped[key].received += number(item.received_amount);
    grouped[key].refunded += number(item.refunded_amount);
    grouped[key].payments += number(item.payments_count);
    grouped[key].refunds += number(item.refunds_count);
  }

  const dynamics = Object.values(grouped).sort(
    (a, b) => a.date.localeCompare(b.date)
  );

  const selected =
    dynamics.find(item => item.date === selectedDate) ||
    [...dynamics].reverse().find(item => item[chartMode] !== 0) ||
    dynamics[dynamics.length - 1];

  const maximum = Math.max(
    0,
    ...dynamics.map(item => item[chartMode])
  );

  const minimum = Math.min(
    0,
    ...dynamics.map(item => item[chartMode])
  );

  const chartSpan = maximum - minimum || 1;
  const chartHeight = 140;

  const zeroPosition =
    maximum / chartSpan * chartHeight;

  const grossAccounts = (data?.accounts || []).reduce(
    (sum, account) => sum + number(account.received_amount),
    0
  );

  const outstanding = data?.outstanding;
  const totalOutstanding = number(outstanding?.total_outstanding);

  const activeOutstanding = number(
    outstanding?.active_orders_outstanding
  );

  const completedDebt = number(
    outstanding?.completed_orders_debt
  );

  const completedCount = number(
    outstanding?.completed_debt_orders_count
  );

  const activeCount = Math.max(
    0,
    number(outstanding?.unpaid_orders_count) - completedCount
  );

  const expectedMonthly = data?.expected_monthly;
  const monthNames = [
    'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
    'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь',
  ];
  const monthGenitive = [
    'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
  ];
  const monthIndex = Number(today.slice(5, 7)) - 1;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={COLORS.red}
          />
        }
      >
        <Pressable
          style={styles.backButton}
          onPress={() => router.back()}
          hitSlop={12}
        >
          <Ionicons
            name="chevron-back"
            size={25}
            color="#555555"
          />
        </Pressable>

        <Text style={styles.title}>
          Финансовая аналитика
        </Text>

        <Text style={styles.subtitle}>
          Оплаты, возвраты и ожидаемые поступления
        </Text>

        <View style={styles.periodSelector}>
          {([
            ['week', 'Неделя'],
            ['month', 'Месяц'],
            ['year', 'Год'],
            ['custom', 'Период'],
          ] as const).map(([value, label]) => (
            <Pressable
              key={value}
              onPress={() => changePeriod(value)}
              style={[
                styles.periodButton,
                period === value && styles.selectedButton,
              ]}
            >
              <Text style={[
                styles.periodText,
                period === value && styles.selectedText,
              ]}>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.dateNavigation}>
          <Pressable
            style={styles.dateArrow}
            onPress={() => changeOffset(-1)}
          >
            <Ionicons
              name="chevron-back"
              size={20}
              color={COLORS.black}
            />
          </Pressable>

          <Pressable style={styles.dateLabel} onPress={openDates}>
            <Ionicons
              name="calendar-outline"
              size={17}
              color={COLORS.gray}
            />

            <Text style={styles.dateText}>
              {displayDate(range.start)}
              {' — '}
              {displayDate(range.end)}
            </Text>
          </Pressable>

          <Pressable
            style={styles.dateArrow}
            disabled={!canGoNext}
            onPress={() => changeOffset(1)}
          >
            <Ionicons
              name="chevron-forward"
              size={20}
              color={canGoNext ? COLORS.black : '#D5D5D5'}
            />
          </Pressable>
        </View>

        {loading ? (
          <View style={styles.emptyContainer}>
            <ActivityIndicator
              size="large"
              color={COLORS.red}
            />
          </View>
        ) : error ? (
          <View style={styles.emptyContainer}>
            <Ionicons
              name="alert-circle-outline"
              size={35}
              color={COLORS.gray}
            />

            <Text style={styles.emptyText}>{error}</Text>

            <Pressable onPress={handleRefresh}>
              <Text style={styles.link}>
                Попробовать снова
              </Text>
            </Pressable>
          </View>
        ) : data ? (
          <>
            {/* Основная финансовая карточка */}

            <View style={styles.mainCard}>
              <View style={styles.betweenRow}>
                <Text style={styles.mainLabel}>
                  Чистые поступления
                </Text>

                <Ionicons
                  name="wallet-outline"
                  size={24}
                  color="#BBBBBB"
                />
              </View>

              <Text
                style={styles.mainValue}
                adjustsFontSizeToFit
                numberOfLines={1}
              >
                {formatMoney(data.summary.total_income)}
              </Text>

              <GrowthLabel
                value={data.growth.total_income}
                dark
              />

              <Text style={styles.mainHint}>
                К предыдущему периоду той же длительности
              </Text>

              <View style={styles.darkDivider} />

              <View style={styles.metricsRow}>
                <View style={styles.flex}>
                  <Text style={styles.mainLabel}>
                    Получено
                  </Text>

                  <Text style={styles.mainSmallValue}>
                    {formatMoney(data.summary.received_amount)}
                  </Text>
                </View>

                <View style={styles.flex}>
                  <Text style={styles.mainLabel}>
                    Возвращено
                  </Text>

                  <Text style={[
                    styles.mainSmallValue,
                    { color: '#F2A3A3' },
                  ]}>
                    {formatMoney(data.summary.refunded_amount)}
                  </Text>
                </View>
              </View>

              <View style={styles.darkDivider} />

              <DetailRow
                label="Предыдущий период"
                value={formatMoney(
                  data.previous_period.total_income
                )}
                dark
              />

              <DetailRow
                label="Разница"
                value={
                  (
                    number(data.summary.total_income) -
                    number(data.previous_period.total_income) > 0
                      ? '+'
                      : ''
                  ) +
                  formatMoney(
                    number(data.summary.total_income) -
                    number(data.previous_period.total_income)
                  )
                }
                dark
              />
            </View>

            {/* Дополнительные показатели */}

            <View style={styles.metricsRow}>
              <View style={styles.metricCard}>
                <Ionicons
                  name="trending-up-outline"
                  size={24}
                  color={COLORS.blue}
                />

                <Text style={styles.metricLabel}>
                  В среднем за день
                </Text>

                <Text
                  style={styles.metricValue}
                  adjustsFontSizeToFit
                  numberOfLines={1}
                >
                  {formatMoney(data.summary.average_daily_income)}
                </Text>

                <GrowthLabel
                  value={data.growth.average_daily_income}
                />
              </View>

              <View style={styles.metricCard}>
                <Ionicons
                  name="card-outline"
                  size={24}
                  color={COLORS.red}
                />

                <Text style={styles.metricLabel}>
                  Количество оплат
                </Text>

                <Text style={styles.metricValue}>
                  {data.summary.payments_count}
                </Text>

                <GrowthLabel value={data.growth.payments_count} />

                <Text style={styles.smallText}>
                  Возвратов: {data.summary.refunds_count}
                </Text>
              </View>
            </View>

            {/* Динамика поступлений */}

            <Section
              title="Динамика поступлений"
              subtitle="Фактические операции за выбранный период"
            >
              <View style={styles.chartSelector}>
                {([
                  ['net', 'Чистые'],
                  ['received', 'Оплаты'],
                  ['refunded', 'Возвраты'],
                ] as const).map(([value, label]) => (
                  <Pressable
                    key={value}
                    onPress={() => setChartMode(value)}
                    style={[
                      styles.chartButton,
                      chartMode === value && styles.selectedButton,
                    ]}
                  >
                    <Text style={[
                      styles.periodText,
                      chartMode === value && styles.selectedText,
                    ]}>
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.card}>
                {selected && (
                  <View style={styles.selectionInfo}>
                    <Text style={styles.rowTitle}>
                      {grouping === 'month'
                        ? displayMonth(selected.date.slice(0, 7))
                        : displayDate(selected.date)}

                      {grouping === 'week' &&
                        selected.end !== selected.date
                        ? ` — ${displayDate(selected.end)}`
                        : ''}
                    </Text>

                    <Text style={[
                      styles.chartValue,
                      (chartMode === 'refunded' ||
                        selected[chartMode] < 0) &&
                        { color: COLORS.red },
                    ]}>
                      {formatMoney(selected[chartMode])}
                    </Text>

                    <Text style={styles.smallText}>
                      Оплат: {selected.payments}
                      {' · '}
                      Возвратов: {selected.refunds}
                    </Text>
                  </View>
                )}

                {dynamics.length === 0 ? (
                  <Text style={styles.emptyText}>
                    Нет данных за выбранный период
                  </Text>
                ) : (
                  <>
                    <Text style={styles.smallText}>
                      {formatMoney(maximum)}
                    </Text>

                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator
                      key={`${range.start}-${range.end}-${grouping}`}
                      contentContainerStyle={styles.chartContent}
                    >
                      {dynamics.map(item => {
                        const value = item[chartMode];

                        const height =
                          Math.abs(value) /
                          chartSpan *
                          chartHeight;

                        const top =
                          value >= 0
                            ? zeroPosition - height
                            : zeroPosition;

                        const isSelected =
                          selected?.date === item.date;

                        const color =
                          chartMode === 'refunded' || value < 0
                            ? COLORS.red
                            : isSelected
                              ? COLORS.blue
                              : '#BFC5CD';

                        return (
                          <Pressable
                            key={item.date}
                            onPress={() => setSelectedDate(item.date)}
                            style={[
                              styles.chartColumn,
                              {
                                width:
                                  dynamics.length <= 7 ? 40 : 28,
                              },
                            ]}
                          >
                            <View style={[
                              styles.chartTrack,
                              isSelected && {
                                backgroundColor: '#E4EDF6',
                              },
                            ]}>
                              <View style={[
                                styles.zeroLine,
                                {
                                  top: Math.min(
                                    chartHeight - 1,
                                    zeroPosition
                                  ),
                                },
                              ]} />

                              {value !== 0 && (
                                <View style={[
                                  styles.chartBar,
                                  {
                                    top,
                                    height,
                                    backgroundColor: color,
                                  },
                                ]} />
                              )}
                            </View>

                            <Text style={styles.chartDate}>
                              {grouping === 'month'
                                ? MONTHS[
                                    Number(item.date.slice(5, 7)) - 1
                                  ].slice(0, 3)
                                : item.date.slice(8, 10) +
                                  '.' +
                                  item.date.slice(5, 7)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>

                    {minimum < 0 && (
                      <Text style={[
                        styles.smallText,
                        { color: COLORS.red },
                      ]}>
                        {formatMoney(minimum)}
                      </Text>
                    )}

                    {dynamics.length > 7 && (
                      <Text style={styles.scrollHint}>
                        Листайте для просмотра всех дат
                      </Text>
                    )}
                  </>
                )}
              </View>
            </Section>

            {/* Поступления по счетам */}

            <Section
              title="Поступления по счетам"
              subtitle="Оплаты и возвраты за выбранный период"
            >
              <View style={styles.card}>
                {data.accounts.length === 0 ? (
                  <Text style={styles.emptyText}>
                    За этот период операций не было
                  </Text>
                ) : (
                  <>
                    <Text style={styles.smallText}>
                      Чистые поступления
                    </Text>

                    <Text style={styles.largeValue}>
                      {formatMoney(data.summary.total_income)}
                    </Text>

                    {grossAccounts > 0 && (
                      <>
                        <View style={styles.accountsTrack}>
                          {data.accounts.map((account, index) => (
                            <View
                              key={account.account_id}
                              style={{
                                flex: Math.max(
                                  0,
                                  number(account.received_amount)
                                ),
                                height: '100%',
                                backgroundColor:
                                  ACCOUNT_COLORS[
                                    index % ACCOUNT_COLORS.length
                                  ],
                              }}
                            />
                          ))}
                        </View>

                        <Text style={styles.smallText}>
                          Распределение полученных оплат
                        </Text>
                      </>
                    )}

                    {data.accounts.map((account, index) => {
                      const color =
                        ACCOUNT_COLORS[
                          index % ACCOUNT_COLORS.length
                        ];

                      const percentage =
                        grossAccounts > 0
                          ? number(account.received_amount) /
                            grossAccounts * 100
                          : 0;

                      return (
                        <View
                          key={account.account_id}
                          style={[
                            styles.accountItem,
                            index === data.accounts.length - 1 && {
                              borderBottomWidth: 0,
                              paddingBottom: 0,
                            },
                          ]}
                        >
                          <View style={styles.betweenRow}>
                            <View style={styles.accountHeader}>
                              <View style={[
                                styles.accountIcon,
                                { backgroundColor: `${color}15` },
                              ]}>
                                <Ionicons
                                  name={
                                    account.type === 'CASH'
                                      ? 'cash-outline'
                                      : 'card-outline'
                                  }
                                  size={22}
                                  color={color}
                                />
                              </View>

                              <View style={styles.flex}>
                                <Text style={styles.rowTitle}>
                                  {account.name}
                                </Text>

                                <Text style={styles.smallText}>
                                  {account.payments_count} оплат
                                  {!account.is_active
                                    ? ' · Архив'
                                    : ''}
                                </Text>
                              </View>
                            </View>

                            <Text style={[
                              styles.accountPercentage,
                              { color },
                            ]}>
                              {percentage.toLocaleString('ru-RU', {
                                maximumFractionDigits: 1,
                              })}%
                            </Text>
                          </View>

                          <Text style={[
                            styles.accountAmount,
                            number(account.total_income) < 0 && {
                              color: COLORS.red,
                            },
                          ]}>
                            {formatMoney(account.total_income)}
                          </Text>

                          <DetailRow
                            label="Получено"
                            value={formatMoney(account.received_amount)}
                          />

                          <DetailRow
                            label="Возвращено"
                            value={formatMoney(account.refunded_amount)}
                            red
                          />
                        </View>
                      );
                    })}
                  </>
                )}
              </View>
            </Section>

            {/* Ожидаемые оплаты */}

            <Section
              title="Ожидаемые оплаты"
              subtitle="По всем актуальным заказам независимо от периода"
            >
              <View style={styles.card}>
                <View style={styles.betweenRow}>
                  <Text style={styles.smallText}>
                    Общая сумма к получению
                  </Text>

                  <Ionicons
                    name="wallet-outline"
                    size={24}
                    color={COLORS.gray}
                  />
                </View>

                <Text style={styles.largeValue}>
                  {formatMoney(totalOutstanding)}
                </Text>

                <Text style={styles.smallText}>
                  Заказов с остатком: {outstanding?.unpaid_orders_count}
                </Text>

                {totalOutstanding > 0 && (
                  <View style={styles.outstandingTrack}>
                    <View style={{
                      flex: activeOutstanding,
                      backgroundColor: COLORS.blue,
                    }} />

                    <View style={{
                      flex: completedDebt,
                      backgroundColor: COLORS.red,
                    }} />
                  </View>
                )}

                <Pressable
                  style={[
                    styles.debtCard,
                    { backgroundColor: '#FBEEEE' },
                  ]}
                  onPress={() => loadDebtOrders('completed')}
                >
                  <View style={styles.flex}>
                    <Text style={[
                      styles.debtLabel,
                      { color: COLORS.red },
                    ]}>
                      Долги по завершённым заказам
                    </Text>

                    <Text style={[
                      styles.debtValue,
                      { color: COLORS.red },
                    ]}>
                      {formatMoney(completedDebt)}
                    </Text>

                    <Text style={styles.smallText}>
                      Заказов: {completedCount}
                    </Text>
                  </View>

                  <Ionicons
                    name="chevron-forward"
                    size={20}
                    color={COLORS.red}
                  />
                </Pressable>

                <Pressable
                  style={styles.debtCard}
                  onPress={() => loadDebtOrders('active')}
                >
                  <View style={styles.flex}>
                    <Text style={styles.debtLabel}>
                      Остаток по текущим заказам
                    </Text>

                    <Text style={styles.debtValue}>
                      {formatMoney(activeOutstanding)}
                    </Text>

                    <Text style={styles.smallText}>
                      Заказов: {activeCount}
                    </Text>
                  </View>

                  <Ionicons
                    name="chevron-forward"
                    size={20}
                    color={COLORS.gray}
                  />
                </Pressable>
              </View>
            </Section>

            {/* Финансовые рекорды */}

            <Section
              title="Лучшие результаты"
              subtitle="Максимальные чистые поступления за выбранный период"
            >
              <View style={styles.card}>
                <View style={styles.recordRow}>
                  <View style={[
                    styles.recordIcon,
                    { backgroundColor: COLORS.lightBlue },
                  ]}>
                    <Ionicons
                      name="sunny-outline"
                      size={24}
                      color={COLORS.blue}
                    />
                  </View>

                  <View style={styles.flex}>
                    <Text style={styles.smallText}>
                      Лучший день
                    </Text>

                    <Text style={styles.recordValue}>
                      {data.best_day
                        ? formatMoney(data.best_day.total_income)
                        : '—'}
                    </Text>

                    <Text style={styles.smallText}>
                      {data.best_day
                        ? displayDate(data.best_day.date)
                        : 'Нет положительных поступлений'}
                    </Text>
                  </View>
                </View>

                <View style={styles.divider} />

                <View style={styles.recordRow}>
                  <View style={[
                    styles.recordIcon,
                    { backgroundColor: '#F8EEEE' },
                  ]}>
                    <Ionicons
                      name="trophy-outline"
                      size={24}
                      color={COLORS.red}
                    />
                  </View>

                  <View style={styles.flex}>
                    <Text style={styles.smallText}>
                      Лучший месяц
                    </Text>

                    <Text style={styles.recordValue}>
                      {data.best_month
                        ? formatMoney(data.best_month.total_income)
                        : '—'}
                    </Text>

                    <Text style={styles.smallText}>
                      {data.best_month
                        ? displayMonth(data.best_month.month)
                        : 'Нет положительных поступлений'}
                    </Text>
                  </View>
                </View>
              </View>
            </Section>

            {/* Ожидаемые поступления */}
            <View style={styles.section}>
              <View style={styles.forecastCard}>
                <Text style={styles.forecastLabel}>
                  Ожидаемые поступления за {monthNames[monthIndex]}
                </Text>
                {expectedMonthly ? (
                  <>
                    <Text style={styles.largeValue}>
                      {formatMoney(expectedMonthly.expected_total)}
                    </Text>
                    <DetailRow
                      label="Уже получено"
                      value={formatMoney(expectedMonthly.net_income)}
                    />
                    <DetailRow
                      label={`Остаток по заказам ${monthGenitive[monthIndex]}`}
                      value={formatMoney(expectedMonthly.expected_amount)}
                    />
                    <View style={styles.divider} />
                    <Text style={styles.forecastCaption}>Дополнительно</Text>
                    <DetailRow
                      label="Долги по заказам прошлых месяцев"
                      value={formatMoney(expectedMonthly.previous_months_debt)}
                    />
                    <Text style={[styles.forecastInfo, { marginTop: 14 }]}>
                      Расчёт на основе существующих заказов. Без учёта будущих,
                      ещё не оформленных заказов.
                    </Text>
                  </>
                ) : (
                  <Text style={styles.forecastInfo}>
                    Данные об ожидаемых поступлениях недоступны.
                  </Text>
                )}
              </View>
            </View>

            <View style={styles.footer}>
              <Ionicons
                name="information-circle-outline"
                size={17}
                color={COLORS.gray}
              />

              <Text style={styles.footerText}>
                Чистые поступления — полученные оплаты за
                вычетом возвратов. Переводы между счетами,
                начальные балансы и корректировки не входят
                в расчёт. Аналитика не учитывает расходы и
                не является расчётом прибыли.
              </Text>
            </View>
          </>
        ) : (
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyText}>
              Нет данных для отображения
            </Text>
          </View>
        )}
      </ScrollView>

      {/* Выбор произвольного периода */}

      <Modal
        visible={dateModal}
        transparent
        animationType="slide"
        onRequestClose={() => setDateModal(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setDateModal(false)}
          />

          <SafeAreaView edges={['bottom']} style={styles.modalCard}>
            <View style={styles.sheetHandle} />

            <Text style={styles.modalTitle}>
              Выбор периода
            </Text>

            {(['start', 'end'] as const).map(field => (
              <Pressable
                key={field}
                onPress={() => setActiveDate(field)}
                style={[
                  styles.dateInput,
                  activeDate === field && {
                    borderColor: COLORS.blue,
                  },
                ]}
              >
                <View style={styles.flex}>
                  <Text style={styles.smallText}>
                    {field === 'start'
                      ? 'Дата начала'
                      : 'Дата окончания'}
                  </Text>

                  <Text style={styles.dateFieldValue}>
                    {displayDate(
                      field === 'start' ? draftStart : draftEnd
                    )}
                  </Text>
                </View>

                <Ionicons
                  name="calendar-outline"
                  size={21}
                  color={
                    activeDate === field
                      ? COLORS.blue
                      : COLORS.gray
                  }
                />
              </Pressable>
            ))}

            {dateModal && (
              <DateTimePicker
                key={activeDate}
                value={parseDate(
                  activeDate === 'start' ? draftStart : draftEnd
                )}
                mode="date"
                display="spinner"
                locale="ru-RU"
                themeVariant="light"
                minimumDate={
                  activeDate === 'end'
                    ? parseDate(draftStart)
                    : undefined
                }
                maximumDate={parseDate(today)}
                onChange={(_, date) => {
                  if (!date) return;

                  const value = formatDate(date);
                  setDateError('');

                  if (activeDate === 'start') {
                    setDraftStart(value);

                    if (value > draftEnd) {
                      setDraftEnd(value);
                    }
                  } else {
                    setDraftEnd(
                      value < draftStart ? draftStart : value
                    );
                  }
                }}
                style={styles.datePicker}
              />
            )}

            {!!dateError && (
              <Text style={styles.errorText}>{dateError}</Text>
            )}

            <Pressable
              style={styles.primaryButton}
              onPress={applyDates}
            >
              <Text style={styles.primaryButtonText}>
                Применить
              </Text>
            </Pressable>

            <Pressable
              style={styles.cancelButton}
              onPress={() => setDateModal(false)}
            >
              <Text style={styles.cancelText}>Отмена</Text>
            </Pressable>
          </SafeAreaView>
        </View>
      </Modal>

      {/* Список неоплаченных заказов */}

      <Modal
        visible={debtMode !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setDebtMode(null)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setDebtMode(null)}
          />

          <SafeAreaView
            edges={['bottom']}
            style={[styles.modalCard, { maxHeight: '85%' }]}
          >
            <View style={styles.sheetHandle} />

            <Text style={styles.modalTitle}>
              {debtMode === 'completed'
                ? 'Задолженность клиентов'
                : 'Ожидаемые оплаты'}
            </Text>

            {debtLoading ? (
              <View style={styles.emptyContainer}>
                <ActivityIndicator color={COLORS.red} />
              </View>
            ) : debtError ? (
              <View style={styles.emptyContainer}>
                <Text style={styles.errorText}>{debtError}</Text>

                <Pressable onPress={() => {
                  if (debtMode) loadDebtOrders(debtMode);
                }}>
                  <Text style={styles.link}>
                    Попробовать снова
                  </Text>
                </Pressable>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false}>
                {debtOrders.length === 0 ? (
                  <Text style={styles.emptyText}>
                    Нет заказов с остатком к оплате
                  </Text>
                ) : (
                  debtOrders.map(order => (
                    <Pressable
                      key={order.id}
                      style={styles.orderCard}
                      onPress={() => {
                        setDebtMode(null);

                        router.push({
                          pathname: '/order-details',
                          params: { id: order.id },
                        });
                      }}
                    >
                      <View style={styles.betweenRow}>
                        <Text style={[
                          styles.rowTitle,
                          styles.flex,
                        ]}>
                          {order.client_name || 'Заказ'}
                        </Text>

                        <Ionicons
                          name="chevron-forward"
                          size={18}
                          color={COLORS.gray}
                        />
                      </View>

                      <Text style={styles.smallText}>
                        {order.order_date
                          ? displayDate(order.order_date)
                          : 'Без даты'}
                      </Text>

                      <View style={styles.divider} />

                      <DetailRow
                        label="Стоимость заказа"
                        value={formatMoney(order.total)}
                      />

                      <DetailRow
                        label="Оплачено"
                        value={formatMoney(order.paid_amount)}
                      />

                      <DetailRow
                        label="Остаток"
                        value={formatMoney(order.remaining_amount)}
                        red={order.status === 'COMPLETED'}
                      />
                    </Pressable>
                  ))
                )}
              </ScrollView>
            )}

            <Pressable
              style={styles.primaryButton}
              onPress={() => setDebtMode(null)}
            >
              <Text style={styles.primaryButtonText}>
                Закрыть
              </Text>
            </Pressable>
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.white,
  },

  container: {
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 40,
  },

  flex: {
    flex: 1,
  },

  backButton: {
    alignSelf: 'flex-start',
    marginBottom: 24,
  },

  title: {
    fontSize: 29,
    fontWeight: '700',
    color: COLORS.black,
    letterSpacing: -0.8,
  },

  subtitle: {
    fontSize: 14,
    color: COLORS.gray,
    marginTop: 6,
    marginBottom: 24,
  },

  periodSelector: {
    flexDirection: 'row',
    backgroundColor: COLORS.lightGray,
    borderRadius: 13,
    padding: 4,
  },

  periodButton: {
    flex: 1,
    paddingVertical: 11,
    alignItems: 'center',
    borderRadius: 10,
  },

  selectedButton: {
    backgroundColor: COLORS.black,
  },

  periodText: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.gray,
  },

  selectedText: {
    color: COLORS.white,
    fontWeight: '600',
  },

  dateNavigation: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: 18,
  },

  dateArrow: {
    width: 32,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },

  dateLabel: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },

  dateText: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.black,
  },

  mainCard: {
    backgroundColor: COLORS.black,
    borderRadius: 22,
    padding: 22,
    marginBottom: 14,
  },

  mainLabel: {
    fontSize: 13,
    color: '#BBBBBB',
  },

  mainValue: {
    fontSize: 36,
    fontWeight: '700',
    color: COLORS.white,
    letterSpacing: -1.2,
    marginTop: 12,
    marginBottom: 4,
  },

  mainSmallValue: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.white,
    marginTop: 8,
    letterSpacing: -0.5,
  },

  mainHint: {
    fontSize: 10,
    color: '#AAAAAA',
    marginTop: 5,
  },

  darkDivider: {
    height: 1,
    backgroundColor: '#414141',
    marginVertical: 16,
  },

  divider: {
    height: 1,
    backgroundColor: COLORS.border,
    marginVertical: 14,
  },

  betweenRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },

  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    marginBottom: 9,
  },

  detailLabel: {
    flex: 1,
    fontSize: 12,
    color: COLORS.gray,
    lineHeight: 17,
  },

  detailValue: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.black,
  },

  growthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 7,
  },

  growthText: {
    fontSize: 12,
    fontWeight: '500',
  },

  metricsRow: {
    flexDirection: 'row',
    gap: 12,
  },

  metricCard: {
    flex: 1,
    backgroundColor: COLORS.lightGray,
    borderRadius: 18,
    padding: 15,
    minHeight: 140,
  },

  metricLabel: {
    fontSize: 12,
    color: COLORS.gray,
    marginTop: 12,
    marginBottom: 7,
  },

  metricValue: {
    fontSize: 23,
    fontWeight: '700',
    color: COLORS.black,
    letterSpacing: -0.5,
  },

  section: {
    marginTop: 28,
  },

  sectionTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.black,
    letterSpacing: -0.4,
  },

  sectionSubtitle: {
    fontSize: 12,
    lineHeight: 18,
    color: COLORS.gray,
    marginTop: 5,
    marginBottom: 15,
  },

  card: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 20,
    padding: 18,
  },

  chartSelector: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },

  chartButton: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: COLORS.lightGray,
    alignItems: 'center',
  },

  selectionInfo: {
    marginBottom: 15,
    gap: 4,
  },

  chartValue: {
    fontSize: 25,
    fontWeight: '700',
    color: COLORS.black,
  },

  chartContent: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
  },

  chartColumn: {
    alignItems: 'center',
  },

  chartTrack: {
    width: '100%',
    height: 140,
    backgroundColor: COLORS.lightGray,
    borderRadius: 6,
    overflow: 'hidden',
    position: 'relative',
  },

  chartBar: {
    position: 'absolute',
    width: '100%',
    borderRadius: 5,
  },

  zeroLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: '#C4C4C4',
  },

  chartDate: {
    fontSize: 9,
    color: COLORS.gray,
    marginTop: 9,
  },

  scrollHint: {
    fontSize: 10,
    color: COLORS.gray,
    textAlign: 'center',
    marginTop: 8,
  },

  smallText: {
    fontSize: 11,
    color: COLORS.gray,
    lineHeight: 17,
    marginTop: 4,
  },

  rowTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.black,
  },

  largeValue: {
    fontSize: 30,
    fontWeight: '700',
    color: COLORS.black,
    letterSpacing: -0.8,
    marginTop: 8,
    marginBottom: 12,
  },

  accountsTrack: {
    flexDirection: 'row',
    height: 12,
    borderRadius: 7,
    backgroundColor: COLORS.lightGray,
    overflow: 'hidden',
    marginTop: 5,
  },

  accountItem: {
    paddingVertical: 17,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },

  accountHeader: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },

  accountIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },

  accountPercentage: {
    fontSize: 12,
    fontWeight: '600',
  },

  accountAmount: {
    fontSize: 24,
    fontWeight: '700',
    color: COLORS.black,
    marginTop: 12,
    marginBottom: 12,
  },

  outstandingTrack: {
    flexDirection: 'row',
    height: 10,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: COLORS.lightGray,
    marginTop: 16,
    marginBottom: 5,
  },

  debtCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.lightGray,
    borderRadius: 14,
    padding: 15,
    marginTop: 12,
  },

  debtLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.black,
    lineHeight: 18,
  },

  debtValue: {
    fontSize: 23,
    fontWeight: '700',
    color: COLORS.black,
    marginTop: 7,
  },

  recordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 15,
    paddingVertical: 5,
  },

  recordIcon: {
    width: 50,
    height: 50,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },

  recordValue: {
    fontSize: 24,
    fontWeight: '700',
    color: COLORS.black,
    marginTop: 6,
  },

  forecastCard: {
    backgroundColor: COLORS.lightBlue,
    borderRadius: 20,
    padding: 20,
  },

  forecastLabel: {
    flex: 1,
    fontSize: 13,
    color: '#52708E',
    fontWeight: '500',
  },

  forecastTrack: {
    height: 10,
    borderRadius: 6,
    backgroundColor: '#D9E4F0',
    overflow: 'hidden',
    marginVertical: 10,
  },

  forecastFill: {
    height: '100%',
    borderRadius: 6,
    backgroundColor: COLORS.blue,
  },

  forecastCaption: {
    fontSize: 11,
    color: '#52708E',
  },

  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 12,
  },

  forecastInfo: {
    flex: 1,
    fontSize: 11,
    lineHeight: 17,
    color: '#52708E',
  },

  emptyContainer: {
    paddingVertical: 50,
    alignItems: 'center',
    gap: 12,
  },

  emptyText: {
    fontSize: 13,
    color: COLORS.gray,
    textAlign: 'center',
    paddingVertical: 18,
    lineHeight: 19,
  },

  link: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.blue,
  },

  footer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 26,
  },

  footerText: {
    flex: 1,
    fontSize: 11,
    lineHeight: 17,
    color: COLORS.gray,
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'flex-end',
  },

  modalCard: {
    backgroundColor: COLORS.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 16,
  },

  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CCCCCC',
    alignSelf: 'center',
    marginBottom: 20,
  },

  modalTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: COLORS.black,
    textAlign: 'center',
    marginBottom: 22,
  },

  dateInput: {
    backgroundColor: COLORS.lightGray,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },

  dateFieldValue: {
    fontSize: 16,
    color: COLORS.black,
    fontWeight: '600',
    marginTop: 5,
  },

  datePicker: {
    height: 180,
    alignSelf: 'stretch',
  },

  primaryButton: {
    backgroundColor: COLORS.black,
    borderRadius: 12,
    padding: 15,
    alignItems: 'center',
    marginTop: 16,
  },

  primaryButtonText: {
    color: COLORS.white,
    fontSize: 15,
    fontWeight: '600',
  },

  cancelButton: {
    paddingVertical: 15,
    alignItems: 'center',
  },

  cancelText: {
    color: COLORS.gray,
    fontSize: 14,
  },

  errorText: {
    color: COLORS.red,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 8,
  },

  orderCard: {
    backgroundColor: COLORS.lightGray,
    borderRadius: 16,
    padding: 16,
    marginBottom: 10,
  },
});