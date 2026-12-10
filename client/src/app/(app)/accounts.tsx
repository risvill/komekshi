import DateTimePicker from '@react-native-community/datetimepicker';
import { type ComponentProps, useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Alert, FlatList, Keyboard, Platform, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, RefreshControl } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView, SafeAreaProvider, useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/context/AuthContext';
import { Account, AccountType, createAccount, updateAccount, getAccounts, deleteAccount, archiveAccount, restoreAccount, transferAccounts, setInitialBalance, adjustAccountBalance, getAccountTransactions, AccountTransaction } from '@/services/accountsService';
type Mode = 'create' | 'edit' | 'menu' | 'transfer' | 'adjust' | 'initial' | 'history' | 'archive' | 'delete' | 'restore';
type Period = 'today' | 'week' | 'month' | 'custom';
type Range = { start_date: string; end_date: string };
function localDay(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map(key => parts.find(p => p.type === key)?.value).join('-');
}
function periodRange(period: Period): Range {
  const today = localDay();
  const date = new Date(today + 'T12:00:00Z');
  const key = (d: Date) => d.toISOString().slice(0, 10);
  if (period === 'week') {
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    const start = key(date);
    date.setUTCDate(date.getUTCDate() + 6);
    return { start_date: start, end_date: key(date) };
  }
  if (period === 'month') {
    const start = today.slice(0, 7) + '-01';
    date.setUTCMonth(date.getUTCMonth() + 1, 0);
    return { start_date: start, end_date: key(date) };
  }
  return { start_date: today, end_date: today };
}
const displayDate = (value: string) => value.split('-').reverse().join('.');
const money = (v: number | string) => Number(v).toLocaleString('ru-RU') + ' ₸';
const label = (t: string) => (({ KASPI: 'Kaspi', CASH: 'Наличные', BANK: 'Банк', OTHER: 'Другой' } as Record<string, string>)[t] || t);
const balance = (a?: Account | null) => Number(a?.balance || 0);
const round = (n: number) => Math.round(n * 100) / 100;
export default function Accounts() {
  const { token } = useAuth();
  const insets = useSafeAreaInsets();
  const safeFrame = useSafeAreaFrame();
  const [filter, setFilter] = useState<'all' | 'in' | 'out'>('all');
  const [transferPicker, setTransferPicker] = useState<'from' | 'to' | null>(null);
  const [archiveFlow, setArchiveFlow] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]), [archived, setArchived] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true), [refreshing, setRefreshing] = useState(false), [loadError, setLoadError] = useState('');
  const [expanded, setExpanded] = useState(false), [mode, setMode] = useState<Mode | null>(null), [account, setAccount] = useState<Account | null>(null);
  const [name, setName] = useState(''), [type, setType] = useState<AccountType>('KASPI'), [amount, setAmount] = useState(''), [reason, setReason] = useState('');
  const [from, setFrom] = useState(''), [to, setTo] = useState(''), [direction, setDirection] = useState<'INCREASE' | 'DECREASE'>('INCREASE');
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [keyboardHeight, setKeyboardHeight] = useState(0);
  const [history, setHistory] = useState<AccountTransaction[]>([]), [historyLoading, setHistoryLoading] = useState(false);
  const lock = useRef(false), request = useRef<{
    body: string;
    key: string;
  } | null>(null), loadSeq = useRef(0);
  useEffect(() => { const a = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', e => setKeyboardHeight(e.endCoordinates.height)); const b = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardHeight(0)); return () => { a.remove(); b.remove(); }; }, []);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current; if (!token) {
      setLoading(false);
      return;
    } try {
      const [a, b] = await Promise.all([getAccounts(token), getAccounts(token, true)]);
      if (seq !== loadSeq.current)
        return;
      setAccounts(a.filter(x => x.is_active !== false));
      setArchived(b.filter(x => x.is_active === false));
      setLoadError('');
    }
    catch (e) {
      if (seq === loadSeq.current)
        setLoadError(e instanceof Error ? e.message : 'Не удалось загрузить счета');
    }
    finally {
      if (seq === loadSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [token]);
  useFocusEffect(useCallback(() => { void load(); return () => { loadSeq.current++; }; }, [load]));
  const open = (m: Mode, a: Account | null = null) => {
    if (lock.current)
      return; setTransferPicker(null); setArchiveFlow(null); setAccount(a); setName(a?.name || ''); setType(a?.type || 'KASPI'); setAmount(''); setReason(''); setDirection('INCREASE'); const f = a?.id || accounts[0]?.id || ''; setFrom(f); setTo(accounts.find(x => x.id !== f)?.id || ''); setError(''); setMode(m);
  };
  const close = () => {
    if (lock.current)
      return; if (request.current) {
        Alert.alert('Проверьте операцию', 'Результат предыдущего запроса неизвестен. Повторите сохранение с теми же данными.');
        return;
      } Keyboard.dismiss(); setMode(null);
  };
  const [period, setPeriod] = useState<Period>('month');
  const [range, setRange] = useState<Range>(() => periodRange('month'));
  const [draftRange, setDraftRange] = useState<Range>(range);
  const [picker, setPicker] = useState<keyof Range | null>(null);
  const [totals, setTotals] = useState({ incoming: 0, outgoing: 0 });
  const [totalsPeriod, setTotalsPeriod] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [moreLoading, setMoreLoading] = useState(false);
  const [moreError, setMoreError] = useState('');
  const historySeq = useRef(0);
  const pageLock = useRef(false);
  const historyId = mode === 'history' ? account?.id : undefined;
  const fetchHistory = useCallback(async (next: string | null = null) => {
    if (!token || !historyId || (next && pageLock.current)) return;
    const seq = next ? historySeq.current : ++historySeq.current;
    pageLock.current = true;
    if (next) { setMoreLoading(true); setMoreError(''); }
    else { setHistoryLoading(true); setHistoryError(''); setMoreError(''); setHistory([]); setCursor(null); setMoreLoading(false); }
    try {
      const data = await getAccountTransactions(token, historyId, { ...range, direction: filter, limit: 30, cursor: next });
      if (seq !== historySeq.current) return;
      setAccount(previous => previous ? { ...previous, ...data.account, balance: data.balance } : previous);
      if (!next) {
  setTotals({
    incoming: Number(data.incoming),
    outgoing: Number(data.outgoing),
  });

  setTotalsPeriod(
    `${historyId}:${range.start_date}:${range.end_date}`
  );
}
      setHistory(previous => {
        const rows = next ? [...previous, ...data.transactions] : data.transactions;
        return Array.from(new Map(rows.map(t => [`${t.type}:${t.id}`, t])).values());
      });
      setCursor(data.has_more ? data.next_cursor : null);
    } catch (e) {
      if (seq !== historySeq.current) return;
      (next ? setMoreError : setHistoryError)(e instanceof Error ? e.message : 'Не удалось загрузить историю');
    } finally {
      if (seq === historySeq.current) { pageLock.current = false; setHistoryLoading(false); setMoreLoading(false); }
    }
  }, [token, historyId, range, filter]);
  useEffect(() => {
    if (historyId) void fetchHistory();
    return () => { historySeq.current++; pageLock.current = false; };
  }, [historyId, fetchHistory]);
  const showHistory = (a: Account) => {
    if (!token || lock.current) return;
    setTotalsPeriod('');
    setPeriod('month'); setRange(periodRange('month')); setFilter('all'); setPicker(null);
    setHistory([]); setCursor(null); setHistoryError(''); setHistoryLoading(true);
    open('history', a);
  };
  const selectPeriod = (value: Period) => {
    setPicker(null); setPeriod(value);
    if (value === 'custom') setDraftRange(range);
    else setRange(periodRange(value));
  };
  const source = accounts.find(a => a.id === from), target = accounts.find(a => a.id === to);
  const n = Number(amount.trim().replace(',', '.'));
  const validAmount = /^\d+(\.\d{1,2})?$/.test(amount.trim().replace(',', '.')) && Number.isFinite(n) && n > 0 && n <= 9999999999.99;
  const canTransfer = !!source && !!target && from !== to && validAmount && n <= balance(source);
  const transferLocked = saving || request.current !== null;
  const nextBalance = round(balance(account) + (direction === 'INCREASE' ? n : -n));
  const submit = async () => {
    if (!token || lock.current || !mode)
      return;
    setError('');
    const fail = (m: string) => setError(m);
    const financial = ['transfer', 'adjust', 'initial'].includes(mode);
    if ((mode === 'create' || mode === 'edit') && !name.trim())
      return fail('Введите название счёта');
    if (financial && !validAmount)
      return fail('Введите положительную сумму (до двух знаков после запятой)');
    if (mode === 'transfer' && (!source || !target || from === to || n > balance(source)))
      return fail('Выберите разные счета и проверьте доступный баланс');
    if (mode === 'adjust' && (!reason.trim() || nextBalance < 0))
      return fail('Укажите причину и проверьте баланс');
    if (mode === 'initial' && (!account || account.has_history !== false || balance(account) !== 0))
      return fail('Начальный баланс доступен только до первой операции');
    if ((mode === 'archive' || mode === 'delete') && balance(account) !== 0)
      return fail('Сначала переведите остаток');
    if (mode === 'delete' && account?.has_history !== false)
      return fail('Счёт с историей нельзя удалить');
    const body = JSON.stringify({ mode, id: account?.id, from, to, n, reason: reason.trim(), direction, name: name.trim(), type });
    if (request.current && request.current.body !== body)
      return fail('Повторите предыдущую операцию с прежними данными');
    if (financial || mode === 'create')
      request.current ??= { body, key: `account-${Date.now()}-${Math.random().toString(36).slice(2)}` };
    const key = request.current?.key;
    lock.current = true;
    setSaving(true);
    Keyboard.dismiss();
    try {
      const data = { amount: n, reason: reason.trim() || undefined, confirm: true };
      switch (mode) {
        case 'create':
          await createAccount(token, { name: name.trim(), type }, key);
          break;
        case 'edit':
          await updateAccount(token, account!.id, { name: name.trim(), type });
          break;
        case 'archive':
          await archiveAccount(token, account!.id, true);
          break;
        case 'restore':
          await restoreAccount(token, account!.id);
          break;
        case 'delete':
          await deleteAccount(token, account!.id, true);
          break;
        case 'transfer':
          await transferAccounts(token, { ...data, from_account_id: from, to_account_id: to }, key);
          break;
        case 'initial':
          await setInitialBalance(token, account!.id, data, key);
          break;
        case 'adjust':
          await adjustAccountBalance(token, account!.id, { ...data, direction, reason: reason.trim() }, key);
          break;
      }
      request.current = null;
      setMode(null);
      await load();
      if (mode === 'transfer' && archiveFlow) {
        try {
          const fresh = await getAccounts(token);
          const updated = fresh.find(a => a.id === archiveFlow);
          if (updated) {
            setAccount(updated);
            setMode('archive');
          }
        }
        catch {
          Alert.alert('Перевод выполнен', 'Обновите список счетов и повторите архивацию.');
        }
      }
      else if (mode === 'create' && archiveFlow) {
        Alert.alert('Счёт создан', 'Теперь можно перевести остаток и архивировать исходный счёт.');
      }
      setArchiveFlow(null);
    }
    catch (e) {
      const status = (e as {
        status?: number;
      }).status;
      const code = (e as {
        code?: string;
      }).code;
      if (status && status >= 400 && status < 500 && code !== 'OPERATION_IN_PROGRESS' && code !== 'IDEMPOTENCY_KEY_CONFLICT')
        request.current = null;
      setError(e instanceof Error ? e.message : 'Не удалось выполнить операцию');
    }
    finally {
      lock.current = false;
      setSaving(false);
    }
  };
  const action = (text: string, fn: () => void, red = false) => <Pressable
    disabled={saving}
    onPress={fn}
    style={styles.transferOption}>
    <Text style={[styles.transferName, red && styles.deleteText]}>
      {text}
    </Text>
    <Text style={styles.transferArrow}>›</Text>
  </Pressable>;
  const button = (text: string, fn: () => void, red = false) => <Pressable
    disabled={saving}
    onPress={fn}
    style={[styles.saveButton, red && { backgroundColor: '#B83A3A' }, saving && styles.disabledButton]}>
    {saving ? <ActivityIndicator color="white" /> : <Text style={styles.saveButtonText}>
      {text}
    </Text>}
  </Pressable>;
  const transferCard = (side: 'from' | 'to', selected?: Account) => {
    const dark = side === 'from';
    const color = dark ? '#FFFFFF' : '#111111';
    return <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
      <Text style={styles.accountType}>{dark ? 'Со счёта' : 'На счёт'}</Text>
      <Pressable disabled={transferLocked} accessibilityRole="button"
        accessibilityLabel={`${dark ? 'Со счёта' : 'На счёт'}: ${selected?.name || 'Выбрать'}`}
        onPress={() => { Keyboard.dismiss(); setTransferPicker(previous => previous === side ? null : side); }}
        style={[styles.transferCardNew, { backgroundColor: dark ? '#111111' : '#F1F1F1' }]}>
        <View style={styles.previewRow}>
          <Ionicons name={selected?.type === 'CASH' ? 'wallet-outline' : 'card-outline'} size={20} color={color}/>
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color, fontSize: 14, fontWeight: '600' }}>{selected?.name || 'Выбрать счёт'}</Text>
          <Ionicons name={transferPicker === side ? 'chevron-up' : 'chevron-down'} size={16} color={dark ? '#AAAAAA' : '#777777'}/>
        </View>
        <View style={{ gap: 4 }}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={{ color, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{selected ? money(selected.balance) : '—'}</Text>
        </View>
      </Pressable>
    </View>;
  };
  const card = (a: Account, old = false) => (<View key={a.id} style={styles.accountRow}>

    <View style={styles.accountSummary}>

      <View style={styles.accountIcon}>

        <Ionicons
          name={a.type === 'CASH'
            ? 'wallet-outline'
            : 'card-outline'}
          size={23}
          color="#555555" />

      </View>


      <View style={styles.accountDetails}>

        <Text style={styles.accountName} numberOfLines={2}>

          {a.name}

        </Text>


        <Text style={styles.accountType}>

          {label(a.type)}

        </Text>

      </View>


      <Text
        style={styles.cardBalance}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}>

        {money(a.balance)}

      </Text>

    </View>


    <View style={styles.accountActions}>

      <Pressable
        onPress={() => void showHistory(a)}
        accessibilityRole="button"
        accessibilityLabel="История операций"
        style={({ pressed }) => [
          styles.accountActionButton,
          pressed && styles.actionPressed,
        ]}>

        <Ionicons
          name="time-outline"
          size={18}
          color="#555555" />

      </Pressable>

      <View style={styles.accountActionDivider} />

      <Pressable
        onPress={() => open(old ? 'restore' : 'edit', a)}
        accessibilityRole="button"
        accessibilityLabel={old ? 'Восстановить счёт' : 'Редактировать счёт'}
        style={({ pressed }) => [
          styles.accountActionButton,
          pressed && styles.actionPressed,
        ]}>

        <Ionicons
          name={old ? 'refresh-outline' : 'pencil-outline'}
          size={16}
          color="#555555" />

      </Pressable>

      <View style={styles.accountActionDivider} />

      <Pressable
        onPress={() => open('menu', a)}
        accessibilityRole="button"
        accessibilityLabel="Дополнительные действия"
        style={({ pressed }) => [
          styles.accountActionButton,
          pressed && styles.actionPressed,
        ]}>

        <Ionicons
          name="ellipsis-horizontal"
          size={18}
          color="#555555" />

      </Pressable>

    </View>

  </View>);
  const titles: Record<Mode, string> = { create: 'Новый счёт', edit: 'Изменить счёт', menu: account?.name || 'Счёт', transfer: 'Перевод между счетами', adjust: 'Корректировка баланса', initial: 'Начальный баланс', history: account?.name || 'История', archive: 'Архивировать счёт?', delete: 'Удалить счёт?', restore: 'Восстановить счёт?' };
  const day = (v: string) => new Date(v).toLocaleDateString('ru-RU', { timeZone: 'Asia/Almaty', day: 'numeric', month: 'long', year: 'numeric' });
  const menuItem = (title: string, subtitle: string, icon: ComponentProps<typeof Ionicons>['name'], fn: () => void, red = false) => <Pressable onPress={fn} style={styles.menuItem}>
    <View style={[styles.menuIcon, red && { backgroundColor: '#F0E2E2' }]}>
      <Ionicons
        name={icon}
        size={22}
        color={red ? '#B83A3A' : '#5E5B57'} />
    </View>
    <View style={{ flex: 1 }}>
      <Text style={[styles.accountName, red && { color: '#B83A3A' }]}>
        {title}
      </Text>
      <Text style={styles.accountType}>
        {subtitle}
      </Text>
    </View>
    <Ionicons
      name="chevron-forward"
      size={18}
      color="#999" />
  </Pressable>;
  const archiveTransfer = () => {
    if (!account)
      return; const a = account; if (!accounts.some(x => x.id !== a.id)) {
        open('create');
        setArchiveFlow(a.id);
        return;
      } open('transfer', a); setArchiveFlow(a.id); setAmount(String(round(balance(a)))); setTo('');
  };
  const blockedArchive = mode === 'archive' && balance(account) !== 0;
  const formTitle = mode === 'transfer' && archiveFlow ? 'Перевести остаток' : mode === 'menu' ? 'Управление счётом' : blockedArchive ? 'Архивация счёта' : mode ? titles[mode] : '';
  return <SafeAreaView style={{ flex: 1, backgroundColor: 'white' }} edges={['top']}>
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}>
      <View style={styles.header}>
        <Pressable style={styles.backButtonContainer} onPress={() => router.back()}>
          <Text style={styles.backButton}>←</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Счета</Text>
        <Pressable style={styles.addButton} onPress={() => open('create')}>
          <Text style={styles.addButtonText}>+</Text>
        </Pressable>
      </View>
      <View style={[styles.totalCard, { marginBottom: 12 }]}>
        <Text style={styles.totalLabel}>Всего на счетах</Text>
        <Text style={styles.totalAmount}>
          {money(accounts.reduce((sum, a) => sum + balance(a), 0))}
        </Text>
      </View>
      {accounts.length > 1 && action('↔  Перевести между счетами', () => open('transfer'))}
      <Text style={[styles.sectionTitle, { marginTop: 20 }]}>МОИ СЧЕТА</Text>
      {loadError ? <Pressable onPress={() => void load()}>
        <Text style={styles.deleteText}>{loadError} · Повторить</Text>
      </Pressable> : null}
      {loading ? <ActivityIndicator /> : accounts.length ? accounts.map(a => card(a)) : <View style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>Счетов пока нет</Text>
        {button('Добавить счёт', () => open('create'))}
      </View>}
      {archived.length > 0 && <>
        <Pressable onPress={() => setExpanded(!expanded)} style={{ paddingVertical: 16 }}>
          <Text style={styles.accountType}>Архив счетов ({archived.length}) {expanded ? '⌃' : '⌄'}</Text>
        </Pressable>
        {expanded && archived.map(a => card(a, true))}
      </>}
    </ScrollView>

    <Modal
      visible={mode !== null}
      transparent={mode !== 'history'}
      presentationStyle={mode === 'history' ? 'fullScreen' : 'overFullScreen'}
      animationType="slide"
      onRequestClose={close}>

      {mode === 'history' ? <SafeAreaProvider style={{ flex: 1, backgroundColor: '#FFFFFF' }} initialMetrics={{ frame: safeFrame, insets }}>
        <SafeAreaView style={styles.historyScreen} edges={['top', 'bottom', 'left', 'right']}>

          <View
  style={{
    alignItems: 'center',
    paddingHorizontal: 24,
    marginTop: 8,
    marginBottom: 16,
    gap: 10,
  }}>
  <Pressable
    onPress={close}
    accessibilityRole="button"
    accessibilityLabel="Закрыть историю операций"
    style={{
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: '#F1F1F1',
      alignItems: 'center',
      justifyContent: 'center',
    }}>
    <Ionicons
      name="chevron-down"
      size={22}
      color="#555555"
    />
  </Pressable>

  <Text style={styles.historyTitle}>
    История операций
  </Text>
</View>

          <FlatList
            data={history}
            keyExtractor={t => `${t.type}:${t.id}`}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 24 }}
            onEndReachedThreshold={0.35}
            onEndReached={() => { if (cursor && !historyLoading && !moreError) void fetchHistory(cursor); }}
            ListHeaderComponent={<View>
              <View style={[styles.totalCard, { marginBottom: 12 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
                  <Ionicons
                    name={account?.type === 'CASH' ? 'wallet-outline' : 'card-outline'}
                    size={22}
                    color="#CCC" />
                  <Text style={{ color: 'white', fontWeight: '600', flex: 1 }}>
                    {account?.name}
                  </Text>
                  <Text style={styles.totalLabel}>
                    {label(account?.type || '')}
                  </Text>
                </View>
                <Text style={styles.totalLabel}>Текущий баланс</Text>
                <Text style={styles.totalAmount}>
                  {money(balance(account))}
                </Text>
              </View>

              <View style={styles.historyPeriodHeading}>
                <Text style={styles.accountName}>Период</Text>
                <Text style={styles.historyDetail}>{displayDate(range.start_date)} — {displayDate(range.end_date)}</Text>
              </View>
              <View style={styles.historyTabs}>
                {(['today', 'week', 'month', 'custom'] as const).map((p, i) => (
                  <Pressable key={p} onPress={() => selectPeriod(p)} style={[styles.filterButton, period === p && styles.historySelected]}>
                    <Text style={[styles.historyTabText, period === p && styles.historySelectedText]}>{['Сегодня', 'Неделя', 'Месяц', 'Свой'][i]}</Text>
                  </Pressable>
                ))}
              </View>
              {period === 'custom' && <View style={{ marginBottom: 16, gap: 8 }}>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {(['start_date', 'end_date'] as const).map((key, i) => <Pressable key={key} style={[styles.infoCard, { flex: 1 }]} onPress={() => setPicker(picker === key ? null : key)}>
                    <Text style={styles.historyDetail}>{i === 0 ? 'С' : 'По'}</Text>
                    <Text style={styles.accountName}>{displayDate(draftRange[key])}</Text>
                  </Pressable>)}
                </View>
                {picker && <View>
                  <DateTimePicker value={new Date(draftRange[picker] + 'T12:00:00+05:00')} mode="date" display={Platform.OS === 'ios' ? 'spinner' : 'default'} timeZoneName="Asia/Almaty" locale="ru-RU" onChange={(event, date) => {
                    if (Platform.OS !== 'ios') setPicker(null);
                    if (event.type === 'set' && date) setDraftRange(previous => ({ ...previous, [picker]: localDay(date) }));
                  }} />
                  {Platform.OS === 'ios' && <Pressable onPress={() => setPicker(null)} style={styles.filterButton}><Text>Готово</Text></Pressable>}
                </View>}
                <Pressable style={styles.saveButton} onPress={() => {
                  if (draftRange.start_date > draftRange.end_date) { Alert.alert('Проверьте период', 'Начальная дата должна быть не позже конечной.'); return; }
                  setPicker(null); setRange({ ...draftRange });
                }}><Text style={styles.saveButtonText}>Применить</Text></Pressable>
              </View>}
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 18 }}>
                {[{ title: 'Поступления', sum: totals.incoming, color: '#397B54', icon: 'arrow-down-outline' as const }, { title: 'Списания', sum: totals.outgoing, color: '#B83A3A', icon: 'arrow-up-outline' as const }].map(x => <View key={x.title} style={[styles.infoCard, { flex: 1 }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><Ionicons name={x.icon} size={16} color={x.color}/><Text style={styles.accountType}>{x.title}</Text></View>
                  <Text style={[styles.accountBalance, { color: x.color, marginTop: 8 }]} adjustsFontSizeToFit numberOfLines={1}>{totalsPeriod !== `${historyId}:${range.start_date}:${range.end_date}`
  ? '—'
  : money(x.sum)}</Text>
                </View>)}
              </View>
              <Text style={[styles.accountName, { marginBottom: 10 }]}>Операции</Text>
              <View style={styles.historyTabs}>
                {(['all', 'in', 'out'] as const).map((f, i) => <Pressable key={f} onPress={() => setFilter(f)} style={[styles.filterButton, filter === f && styles.historySelected]}><Text style={[styles.historyTabText, filter === f && styles.historySelectedText]}>{['Все', 'Поступления', 'Списания'][i]}</Text></Pressable>)}
              </View>
            </View>}
            ListEmptyComponent={historyLoading ? <ActivityIndicator style={{ margin: 20 }} /> : historyError ? <Pressable onPress={() => void fetchHistory()}><Text style={styles.deleteText}>{historyError} · Повторить</Text></Pressable> : <Text style={styles.emptyText}>Нет операций за выбранный период</Text>}
            renderItem={({ item: t, index: i }) => {
              const positive = Number(t.amount) > 0;
              const color = positive ? '#397B54' : '#B83A3A';
              const names: Record<string, string> = { PAYMENT: 'Оплата заказа', REFUND: 'Возврат оплаты', TRANSFER: positive ? 'Входящий перевод' : 'Исходящий перевод', INITIAL_BALANCE: 'Начальный баланс', ADJUSTMENT: 'Корректировка баланса' };
              const description = t.related_account_name ? `${positive ? 'Со счёта' : 'На счёт'} «${t.related_account_name}»` : t.client_name;
              const reason = t.reason?.trim();
              const note = reason && !['оплата', 'оплата заказа', 'перевод', 'начальный баланс', 'возврат оплаты'].includes(reason.toLowerCase()) ? reason : null;
              return <View>
                {(i === 0 || day(t.operation_date) !== day(history[i - 1].operation_date)) && <Text style={[styles.historyDate, { marginTop: i === 0 ? 0 : 8 }]}>{day(t.operation_date)}</Text>}
                <View style={styles.historyRow}>
                  <View style={[styles.historyIcon, { backgroundColor: positive ? '#E5EDE7' : '#F0E5E5' }]}><Ionicons name={t.type === 'ADJUSTMENT' ? 'options-outline' : t.type === 'REFUND' ? 'arrow-undo-outline' : positive ? 'arrow-down-outline' : 'arrow-up-outline'} size={20} color={color}/></View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={styles.historyLine}>
                      <Text style={styles.historyOperationName}>{names[t.type] || t.type}</Text>
                      <Text style={[styles.historyOperationAmount, { color }]} numberOfLines={1} adjustsFontSizeToFit>{positive ? '+' : ''}{money(t.amount)}</Text>
                    </View>
                    <View style={[styles.historyLine, { marginTop: 3 }]}>
                      <Text style={[styles.historyDetail, { flex: 1, marginTop: 0 }]}>{description || note || '—'}</Text>
                      <Text style={[styles.historyDetail, { marginTop: 0 }]}>{new Date(t.operation_date).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Almaty', hour: '2-digit', minute: '2-digit' })}</Text>
                    </View>
                    {description && note && note !== description ? <Text style={styles.historyDetail}>{note}</Text> : null}
                  </View>
                </View>
              </View>;
            }}
            ListFooterComponent={moreLoading ? <ActivityIndicator style={{ margin: 16 }}/> : moreError ? <Pressable onPress={() => cursor && void fetchHistory(cursor)}><Text style={styles.deleteText}>{moreError} · Повторить</Text></Pressable> : cursor ? <Pressable onPress={() => void fetchHistory(cursor)} style={{ padding: 12 }}><Text style={{ textAlign: 'center', color: '#666' }}>Загрузить ещё</Text></Pressable> : history.length > 0 ? <Text style={{ textAlign: 'center', color: '#888', padding: 12 }}>Все операции загружены</Text> : null}
          />
        </SafeAreaView>
      </SafeAreaProvider> : <KeyboardAvoidingView style={styles.bottomSheetOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>

        <Pressable style={styles.bottomSheetBackdrop} onPress={close} />
        <View style={[styles.bottomSheet, { paddingBottom: keyboardHeight ? 8 : Math.max(insets.bottom, 12) }]}>
          <View style={styles.sheetHandle} />
          <Text style={[styles.sheetTitle, { textAlign: 'center', marginBottom: 16 }]}>
            {formTitle}
          </Text>

          <ScrollView
            style={styles.sheetScroll}
            contentContainerStyle={{ paddingBottom: 8, gap: mode === 'transfer' && archiveFlow ? 12 : 16 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag">

            {mode === 'menu' && account && <>
              <View style={styles.menuItem}>
                <View style={styles.menuIcon}>
                  <Ionicons
                    name={account.type === 'CASH' ? 'wallet-outline' : 'card-outline'}
                    size={22}
                    color="#555" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.accountName}>
                    {account.name}
                  </Text>
                  <Text style={styles.accountType}>Текущий баланс</Text>
                </View>
                <Text
                  style={styles.cardBalance}
                  numberOfLines={1}
                  adjustsFontSizeToFit>
                  {money(account.balance)}
                </Text>
              </View>
              <View style={{ gap: 8 }}>
                {account.is_active !== false ? <>
                  {menuItem('Корректировка баланса', 'Увеличить или уменьшить остаток', 'options-outline', () => open('adjust', account))}
                  {account.has_history === false && balance(account) === 0 && menuItem('Начальный баланс', 'Внести первоначальный остаток', 'add-circle-outline', () => open('initial', account))}
                  {menuItem('Архивировать счёт', 'С сохранением истории операций', 'archive-outline', () => open('archive', account), true)}
                </> : menuItem('Восстановить счёт', 'Вернуть в активные счета', 'refresh-outline', () => open('restore', account))}
                {account.has_history === false && balance(account) === 0 && menuItem('Удалить счёт', 'Безвозвратное удаление', 'trash-outline', () => open('delete', account), true)}
              </View>
            </>}

            {(mode === 'create' || mode === 'edit') && <>
              <View>
                <Text style={styles.inputLabel}>НАЗВАНИЕ СЧЁТА</Text>
                <TextInput
                  style={styles.input}
                  value={name}
                  onChangeText={setName}
                  editable={!saving}
                  placeholder="Название счёта" />
              </View>
              <View>
                <Text style={styles.inputLabel}>ТИП СЧЁТА</Text>
                <View style={[styles.typeRow, { marginTop: 0, marginBottom: 0 }]}>
                  {(['KASPI', 'CASH'] as const).map(t => <Pressable
                    key={t}
                    disabled={saving}
                    onPress={() => setType(t)}
                    style={[styles.typeButton, type === t && styles.typeButtonSelected]}>
                    <Text style={[styles.typeButtonText, type === t && styles.typeButtonTextSelected]}>
                      {label(t)}
                    </Text>
                  </Pressable>)}
                </View>
              </View>
            </>}

            {mode === 'transfer' && (archiveFlow ? <>

              <View style={styles.remainderHero}>

                <Text style={styles.totalLabel}>Перевод со счёта «{source?.name}»</Text>

                <Text
                  style={styles.totalAmount}
                  numberOfLines={1}
                  adjustsFontSizeToFit>
                  {money(n)}
                </Text>

              </View>

              <View>

                <Text style={styles.inputLabel}>НА СЧЁТ</Text>

                <View style={{ gap: 8 }}>
                  {accounts.filter(a => a.id !== from).map(a => <Pressable
                    key={a.id}
                    disabled={saving}
                    onPress={() => setTo(a.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: to === a.id }}
                    style={[styles.remainderOption, to === a.id && styles.remainderSelected]}>

                    <View style={styles.menuIcon}>
                      <Ionicons
                        name={a.type === 'CASH' ? 'wallet-outline' : 'card-outline'}
                        size={20}
                        color="#555555" />
                    </View>

                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.accountName}>
                        {a.name}
                      </Text>
                      <Text style={styles.accountType}>
                        {money(a.balance)}
                      </Text>
                    </View>

                    <Ionicons
                      name={to === a.id ? 'checkmark-circle' : 'ellipse-outline'}
                      size={22}
                      color={to === a.id ? '#111111' : '#AAAAAA'} />

                  </Pressable>)}
                </View>

              </View>

              {target && validAmount && <View style={[styles.infoCard, { gap: 8 }]}>

                <Text style={styles.inputLabel}>ПОСЛЕ ПЕРЕВОДА</Text>

                <View style={styles.previewRow}>
                  <Text style={{ flex: 1, color: '#666666' }}>
                    {source?.name}
                  </Text>
                  <Text style={styles.accountName}>
                    {money(round(balance(source) - n))}
                  </Text>
                </View>

                <View style={styles.previewRow}>
                  <Text style={{ flex: 1, color: '#666666' }}>
                    {target.name}
                  </Text>
                  <Text style={styles.accountName}>
                    {money(round(balance(target) + n))}
                  </Text>
                </View>

              </View>}

            </> : <>
              <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 16 }}>
                {transferCard('from', source)}
                {transferCard('to', target)}
              </View>
              {transferPicker && <View style={{ gap: 8 }}>
                <Text style={styles.accountType}>{transferPicker === 'from' ? 'Выберите счёт списания' : 'Выберите счёт поступления'}</Text>
                {accounts.filter(a => a.id !== from && a.id !== to).length === 0 ? (
                  <Text style={styles.accountType}>Других доступных счетов нет. Можно поменять счета местами.</Text>
                ) : <ScrollView style={{ maxHeight: 224 }} nestedScrollEnabled keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
                  {accounts.filter(a => a.id !== from && a.id !== to).map(a => <Pressable key={a.id}
                    disabled={transferLocked} accessibilityRole="button"
                    onPress={() => { if (transferPicker === 'from') setFrom(a.id); else setTo(a.id); setTransferPicker(null); setError(''); }}
                    style={styles.menuItem}>
                    <View style={styles.menuIcon}><Ionicons name={a.type === 'CASH' ? 'wallet-outline' : 'card-outline'} size={20} color="#555555"/></View>
                    <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={2} style={styles.accountName}>{a.name}</Text><Text style={styles.accountType}>{label(a.type)}</Text></View>
                    <Text style={styles.cardBalance} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65}>{money(a.balance)}</Text>
                  </Pressable>)}
                </ScrollView>}
              </View>}
              <Pressable disabled={transferLocked || !source || !target} accessibilityRole="button" accessibilityLabel="Поменять счета местами"
                onPress={() => { setFrom(to); setTo(from); setTransferPicker(null); setError(''); }}
                style={styles.transferSwapNew}>
                <Ionicons name="swap-horizontal" size={18} color="#555555" />
                <Text style={{ fontSize: 13, fontWeight: '500', color: '#555555' }}>Поменять местами</Text>
              </Pressable>
              <View style={{ alignItems: 'center', gap: 8, paddingTop: 0, paddingBottom: 12  }}>
                <Text style={styles.accountType}>Сумма перевода</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%' }}>
                  <TextInput value={amount} onChangeText={value => { setAmount(value); setError(''); }} editable={!transferLocked}
                    onFocus={() => setTransferPicker(null)} keyboardType="decimal-pad" placeholder="0" placeholderTextColor="#AAAAAA"
                    accessibilityLabel="Сумма перевода" maxLength={13} style={styles.transferAmountNew}/>
                  <Text style={{ fontSize: 30, fontWeight: '700', color: amount ? '#111111' : '#AAAAAA' }}>₸</Text>
                </View>
                <Pressable disabled={transferLocked || !source || balance(source) <= 0} onPress={() => { setAmount(String(round(balance(source)))); setError(''); setTransferPicker(null); }} style={styles.transferAllNew}>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: '#555555' }}>Весь остаток</Text>
                </Pressable>
                {validAmount && source && n > balance(source) && <Text style={{ color: '#B83A3A', fontSize: 13 }}>Недостаточно средств</Text>}
              </View>
              {canTransfer && <View style={{ gap: 12 }}>
                <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: '#DDDDDD' }}/>
                <Text style={styles.accountType}>Баланс после перевода</Text>
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  {[{ a: source!, value: round(balance(source) - n) }, { a: target!, value: round(balance(target) + n) }].map((item, i) => <View key={item.a.id} style={{ flex: 1, minWidth: 0, alignItems: i === 0 ? 'flex-start' : 'flex-end', gap: 4 }}>
                    <Text numberOfLines={1} style={styles.accountName}>{item.a.name}</Text>
                    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={styles.accountBalance}>{money(item.value)}</Text>
                    <Text numberOfLines={1} style={{ fontSize: 12, color: i === 0 ? '#B83A3A' : '#397B54' }}>{i === 0 ? '−' : '+'}{money(n)}</Text>
                  </View>)}
                </View>
              </View>}
            </>)}


            {(mode === 'adjust' || mode === 'initial') && <>
              <View style={[styles.infoCard, { alignItems: 'center', padding: 16 }]}>
                <Text style={styles.accountType}>{account?.name} · Текущий баланс</Text>
                <Text style={[styles.accountBalance, { fontSize: 26, lineHeight: 32, marginTop: 6 }]}>
                  {money(balance(account))}
                </Text>
              </View>
              {mode === 'adjust' && <View>
                <Text style={styles.inputLabel}>ТИП КОРРЕКТИРОВКИ</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {(['INCREASE', 'DECREASE'] as const).map(d => <Pressable
                    key={d}
                    disabled={saving}
                    onPress={() => setDirection(d)}
                    style={[styles.typeButton, d === direction && { backgroundColor: '#111' }]}>
                    <Text style={[styles.typeButtonText, d === direction && styles.typeButtonTextSelected]}>
                      {d === 'INCREASE' ? '+ Увеличить' : '− Уменьшить'}
                    </Text>
                  </Pressable>)}
                </View>
              </View>}
            </>}

            {(mode === 'adjust' || mode === 'initial') && <>
              <View>
                <Text style={styles.inputLabel}>СУММА, ₸</Text>
                <TextInput
                  style={styles.input}
                  keyboardType="decimal-pad"
                  value={amount}
                  onChangeText={setAmount}
                  editable={!saving}
                  placeholder="0" />
              </View>
              {mode === 'adjust' && <View>
                <Text style={styles.inputLabel}>ПРИЧИНА КОРРЕКТИРОВКИ</Text>
                <TextInput
                  style={[styles.input, { height: 76, paddingTop: 12, paddingBottom: 12, textAlignVertical: 'top' }]}
                  multiline
                  value={reason}
                  onChangeText={setReason}
                  editable={!saving}
                  placeholder="Укажите причину" />
              </View>}
              {validAmount && <View style={[styles.infoCard, { gap: 10 }]}>
                  <View style={styles.previewRow}>
                    <Text style={styles.accountType}>Текущий баланс</Text>
                    <Text>
                      {money(balance(account))}
                    </Text>
                  </View>
                  <View style={styles.previewRow}>
                    <Text style={styles.accountType}>
                      {mode === 'initial' ? 'Пополнение' : 'Корректировка'}
                    </Text>
                    <Text style={{ color: direction === 'DECREASE' ? '#B83A3A' : '#397B54' }}>
                      {direction === 'DECREASE' ? '−' : '+'}
                      {money(n)}
                    </Text>
                  </View>
                  <View style={{ height: 1, backgroundColor: '#DDD' }} />
                  <View style={styles.previewRow}>
                    <Text style={styles.accountName}>Новый баланс</Text>
                    <Text style={[styles.accountBalance, nextBalance < 0 && { color: '#B83A3A' }]}>
                      {money(mode === 'initial' ? n : nextBalance)}
                    </Text>
                  </View>
              </View>}
            </>}

            {mode === 'archive' && <>
              <View style={{ alignItems: 'center', gap: 8 }}>
                <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: '#F1E5E5', alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons
                    name="archive-outline"
                    size={30}
                    color="#B83A3A" />
                </View>
                <Text style={styles.accountType}>{blockedArchive ? 'Остаток на счёте ' : ''}«{account?.name}»</Text>
                <Text style={[styles.accountBalance, { fontSize: 26, lineHeight: 32 }]}>
                  {money(balance(account))}
                </Text>
              </View>
              <Text style={[styles.modalText, { textAlign: 'center', marginBottom: 0 }]}>
                {blockedArchive ? accounts.length > 1 ? 'Для архивации счёта необходимо перевести оставшиеся средства на другой счёт. История операций будет сохранена.' : 'Создайте другой активный счёт, чтобы перевести остаток. История операций будет сохранена.' : 'Счёт будет скрыт из списка активных счетов. Все операции сохранятся, а счёт можно будет восстановить в любое время.'}
              </Text>
            </>}

            {(mode === 'delete' || mode === 'restore') && <Text style={styles.modalText}>«{account?.name}» · {money(balance(account))}. {mode === 'delete' ? 'Удаление возможно только без истории операций.' : 'Счёт снова будет доступен для операций.'}</Text>}

            {error ? <Text style={styles.deleteText}>
              {error}
            </Text> : null}

          </ScrollView>
          <View style={{ paddingTop: 8 }}>
            {blockedArchive ? button(accounts.length > 1 ? 'Перевести остаток' : 'Создать счёт', archiveTransfer) : mode === 'transfer' && !archiveFlow ? <Pressable disabled={saving || (!canTransfer && !request.current)} onPress={() => void submit()} style={[styles.saveButton, (!canTransfer || saving) && styles.disabledButton]}>{saving ? <ActivityIndicator color="white"/> : <Text style={styles.saveButtonText}>Перевести</Text>}</Pressable> : mode && mode !== 'menu' && button(({ create: 'Создать счёт', edit: 'Сохранить изменения', transfer: 'Перевести', adjust: 'Сохранить', initial: 'Внести', archive: 'Архивировать', delete: 'Удалить', restore: 'Восстановить' } as Record<string, string>)[mode], () => void submit(), mode === 'delete' || mode === 'archive')}
            <Pressable
              style={styles.sheetCancelButton}
              disabled={saving}
              onPress={close}>
              <Text style={styles.sheetCancelText}>Отмена</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>}

    </Modal>
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  transferCardNew: { borderRadius: 16, padding: 14, minHeight: 88, justifyContent: 'space-between', gap: 12 },
  transferSwapNew: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 36 },
  transferAmountNew: { fontSize: 36, fontWeight: '700', color: '#111111', textAlign: 'right', minWidth: 30, maxWidth: '85%', padding: 0, fontVariant: ['tabular-nums'] },
  transferAllNew: { backgroundColor: '#F1F1F1', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  remainderHero: { backgroundColor: '#111111', borderRadius: 16, padding: 16 },
  remainderOption: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, backgroundColor: '#F7F7F7', borderWidth: 1, borderColor: 'transparent' },
  remainderSelected: { borderColor: '#111111' },
  infoCard: { backgroundColor: '#F7F7F7', borderRadius: 14, padding: 14 },
  menuItem: { backgroundColor: '#F7F7F7', borderRadius: 14, padding: 14, minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 10 },
  menuIcon: { width: 40, height: 40, borderRadius: 10, backgroundColor: '#E7E6E4', alignItems: 'center', justifyContent: 'center' },
  historyPeriodHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 },
  historyTabs: { flexDirection: 'row', gap: 6, marginBottom: 12 },
  historySelected: { backgroundColor: '#111111' },
  historyTabText: { fontSize: 12, fontWeight: '600', color: '#555555' },
  historySelectedText: { color: '#FFFFFF' },
  historyLine: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 },
  historyOperationName: { flex: 1, fontSize: 14, lineHeight: 19, fontWeight: '600', color: '#111111' },
  historyOperationAmount: { maxWidth: '45%', fontSize: 14, lineHeight: 19, fontWeight: '600', textAlign: 'right' },
  historyScreen: { flex: 1, backgroundColor: '#FFFFFF' },
  historyHeader: { height: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 24, marginTop: 8, marginBottom: 16 },
  historyDate: { fontSize: 13, lineHeight: 18, fontWeight: '500', color: '#888888', marginBottom: 8, marginLeft: 2 },
  historyDetail: { fontSize: 12, lineHeight: 17, color: '#888888', marginTop: 2 },
  historyIcon: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  historyTitle: { flex: 1, textAlign: 'center', fontSize: 18, lineHeight: 24, fontWeight: '700', color: '#111' },
  historyRow: { backgroundColor: '#F7F7F7', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  filterButton: { flex: 1, backgroundColor: '#F1F1F1', borderRadius: 9, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  previewRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  content: {
    padding: 24,
    paddingBottom: 40,
  },
  header: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 28,
    position: 'relative',
  },
  backButtonContainer: {
    width: 44,
    height: 44,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  backButton: {
    fontSize: 20,
    lineHeight: 30,
    fontWeight: '300',
    color: '#111111',
  },
  headerTitle: {
    position: 'absolute',
    left: 44,
    right: 44,
    textAlign: 'center',
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    color: '#111111',
  },
  addButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonText: {
    color: '#FFFFFF',
    fontSize: 28,
    lineHeight: 30,
    fontWeight: '300',
  },
  totalCard: {
    padding: 20,
    marginBottom: 30,
    borderRadius: 16,
    backgroundColor: '#111111',
  },
  totalLabel: {
    color: '#AAAAAA',
    fontSize: 13,
    marginBottom: 6,
  },
  totalAmount: {
    color: '#FFFFFF',
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
  },
  sectionTitle: {
    marginLeft: 4,
    marginBottom: 10,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
  },
  loader: {
    marginTop: 36,
  },
  emptyCard: {
    padding: 20,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },
  emptyTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    color: '#111111',
    marginBottom: 6,
  },
  emptyText: {
    fontSize: 14,
    lineHeight: 20,
    color: '#777777',
    marginBottom: 18,
  },
  emptyButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    borderRadius: 10,
    backgroundColor: '#111111',
  },
  emptyButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  accountRow: {
    overflow: 'hidden',
    marginBottom: 10,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },
  accountSummary: {
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
  },
  accountIcon: {
    width: 42,
    height: 42,
    borderRadius: 11,
    backgroundColor: '#EAEAEA',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  accountDetails: {
    flex: 1,
    minWidth: 0,
    paddingRight: 8,
  },
  accountName: {
    color: '#111111',
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600',
  },
  accountType: {
    marginTop: 0,
    color: '#888888',
    fontSize: 12,
    lineHeight: 20,
  },
  accountBalance: {
    color: '#111111',
    fontSize: 19,
    lineHeight: 21,
    fontWeight: '700',
  },
  cardBalance: {
    color: '#111111',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    flexShrink: 1,
    maxWidth: '46%',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  accountActions: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EAEAEA',
  },
  accountActionButton: {
    flex: 1,
    height: 35,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountActionDivider: {
    width: StyleSheet.hairlineWidth,
    height: 20,
    backgroundColor: '#C8C8C8',
  },
  actionPressed: {
    opacity: 0.65,
  },
  editText: {
    color: '#208AEF',
    fontSize: 14,
    fontWeight: '600',
  },
  deleteText: {
    color: '#B42318',
    fontSize: 16,
    fontWeight: '600',
  },
  inputLabel: {
    marginBottom: 7,
    marginLeft: 2,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.7,
  },
  typeLabel: {
    marginTop: 15,
  },
  input: {
    height: 50,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#DDDDDD',
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    fontSize: 15,
    color: '#111111',
  },
  typeRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
    marginBottom: 18,
  },
  typeButton: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#EAEAEA',
  },
  typeButtonSelected: {
    backgroundColor: '#A33A3A',
  },
  typeButtonText: {
    color: '#333333',
    fontSize: 14,
    fontWeight: '600',
  },
  typeButtonTextSelected: {
    color: '#FFFFFF',
  },
  saveButton: {
    width: '100%',
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: '#111111',
  },
  saveButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  disabledButton: {
    opacity: 0.55,
  },
  /* BOTTOM SHEETS */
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
  sheetScrollContent: {
    paddingBottom: 4,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    marginBottom: 16,
    borderRadius: 2,
    backgroundColor: '#D5D5D5',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  sheetTitle: {
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '700',
    color: '#111111',
  },
  sheetSubtitle: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 18,
    color: '#777777',
  },
  sheetCloseButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAEAEA',
  },
  sheetCloseText: {
    fontSize: 26,
    lineHeight: 28,
    fontWeight: '300',
    color: '#555555',
  },
  sheetCancelButton: {
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  sheetCancelText: {
    color: '#666666',
    fontSize: 14,
    fontWeight: '600',
  },
  /* DELETE MODAL */
  replacementSheet: {
    maxHeight: '90%',
  },
  replacementContent: {
    paddingBottom: 8,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  deleteModal: {
    flexGrow: 0,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    maxHeight: '85%',
  },
  deleteModalContent: {
    padding: 20,
  },
  modalTitle: {
    fontSize: 21,
    lineHeight: 27,
    fontWeight: '700',
    color: '#111111',
    marginBottom: 8,
  },
  modalText: {
    fontSize: 14,
    lineHeight: 20,
    color: '#666666',
    marginBottom: 20,
  },
  modalSectionTitle: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: '#888888',
    marginBottom: 8,
  },
  transferOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#F7F7F7',
    marginBottom: 8,
  },
  transferName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },
  transferType: {
    marginTop: 3,
    fontSize: 13,
    color: '#777777',
  },
  transferArrow: {
    fontSize: 25,
    color: '#777777',
  },
  createReplacementButton: {
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#111111',
    alignItems: 'center',
    marginBottom: 8,
  },
  createReplacementText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  modalCancel: {
    padding: 14,
    alignItems: 'center',
  },
  modalCancelText: {
    color: '#666666',
    fontSize: 15,
    fontWeight: '600',
  },
});
