import {
  ActivityIndicator,
  Alert,
  Modal,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  EditIcon,
  CopyIcon,
} from '@/components/OrderActionIcons';

import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState, useRef } from 'react';
import { Ionicons } from '@expo/vector-icons';

import * as Clipboard from 'expo-clipboard';

import { useAuth } from '@/context/AuthContext';

import { SafeAreaView } from 'react-native-safe-area-context';

import {
  getOrders,
  updateOrderStatus,
  getTasksForOrder,
  repeatOrder,
  cancelOrder, deleteOrder, restoreOrder,
} from '@/services/ordersService';

import { ApiError } from '@/services/api';
import { Order } from '@/types/order';
import { Task } from '@/types/task';

import {
  Account,
  AccountType,
  createAccount,
  getAccounts,
} from '@/services/accountsService';

import {
  createPayment, updatePayment, deletePayment, getPaymentHistory, getRefundsForOrder, createRefund, updateRefund, deleteRefund, getRefundHistory,
  getPaymentsForOrder,
  Payment,
} from '@/services/paymentsService';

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

function getStatusColors(status: string) {
  switch (status) {
    case 'DRAFT':
      return {
        background: '#EAEAEA',
        text: '#555555',
      };

    case 'ACCEPTED':
      return {
        background: '#E8F1FA',
        text: '#286090',
      };

    case 'IN_PROGRESS':
      return {
        background: '#E8F1FA',
        text: '#286090',
      };

    case 'AWAITING_PICKUP':
      return {
        background: '#F4EFE2',
        text: '#806A2F',
      };

    case 'COMPLETED':
      return {
        background: '#E8F3EC',
        text: '#287044',
      };

    case 'CANCELLED':
      return {
        background: '#F3E8E8',
        text: '#A33A3A',
      };

    default:
      return {
        background: '#EAEAEA',
        text: '#555555',
      };
  }
}

function formatOrderDate(
  date: string | null | undefined
) {
  if (!date) {
    return '';
  }

  const parsedDate = new Date(date);

  if (Number.isNaN(parsedDate.getTime())) {
    return '';
  }

  const now = new Date();

  const today = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  );

  const tomorrow = new Date(today);

  tomorrow.setDate(
    tomorrow.getDate() + 1
  );

  const targetDay = new Date(
    parsedDate.getFullYear(),
    parsedDate.getMonth(),
    parsedDate.getDate()
  );

  if (
    targetDay.getTime() ===
    today.getTime()
  ) {
    return 'Сегодня';
  }

  if (
    targetDay.getTime() ===
    tomorrow.getTime()
  ) {
    return 'Завтра';
  }

  return parsedDate.toLocaleDateString(
    'ru-RU',
    {
      day: 'numeric',
      month: 'long',
    }
  );
}

function formatOrderTime(
  time: string | null | undefined
) {
  if (!time) {
    return '';
  }

  const parsedDate = new Date(
    `1970-01-01T${time}`
  );

  if (Number.isNaN(parsedDate.getTime())) {
    return time;
  }

  return parsedDate.toLocaleTimeString(
    'ru-RU',
    {
      hour: '2-digit',
      minute: '2-digit',
    }
  );
}

function formatPaymentDate(
  date: string
) {
  const parsedDate = new Date(date);

  if (Number.isNaN(parsedDate.getTime())) {
    return '';
  }

  return parsedDate.toLocaleDateString(
    'ru-RU',
    {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }
  );
}

function formatMoney(
  value: number | string | null | undefined
) {
  return Number(value ?? 0).toLocaleString(
    'ru-RU'
  );
}

function getTaskStatusLabel(
  status: string
) {
  switch (status) {
    case 'TODO':
      return 'К выполнению';

    case 'IN_PROGRESS':
      return 'В работе';

    case 'DONE':
      return 'Выполнено';

    default:
      return status;
  }
}

function getTaskStatusColors(
  status: string
) {
  switch (status) {
    case 'TODO':
      return {
        background: '#EAEAEA',
        text: '#555555',
      };

    case 'IN_PROGRESS':
      return {
        background: '#E8F1FA',
        text: '#286090',
      };

    case 'DONE':
      return {
        background: '#E8F3EC',
        text: '#287044',
      };

    default:
      return {
        background: '#EAEAEA',
        text: '#555555',
      };
  }
}

export default function OrderDetails() {
  const { id } =
    useLocalSearchParams<{
      id: string;
    }>();

  const { token } = useAuth();

  const [order, setOrder] =
    useState<Order | null>(null);

  const [loading, setLoading] =
    useState(true);

  const [tasks, setTasks] =
    useState<Task[]>([]);

  const [updatingStatus, setUpdatingStatus] =
    useState(false);

  const [repeatingOrder, setRepeatingOrder] = useState(false);

  const [payments, setPayments] =
    useState<Payment[]>([]);

  const [accounts, setAccounts] =
    useState<Account[]>([]);

  const [paymentModalVisible, setPaymentModalVisible] =
    useState(false);

  const [accountModalVisible, setAccountModalVisible] =
    useState(false);

  const [paymentAmount, setPaymentAmount] =
    useState('');

  const [selectedAccountId, setSelectedAccountId] =
    useState<string | null>(null);

  const [accountName, setAccountName] =
    useState('');

  const [accountType, setAccountType] =
    useState<AccountType>('KASPI');

  const [savingPayment, setSavingPayment] =
    useState(false);

  const [savingAccount, setSavingAccount] =
    useState(false);

  const [financeMode, setFinanceMode] = useState<'edit'|'delete'|'refund'|'history'|'editRefund'|'deleteRefund'|null>(null);
  const [financeRefund, setFinanceRefund] = useState<any>(null);
  const [financePayment, setFinancePayment] = useState<Payment|null>(null);
  const [financeAmount, setFinanceAmount] = useState('');
  const [financeAccount, setFinanceAccount] = useState('');
  const [financeDate, setFinanceDate] = useState('');
  const [financeNote, setFinanceNote] = useState('');
  const [financeReason, setFinanceReason] = useState('');
  const [financeError, setFinanceError] = useState('');
  const [financeBusy, setFinanceBusy] = useState(false);
  const [history, setHistory] = useState<any[]>([]);
  const [refunds, setRefunds] = useState<any[]>([]);
  const financeLock = useRef(false);
  const pendingFinance = useRef<{body:string;key:string}|null>(null);
  const keyFor = (body: string) => {
    if (pendingFinance.current && pendingFinance.current.body !== body) throw new Error('Предыдущий запрос мог сохраниться. Повторите его с прежними данными.');
    if (!pendingFinance.current) pendingFinance.current = {body,key:`finance-${Date.now()}-${Math.random().toString(36).slice(2)}`};
    return pendingFinance.current.key;
  };
  const clearFailedKey = (error: unknown) => { if (error instanceof ApiError && error.status >= 400 && error.status < 500 && !['OPERATION_IN_PROGRESS','IDEMPOTENCY_KEY_CONFLICT'].includes(error.code ?? '')) pendingFinance.current = null; };
  const actionLock = useRef(false);
  const paymentLock = useRef(false);
  const [paymentError, setPaymentError] = useState('');
  const [decision, setDecision] = useState<{kind: 'cancel' | 'delete' | 'restore' | 'complete'; data: any} | null>(null);
  const [refundType, setRefundType] = useState<'NONE' | 'FULL' | 'PARTIAL'>('NONE');
  const [refundAccountOpen, setRefundAccountOpen] = useState(false);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundAccount, setRefundAccount] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState('');
  const [completeTasks, setCompleteTasks] = useState(false);
  const refreshOrder = async () => {
    if (!token || !id) return;
    const [all, linked, paid, accts] = await Promise.all([getOrders(token), getTasksForOrder(token,id), getPaymentsForOrder(token,id), getAccounts(token)]);
    setOrder(all.find(o => o.id === id) ?? null);
    setTasks(linked); setPayments(paid); setAccounts(accts);
    setRefunds(await getRefundsForOrder(token,id));
  };
  const runDecision = async (kind: 'cancel' | 'delete' | 'restore' | 'complete', confirmed = false) => {
    if (!token || !order || actionLock.current) return;
    actionLock.current = true; setUpdatingStatus(true); setDecisionError('');
    try {
      const d = decision?.data;
      if (kind === 'cancel') {
        const amount = refundType === 'FULL' ? Number(d?.net_paid_amount) : Number(refundAmount.replace(',', '.'));
        if (confirmed && refundType !== 'NONE' && (!refundAccount || !Number.isFinite(amount) || amount <= 0 || (refundType === 'PARTIAL' && (amount >= Number(d.net_paid_amount) || !/^\d+(\.\d{1,2})?$/.test(refundAmount.replace(',', '.')))))) throw new Error('Укажите корректную сумму возврата и счёт');
        await cancelOrder(token, order.id, confirmed ? {confirm:true, refund_type:refundType, refund_amount:refundType === 'NONE' ? 0 : amount, refund_account_id:refundType === 'NONE' ? undefined : refundAccount!, expected_net_paid_amount:d.expected_net_paid_amount, expected_updated_at:d.expected_updated_at} : {});
      } else if (kind === 'delete') {
        await deleteOrder(token,order.id,confirmed ? {confirm:true,expected_updated_at:d.expected_updated_at,expected_task_ids:d.expected_task_ids} : {});
        setDecision(null); router.back(); return;
      } else if (kind === 'restore') {
        await restoreOrder(token,order.id,confirmed);
      } else {
        await updateOrderStatus(token,order.id,'COMPLETED',confirmed ? {confirm_unfinished_tasks:true,complete_unfinished_tasks:completeTasks} : {});
      }
      setDecision(null);
      await refreshOrder();
    } catch (error) {
      if (error instanceof ApiError && ['ORDER_CANCEL_CONFIRMATION_REQUIRED','ORDER_CANCELLATION_CHANGED','ORDER_DELETE_CONFIRMATION_REQUIRED','ORDER_DELETE_CHANGED','ORDER_RESTORE_CONFIRMATION_REQUIRED','ORDER_HAS_UNFINISHED_TASKS'].includes(error.code ?? '')) {
        setDecision({kind,data:error.data}); setRefundType('NONE'); setRefundAmount(''); setRefundAccount(null); setRefundAccountOpen(false); setCompleteTasks(false);
      } else if (confirmed) setDecisionError(error instanceof Error ? error.message : 'Не удалось выполнить операцию');
      else Alert.alert('Ошибка',error instanceof Error ? error.message : 'Не удалось выполнить операцию');
    } finally { actionLock.current = false; setUpdatingStatus(false); }
  };
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (event) => setKeyboardHeight(event.endCoordinates.height)
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardHeight(0)
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useFocusEffect(useCallback(() => {
    let active = true;
    const loadOrder = async () => {
      if (!token || !id) {
        return;
      }

      try {
        setLoading(true);

        const orders =
          await getOrders(token);

        const foundOrder =
          orders.find(
            (item) => item.id === id
          );

        if (!active) return;
        setOrder(
          foundOrder ?? null
        );

        const orderTasks =
          await getTasksForOrder(
            token,
            id
          );

        if (!active) return;
        setTasks(orderTasks);

        const orderPayments =
          await getPaymentsForOrder(
            token,
            id
          );

        if (!active) return;
        setPayments(
          orderPayments
        );

        const userAccounts =
          await getAccounts(token);

        if (!active) return;
        setAccounts(userAccounts);
        const rows = await getRefundsForOrder(token,id);
        if (active) setRefunds(rows);
      } catch (error) {
        if (!active) return;
        console.error(
          'Failed to load order:',
          error
        );

        Alert.alert(
          'Ошибка',
          'Не удалось загрузить заказ'
        );
      } finally {
        if (active) setLoading(false);
      }
    };

    loadOrder();
    return () => { active = false; };
  }, [token, id]));

  const handleStatusChange =
    async (status: string) => {
      if (
        !token ||
        !order ||
        updatingStatus
      ) {
        return;
      }

      if (status === 'COMPLETED') { await runDecision('complete'); return; }
      try {
        setUpdatingStatus(true);

        const updatedOrder =
          await updateOrderStatus(
            token,
            order.id,
            status
          );

        setOrder({
          ...order,
          ...updatedOrder,
        });
      } catch (error) {
        console.error(
          'Failed to update order status:',
          error
        );

        Alert.alert(
          'Ошибка',
          'Не удалось изменить статус заказа'
        );
      } finally {
        setUpdatingStatus(false);
      }
    };

  const handleRepeatOrder = () => {
    if (!token || !order || repeatingOrder) return;

    Alert.alert(
      'Повторить заказ?',
      'Будет создан новый черновик без даты, времени, оплаты и связанных задач.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Повторить',
          onPress: async () => {
            try {
              setRepeatingOrder(true);
              const newOrder = await repeatOrder(token, order.id, keyFor(JSON.stringify(['repeat',order.id])));
              pendingFinance.current=null;
              const result = newOrder as Order & {has_warnings?:boolean;warnings?:Record<string,unknown>};
              if(result.has_warnings){
                const labels:Record<string,string>={price_changes:'Цены обновлены',unavailable_products:'Недоступные товары исключены',unit_changes:'Единицы измерения изменены',portion_changes:'Размер порций изменён',name_changes:'Названия обновлены'};
                const details=Object.entries(result.warnings??{}).filter(([,v])=>Array.isArray(v)?v.length>0:!!v).map(([k,v])=>`${labels[k]??'Проверьте данные заказа'}${Array.isArray(v)?': '+v.map(x=>x.name??x.product_name??x.old_name??'товар').join(', '):''}`).join('\n');
                Alert.alert('Изменения в заказе',details+'\nПроверьте состав черновика.',[{text:'Открыть черновик',onPress:()=>router.push({pathname:'/order-details',params:{id:newOrder.id}})}],{cancelable:false}); return;
              }
              router.push({
                pathname: '/order-details',
                params: { id: newOrder.id },
              });
            } catch (error) {
              clearFailedKey(error);
              console.error('Failed to repeat order:', error);
              Alert.alert('Ошибка', 'Не удалось повторить заказ');
            } finally {
              setRepeatingOrder(false);
            }
          },
        },
      ]
    );
  };

  const handleCopyOffer =
    async () => {
      if (!order) {
        return;
      }

      const itemsText =
        order.items
          .map(
            (item) =>
              item.name +
              ' — ' +
              item.quantity +
              ' × ' +
              item.price +
              ' ₸'
          )
          .join('\n');

      const offerText =
        'Заказ для ' +
        (order.client_name ||
          'клиента') +
        '\n\n' +
        itemsText +
        '\n\nИтого: ' +
        order.total +
        ' ₸';

      await Clipboard.setStringAsync(
        offerText
      );

      Alert.alert(
        'Готово',
        'Предложение скопировано'
      );
    };

  const totalAmount =
    Number(order?.total || 0);

  const receivedAmount =
    payments.reduce(
      (sum, payment) =>
        sum +
        Number(payment.amount),
      0
    );

  const financial = order as (Order & {paid_amount?: number | string; refunded_amount?: number | string}) | null;
  const paidAmount = Math.max(0, receivedAmount - Number(financial?.refunded_amount ?? 0));
  const remainingAmount = order?.status === 'CANCELLED' || order?.status === 'DRAFT' ? 0 :
    Math.max(
      Math.round((totalAmount - paidAmount) * 100) / 100,
      0
    );

  const openPaymentModal =
    () => {
      setPaymentAmount('');
      setPaymentError('');

      setSelectedAccountId(
        accounts.find(a => a.is_active)?.id ?? null
      );

      setPaymentModalVisible(
        true
      );
    };

  const paymentValidation = (value: string) => {
    const normalized = value.trim().replace(',', '.');
    const amount = Number(normalized);
    if (!/^\d+(\.\d{1,2})?$/.test(normalized) || !Number.isFinite(amount) || amount <= 0) return 'Введите корректную сумму';
    if (amount > remainingAmount) return `Максимальная сумма оплаты — ${formatMoney(remainingAmount)} ₸`;
    return '';
  };
  const handleCreatePayment = async () => {
    if (!token || !order || paymentLock.current) return;
    const validation = paymentValidation(paymentAmount);
    if (validation) { setPaymentError(validation); return; }
    if (!accounts.some(a => a.id === selectedAccountId && a.is_active)) { setPaymentError('Выберите действующий счёт'); return; }
    paymentLock.current = true;
    setSavingPayment(true); setPaymentError('');
    try {
      const body = {account_id: selectedAccountId!, amount: Number(paymentAmount.replace(',', '.'))};
      const newPayment = await createPayment(token, order.id, body, keyFor(JSON.stringify(['create',order.id,body])));
      pendingFinance.current = null;
      setPayments(current => [newPayment, ...current]);
      Keyboard.dismiss(); setPaymentModalVisible(false);
      try { await refreshOrder(); } catch { /* Payment was already saved. */ }
    } catch (error) {
      clearFailedKey(error);
      setPaymentError(error instanceof Error ? error.message : 'Не удалось добавить оплату');
    } finally { paymentLock.current = false; setSavingPayment(false); }
  };

  const handleCreateAccount =
    async () => {
      if (
        !token ||
        savingAccount
      ) {
        return;
      }

      if (!accountName.trim()) {
        Alert.alert(
          'Ошибка',
          'Введите название счёта'
        );

        return;
      }

      try {
        setSavingAccount(
          true
        );

        const newAccount =
          await createAccount(
            token,
            {
              name:
                accountName.trim(),
              type: accountType,
            }
          );

        setAccounts(
          (current) => [
            ...current,
            newAccount,
          ]
        );

        setSelectedAccountId(
          newAccount.id
        );

        setAccountName('');

        setAccountType(
          'KASPI'
        );

        setAccountModalVisible(
          false
        );
      } catch (error) {
        console.error(
          'Failed to create account:',
          error
        );

        Alert.alert(
          'Ошибка',
          'Не удалось создать счёт'
        );
      } finally {
        setSavingAccount(
          false
        );
      }
    };

  const openFinance = async (mode: 'edit'|'delete'|'refund'|'history'|'editRefund'|'deleteRefund', payment: Payment|null = null, refund: any = null) => {
    if (!token || !order || financeLock.current) return;
    setFinanceRefund(refund); setFinancePayment(payment); setFinanceAmount(refund ? String(Math.abs(Number(refund.amount))) : payment ? String(Number(payment.amount)) : '');
    setFinanceAccount(refund?.account_id ?? payment?.account_id ?? accounts.find(a=>a.is_active)?.id ?? '');
    setFinanceDate((payment || refund) ? new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Almaty',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(refund?.operation_date ?? payment!.payment_date)) : '');
    setFinanceNote((payment as (Payment & {note?:string})|null)?.note ?? ''); setFinanceReason(''); setFinanceError(''); setFinanceMode(mode);
    if (mode === 'history') {setHistory([]); setFinanceBusy(true); financeLock.current=true; try {const [p,r] = await Promise.all([getPaymentHistory(token,order.id),getRefundHistory(token,order.id)]); setHistory([...(p as any[]).map(h=>({...h,kind:'payment'})),...(r as any[]).map(h=>({...h,kind:'refund'}))].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)));} catch(e){setFinanceError(e instanceof Error?e.message:'Не удалось загрузить историю');} finally {financeLock.current=false;setFinanceBusy(false);}}
  };
  const closeFinance = () => {if (!financeLock.current) {Keyboard.dismiss();setFinanceMode(null);}};
  const saveFinance = async () => {
    if (!token || !order || financeLock.current || !financeMode || financeMode==='history') return;
    const reason=financeReason.trim(), amount=Number(financeAmount.replace(',','.'));
    if (!reason) {setFinanceError('Укажите причину');return;}
    if (financeMode!=='delete' && financeMode!=='deleteRefund' && (!/^\d+(\.\d{1,2})?$/.test(financeAmount.trim().replace(',','.')) || amount<=0 || !Number.isFinite(amount))) {setFinanceError('Введите корректную сумму');return;}
    if (financeMode==='refund' && (amount>paidAmount || amount>Number(accounts.find(a=>a.id===financeAccount)?.balance??0))) {setFinanceError('Сумма превышает доступный остаток');return;}
    if (financeMode!=='delete' && financeMode!=='deleteRefund' && !financeAccount) {setFinanceError('Выберите счёт');return;}
    financeLock.current=true;setFinanceBusy(true);setFinanceError('');
    try {
      if (financeMode==='edit' && financePayment) {
        const originalDate = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Almaty',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(financePayment.payment_date));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(financeDate)) throw new Error('Дата в формате ГГГГ-ММ-ДД');
        const date = new Date(financeDate+'T12:00:00+05:00');
        if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==financeDate) throw new Error('Некорректная дата');
        const body={amount,account_id:financeAccount,note:financeNote.trim()||null,reason,...(financeDate!==originalDate?{payment_date:date.toISOString()}: {})};
        await updatePayment(token,financePayment.id,body,keyFor(JSON.stringify(['edit',financePayment.id,body])));
      } else if(financeMode==='delete' && financePayment) {
        const body={reason,confirm:true}; await deletePayment(token,financePayment.id,body,keyFor(JSON.stringify(['delete',financePayment.id,body])));
      } else if(financeMode==='editRefund' && financeRefund) {
        const originalDate = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Almaty',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(financeRefund.operation_date));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(financeDate)) throw new Error('Дата в формате ГГГГ-ММ-ДД');
        const date = new Date(financeDate+'T12:00:00+05:00');
        if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==financeDate) throw new Error('Некорректная дата');
        const body={amount,account_id:financeAccount,reason,...(financeDate!==originalDate?{operation_date:date.toISOString()}: {})};
        await updateRefund(token,financeRefund.id,body,keyFor(JSON.stringify(['editRefund',financeRefund.id,body])));
      } else if(financeMode==='deleteRefund' && financeRefund) {
        const body={reason,confirm:true}; await deleteRefund(token,financeRefund.id,body,keyFor(JSON.stringify(['deleteRefund',financeRefund.id,body])));
      } else if(financeMode==='refund') {
        const body={amount,account_id:financeAccount,reason,confirm:true}; await createRefund(token,order.id,body,keyFor(JSON.stringify(['refund',order.id,body])));
      }
      pendingFinance.current=null;Keyboard.dismiss();setFinanceMode(null);
      try {await refreshOrder();} catch {Alert.alert('Операция сохранена','Не удалось обновить данные. Откройте заказ заново.');}
    } catch(e){clearFailedKey(e);setFinanceError(e instanceof Error?e.message:'Не удалось выполнить операцию');} finally {financeLock.current=false;setFinanceBusy(false);}
  };
  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  if (!order) {
    return (
      <View style={styles.center}>
        <Text
          style={
            styles.notFoundTitle
          }
        >
          Заказ не найден
        </Text>

        <Pressable
          style={
            styles.backButton
          }
          onPress={() =>
            router.replace(
              '/orders'
            )
          }
        >
          <Text
            style={
              styles.backButtonText
            }
          >
            ← Вернуться к заказам
          </Text>
        </Pressable>
      </View>
    );
  }

  const statusColors =
    getStatusColors(
      order.status
    );

  const orderDate =
    formatOrderDate(
      order.order_date
    );

  const orderTime =
    formatOrderTime(
      order.order_time
    );

  const hasAdditionalInfo =
    Boolean(
      orderDate ||
      orderTime ||
      order.address ||
      order.delivery_type
    );

  const canEdit = [
    'DRAFT', 'ACCEPTED', 'IN_PROGRESS', 'AWAITING_PICKUP',
  ].includes(order.status);

  const hasDiscount =
    Boolean(
      order.discount_type &&
      order.discount_value
    );

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top']}>
    <ScrollView
      style={styles.container}
      contentContainerStyle={
        styles.contentContainer
      }
      showsVerticalScrollIndicator={
        false
      }
    >
      <View style={styles.navigationRow}>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Text style={styles.backButtonText}>←</Text>
        </Pressable>
        <View style={styles.navigationActions}>
          {canEdit && (
            <Pressable
              onPress={() => router.push({
                pathname: '/edit-order',
                params: { id: order.id },
              })}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Редактировать заказ"
            >
              <EditIcon size={26} color="#555555" />
            </Pressable>
          )}
        <Pressable
          onPress={handleRepeatOrder}
          disabled={repeatingOrder}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Повторить заказ"
        >
          {repeatingOrder ? (
            <ActivityIndicator size="small" color="#555555" />
          ) : (
            <Ionicons name="copy-outline" size={22} color="#555555" />
          )}
        </Pressable>
        </View>
      </View>

      {/* HEADER */}

      <View style={styles.header}>
        <View
          style={
            styles.headerMain
          }
        >
          <View
            style={
              styles.orderHeaderRow
            }
          >
            <Text
              style={
                styles.pageLabel
              }
            >
              ЗАКАЗ #{order.id.slice(0, 8)}
            </Text>

            <View
              style={[
                styles.statusBadge,
                {
                  backgroundColor:
                    statusColors.background,
                },
              ]}
            >
              <Text
                style={[
                  styles.statusBadgeText,
                  {
                    color:
                      statusColors.text,
                  },
                ]}
              >
                {getStatusLabel(
                  order.status
                )}
              </Text>
            </View>
          </View>

          <Text
            style={styles.client}
          >
            {order.client_name ||
              'Без клиента'}
          </Text>
        </View>
      </View>

      {/* ADDITIONAL INFORMATION */}

      <View
        style={
          styles.additionalInfoSection
        }
      >

        {!hasAdditionalInfo ? (
          <View
            style={
              styles.emptyCard
            }
          >
            <Text
              style={
                styles.emptyCardText
              }
            >
              Дополнительная информация
              отсутствует
            </Text>
          </View>
        ) : (
          <View
            style={
              styles.infoCard
            }
          >
            <Text
              style={
                styles.additionalInfoTitle
              }
            >
              Дополнительная информация:
            </Text>

            {(orderDate || orderTime) && (
              <View
                style={
                  styles.infoRow
                }
              >
                <Text
                  style={
                    styles.infoLabel
                  }
                >
                  ДАТА И ВРЕМЯ
                </Text>

                <Text
                  style={
                    styles.infoValue
                  }
                >
                  {orderDate || ''}
                  {orderTime
                    ? `${orderDate ? ', ' : ''}${orderTime}`
                    : ''}
                </Text>
              </View>
            )}

            {order.delivery_type && (
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>ПОЛУЧЕНИЕ ЗАКАЗА</Text>
                <Text style={styles.infoValue}>
                  {order.delivery_type === 'DELIVERY' ? 'Доставка' : 'Самовывоз'}
                </Text>
              </View>
            )}

            {order.address && (
              <View
                style={
                  styles.infoRow
                }
              >
                <Text
                  style={
                    styles.infoLabel
                  }
                >
                  АДРЕС
                </Text>

                <Text
                  style={
                    styles.infoValue
                  }
                >
                  {order.address}
                </Text>
              </View>
            )}

          </View>
        )}
      </View>

      {/* ACTIONS */}

      <View
        style={
          styles.actionRow
        }
      >
        {order.status === 'DRAFT' && (
          <Pressable
            style={[
              styles.primaryActionButton,
              updatingStatus &&
                styles.buttonDisabled,
            ]}
            onPress={() =>
              void handleStatusChange(
                'ACCEPTED'
              )
            }
            disabled={
              updatingStatus
            }
          >
            <Text
              style={
                styles.primaryActionText
              }
            >
              {updatingStatus
                ? 'Сохранение...'
                : 'Принять заказ'}
            </Text>
          </Pressable>
        )}

        {order.status === 'ACCEPTED' && (
          <Pressable
            style={[
              styles.primaryActionButton,
              updatingStatus &&
                styles.buttonDisabled,
            ]}
            onPress={() =>
              void handleStatusChange(
                'IN_PROGRESS'
              )
            }
            disabled={
              updatingStatus
            }
          >
            <Text
              style={
                styles.primaryActionText
              }
            >
              {updatingStatus
                ? 'Сохранение...'
                : 'Начать выполнение'}
            </Text>
          </Pressable>
        )}

        {order.status === 'IN_PROGRESS' && (
          <Pressable
            style={[
              styles.primaryActionButton,
              updatingStatus &&
                styles.buttonDisabled,
            ]}
            onPress={() =>
              void handleStatusChange(
                'AWAITING_PICKUP'
              )
            }
            disabled={
              updatingStatus
            }
          >
            <Text
              style={
                styles.primaryActionText
              }
            >
              {updatingStatus
                ? 'Сохранение...'
                : 'Заказ готов'}
            </Text>
          </Pressable>
        )}

        {order.status === 'AWAITING_PICKUP' && (
          <Pressable
            style={[
              styles.primaryActionButton,
              updatingStatus &&
                styles.buttonDisabled,
            ]}
            onPress={() =>
              void handleStatusChange(
                'COMPLETED'
              )
            }
            disabled={
              updatingStatus
            }
          >
            <Text
              style={
                styles.primaryActionText
              }
            >
              {updatingStatus
                ? 'Сохранение...'
                : 'Завершить заказ'}
            </Text>
          </Pressable>
        )}

        {(order.status === 'COMPLETED' ||
          order.status === 'CANCELLED') && (
          <View
            style={
              styles.finishedStatusButton
            }
          >
            <Text
              style={
                styles.finishedStatusButtonText
              }
            >
              {order.status ===
              'COMPLETED'
                ? 'Заказ завершён'
                : 'Заказ отменён'}
            </Text>
          </View>
        )}

        {order.status !== 'COMPLETED' &&
          order.status !== 'CANCELLED' && (
            <Pressable
              style={[
                styles.cancelButton,
                updatingStatus &&
                  styles.buttonDisabled,
              ]}
              onPress={() => void runDecision(order.status === 'DRAFT' ? 'delete' : 'cancel')}
              disabled={
                updatingStatus
              }
            >
              <Text
                style={
                  styles.cancelButtonText
                }
              >
                {order.status === 'DRAFT' ? 'Удалить' : 'Отменить'}
              </Text>
            </Pressable>
          )}
      </View>

      {order.status === 'COMPLETED' && <Pressable style={styles.copyButton} disabled={updatingStatus} onPress={() => void runDecision('restore')}><Text style={styles.copyButtonText}>Восстановить заказ</Text></Pressable>}
      <Modal visible={decision !== null} transparent animationType="slide" onRequestClose={() => {if (!actionLock.current) {Keyboard.dismiss(); setDecision(null);}}}>
        <View style={styles.modalOverlay}>
          <ScrollView style={[styles.modalContent,{flexGrow:0}]} contentContainerStyle={{paddingBottom: keyboardHeight > 0 ? keyboardHeight + 24 : 24}} keyboardShouldPersistTaps="handled" bounces={false}>
            {decision?.kind === 'cancel' && <View style={styles.refundHandle}/>}
            <Text style={styles.modalTitle}>{decision?.kind === 'cancel' ? 'Отмена заказа' : decision?.kind === 'delete' ? 'Удалить черновик?' : decision?.kind === 'restore' ? 'Восстановить заказ?' : 'Завершить заказ?'}</Text>
            {decision?.kind === 'cancel' && <>
              {Number(decision.data.net_paid_amount) > 0 ? <>
                <View style={styles.refundHero}>
                  <Text style={styles.emptyCardText}>Получено за вычетом возвратов</Text>
                  <Text style={styles.refundHeroAmount}>{formatMoney(decision.data.net_paid_amount)} ₸</Text>
                </View>
                <View style={styles.refundSegments}>
                  {(['NONE','PARTIAL','FULL'] as const).map(type => <Pressable key={type} disabled={updatingStatus} accessibilityRole="button" accessibilityState={{selected:refundType === type}} style={[styles.refundSegment, refundType === type && styles.refundSegmentActive]} onPress={() => {setRefundType(type); setRefundAccountOpen(false); setDecisionError(''); Keyboard.dismiss();}}>
                    <Text style={[styles.refundSegmentText, refundType === type && {color:'#111111',fontWeight:'600'}]}>{type === 'NONE' ? 'Без возврата' : type === 'PARTIAL' ? 'Частично' : 'Полностью'}</Text>
                  </Pressable>)}
                </View>
                {refundType !== 'NONE' && <>
                  <Text style={styles.modalLabel}>СУММА ВОЗВРАТА</Text>
                  {refundType === 'PARTIAL' ? <TextInput style={styles.input} value={refundAmount} onChangeText={v => {setRefundAmount(v); setDecisionError('');}} keyboardType="decimal-pad" placeholder="0 ₸" editable={!updatingStatus}/> : <View style={styles.refundField}><Text style={styles.infoValue}>{formatMoney(decision.data.net_paid_amount)} ₸</Text></View>}
                  <Text style={styles.modalLabel}>СО СЧЁТА</Text>
                  <Pressable disabled={updatingStatus} style={styles.refundField} onPress={() => {Keyboard.dismiss(); setRefundAccountOpen(v => !v);}}>
                    <View style={{flex:1}}><Text style={styles.infoValue}>{accounts.find(a => a.id === refundAccount && a.is_active)?.name ?? 'Выбрать счёт'}</Text>{accounts.some(a => a.id === refundAccount && a.is_active) && <Text style={styles.accountTypeText}>Баланс: {formatMoney(accounts.find(a => a.id === refundAccount)?.balance)} ₸</Text>}</View>
                    <Ionicons name={refundAccountOpen ? 'chevron-up' : 'chevron-down'} size={18} color="#777777"/>
                  </Pressable>
                  {refundAccountOpen && <View style={styles.refundAccountList}>{accounts.filter(a => a.is_active).map(a => <Pressable key={a.id} disabled={updatingStatus} style={styles.refundAccountRow} onPress={() => {setRefundAccount(a.id); setRefundAccountOpen(false); setDecisionError('');}}><View style={{flex:1}}><Text style={styles.infoValue}>{a.name}</Text><Text style={styles.accountTypeText}>{formatMoney(a.balance)} ₸</Text></View>{refundAccount === a.id && <Ionicons name="checkmark" size={20} color="#111111"/>}</Pressable>)}</View>}
                  {!accounts.some(a => a.is_active) && <Text style={styles.formError}>Нет действующих счетов</Text>}
                </>}
                <View style={styles.refundRetained}><Text style={styles.emptyCardText}>Останется у вас</Text><Text style={styles.infoValue}>{formatMoney(Math.max(0,Number(decision.data.net_paid_amount) - (refundType === 'FULL' ? Number(decision.data.net_paid_amount) : refundType === 'PARTIAL' ? Math.max(0,Number(refundAmount.replace(',', '.')) || 0) : 0)))} ₸</Text></View>
              </> : <Text style={styles.emptyCardText}>Заказ будет отменён. Оплаты нет.</Text>}
              <View style={styles.refundHint}><Ionicons name="information-circle-outline" size={16} color="#888888"/><Text style={[styles.emptyCardText,{flex:1}]}>Задачи сохранятся{decision.data.shared_tasks?.length ? ` · общих: ${decision.data.shared_tasks.length}` : ''}{decision.data.unfinished_tasks?.length ? ` · незавершённых: ${decision.data.unfinished_tasks.length}` : ''}</Text></View>
            </>}
            {decision?.kind === 'delete' && <Text style={styles.emptyCardText}>Черновик будет удалён окончательно. Связанные задачи сохранятся.</Text>}
            {decision?.kind === 'restore' && <Text style={styles.emptyCardText}>Заказ вернётся в статус «{getStatusLabel(decision.data.restored_status)}». Оплата и задачи сохранятся.</Text>}
            {decision?.kind === 'complete' && <><Text style={styles.emptyCardText}>Есть незавершённые задачи. Общие задачи не будут изменены.</Text>{(decision.data.unfinished_tasks ?? []).map((t: Task) => <Text key={t.id} style={styles.infoValue}>{t.title}</Text>)}{decision.data.can_complete_independent_tasks && <Pressable disabled={updatingStatus} style={styles.accountOption} onPress={() => setCompleteTasks(v => !v)}><Text style={styles.accountOptionText}>{completeTasks ? '✓' : '○'} Завершить задачи только этого заказа</Text></Pressable>}</>}
            {!!decisionError && <Text style={styles.cancelButtonText}>{decisionError}</Text>}
            <View style={styles.modalButtons}><Pressable disabled={updatingStatus} style={styles.modalCancelButton} onPress={() => setDecision(null)}><Text style={styles.modalCancelText}>Назад</Text></Pressable><Pressable disabled={updatingStatus} style={[styles.modalSaveButton, decision?.kind === 'cancel' && {backgroundColor:'#B83A3A'}]} onPress={() => {Keyboard.dismiss(); if(decision) void runDecision(decision.kind,true);}}><Text style={styles.modalSaveText}>{updatingStatus ? 'Подождите...' : decision?.kind === 'cancel' ? 'Отменить заказ' : 'Подтвердить'}</Text></Pressable></View>
          </ScrollView>
        </View>
      </Modal>
      {/* TASKS */}

      <View
        style={
          styles.section
        }
      >
        <Text
          style={
            styles.sectionHeader
          }
        >
          СВЯЗАННЫЕ ЗАДАЧИ
        </Text>

        {tasks.length === 0 ? (
          <View
            style={
              styles.emptyCard
            }
          >
            <Text
              style={
                styles.emptyCardTitle
              }
            >
              Нет связанных задач
            </Text>

            <Text
              style={
                styles.emptyCardText
              }
            >
              Для этого заказа пока
              нет задач.
            </Text>
          </View>
        ) : (
          tasks.map((task) => {
            const taskColors =
              getTaskStatusColors(
                task.status
              );

            return (
              <Pressable
                key={task.id}
                style={
                  styles.taskCard
                }
                onPress={() =>
                  router.push({
                    pathname:
                      '/task-details',
                    params: {
                      id: task.id,
                    },
                  })
                }
              >
                <View
                  style={
                    styles.taskCardMain
                  }
                >
                  <Text
                    style={
                      styles.taskTitle
                    }
                    numberOfLines={2}
                  >
                    {task.title}
                  </Text>

                  {task.deadline && (
                    <Text
                      style={
                        styles.taskDeadline
                      }
                    >
                      Срок:{' '}
                      {new Date(
                        task.deadline
                      ).toLocaleString(
                        'ru-RU',
                        {
                          day: 'numeric',
                          month: 'long',
                          hour: '2-digit',
                          minute: '2-digit',
                        }
                      )}
                    </Text>
                  )}
                </View>

                <View
                  style={[
                    styles.taskBadge,
                    {
                      backgroundColor:
                        taskColors.background,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.taskBadgeText,
                      {
                        color:
                          taskColors.text,
                      },
                    ]}
                  >
                    {getTaskStatusLabel(
                      task.status
                    )}
                  </Text>
                </View>
              </Pressable>
            );
          })
        )}
      </View>

      {/* PRODUCTS */}

      <View
        style={
          styles.section
        }
      >
        <Text
          style={
            styles.sectionHeader
          }
        >
          ТОВАРЫ
        </Text>

        <View
          style={
            styles.itemsCard
          }
        >
          {order.items.map(
            (item, index) => (
              <View
                key={item.id}
                style={[
                  styles.item,
                  index ===
                    order.items.length - 1 &&
                    styles.itemLast,
                ]}
              >
                <View
                  style={
                    styles.itemMain
                  }
                >
                  <Text
                    style={
                      styles.itemName
                    }
                    numberOfLines={2}
                  >
                    {item.name}
                  </Text>

                  <Text
                    style={
                      styles.itemDetails
                    }
                  >
                    {item.quantity} ×{' '}
                    {formatMoney(
                      item.price
                    )}{' '}
                    ₸
                  </Text>
                </View>

                <Text
                  style={
                    styles.itemTotal
                  }
                >
                  {formatMoney(
                    Number(item.quantity) *
                      Number(item.price)
                  )}{' '}
                  ₸
                </Text>
              </View>
            )
          )}
        </View>

        {/* TOTAL */}

        <View
          style={
            styles.totalCard
          }
        >
          {hasDiscount && (
            <>
              <View
                style={
                  styles.summaryRow
                }
              >
                <Text
                  style={
                    styles.summaryLabel
                  }
                >
                  Сумма товаров
                </Text>

                <Text
                  style={
                    styles.summaryValue
                  }
                >
                  {formatMoney(
                    order.subtotal
                  )}{' '}
                  ₸
                </Text>
              </View>

              <View
                style={
                  styles.summaryRow
                }
              >
                <Text
                  style={
                    styles.summaryLabel
                  }
                >
                  Скидка
                </Text>

                <Text
                  style={
                    styles.discountValue
                  }
                >
                  −
                  {order.discount_type ===
                  'PERCENT'
                    ? `${order.discount_value}%`
                    : `${formatMoney(
                        order.discount_value
                      )} ₸`}
                </Text>
              </View>

              <View
                style={
                  styles.totalDivider
                }
              />
            </>
          )}

          <View
            style={
              styles.summaryRow
            }
          >
            <Text
              style={
                styles.totalLabel
              }
            >
              Итого
            </Text>

            <Text
              style={
                styles.total
              }
            >
              {formatMoney(
                order.total
              )}{' '}
              ₸
            </Text>
          </View>
        </View>
      </View>

      {/* COPY OFFER */}

      <Pressable
        style={
          styles.copyButton
        }
        onPress={
          handleCopyOffer
        }
      >
        <Text
          style={
            styles.copyButtonText
          }
        >
          Скопировать предложение
        </Text>
      </Pressable>

      {/* PAYMENTS */}

      <View
        style={
          styles.section
        }
      >
        <Text
          style={
            styles.sectionHeader
          }
        >
          ОПЛАТА
        </Text>

        <View
          style={
            styles.paymentSummary
          }
        >
          <View
            style={
              styles.paymentSummaryItem
            }
          >
            <Text
              style={
                styles.paymentSummaryLabel
              }
            >
              Итого
            </Text>

            <Text
              style={
                styles.paymentSummaryValue
              }
            >
              {formatMoney(
                totalAmount
              )}{' '}
              ₸
            </Text>
          </View>

          <View
            style={
              styles.paymentSummaryItem
            }
          >
            <Text
              style={
                styles.paymentSummaryLabel
              }
            >
              Оплачено
            </Text>

            <Text
              style={
                styles.paymentSummaryValue
              }
            >
              {formatMoney(
                paidAmount
              )}{' '}
              ₸
            </Text>
          </View>

          <View
            style={
              styles.paymentSummaryItem
            }
          >
            <Text
              style={
                styles.paymentSummaryLabel
              }
            >
              Остаток
            </Text>

            <Text
              style={
                styles.paymentRemaining
              }
            >
              {formatMoney(
                remainingAmount
              )}{' '}
              ₸
            </Text>
          </View>
        </View>

        {order.status !== 'DRAFT' && order.status !== 'CANCELLED' && remainingAmount > 0 && <Pressable
          style={
            styles.addPaymentButton
          }
          onPress={
            openPaymentModal
          }
        >
          <Text
            style={
              styles.addPaymentButtonText
            }
          >
            + Добавить оплату
          </Text>
        </Pressable>}

        {payments.length === 0 ? (
          <View
            style={
              styles.emptyPaymentCard
            }
          >
            <Text
              style={
                styles.emptyPaymentText
              }
            >
              Платежей пока нет
            </Text>
          </View>
        ) : (
          <View
            style={
              styles.paymentsList
            }
          >
            {payments.map(
              (payment) => (
                <View
                  key={
                    payment.id
                  }
                  style={
                    styles.paymentCard
                  }
                >
                  <View
                    style={
                      styles.paymentMain
                    }
                  >
                    <Text
                      style={
                        styles.paymentAmount
                      }
                    >
                      {formatMoney(
                        payment.amount
                      )}{' '}
                      ₸
                    </Text>

                    <Text
                      style={
                        styles.paymentAccount
                      }
                    >
                      {
                        payment.account_name
                      }
                    </Text>
                  </View>

                  <Text
                    style={
                      styles.paymentDate
                    }
                  >
                    {formatPaymentDate(
                      payment.payment_date
                    )}
                  </Text>
                    <Pressable hitSlop={10} onPress={()=>Alert.alert('Оплата',`${formatMoney(payment.amount)} ₸`,[{text:'Изменить',onPress:()=>void openFinance('edit',payment)},{text:'Удалить',style:'destructive',onPress:()=>void openFinance('delete',payment)},{text:'Отмена',style:'cancel'}])}><Ionicons name="ellipsis-horizontal" size={22} color="#555555"/></Pressable>
                </View>
              )
            )}
          </View>
        )}
      </View>

      {order.status !== 'DRAFT' && <View style={{gap:12,marginBottom:16}}>
        {refunds.map(r=><View key={r.id} style={styles.paymentCard}><View style={styles.paymentMain}><Text style={[styles.paymentAmount,{color:'#B83A3A'}]}>−{formatMoney(Math.abs(Number(r.amount)))} ₸</Text><Text style={styles.paymentAccount}>Возврат · {r.account_name}</Text><Text style={styles.paymentAccount}>{r.reason}</Text></View><Text style={styles.paymentDate}>{formatPaymentDate(r.operation_date)}</Text><Pressable hitSlop={10} onPress={()=>Alert.alert('Возврат',`${formatMoney(Math.abs(Number(r.amount)))} ₸`,[{text:'Изменить',onPress:()=>void openFinance('editRefund',null,r)},{text:'Удалить',style:'destructive',onPress:()=>void openFinance('deleteRefund',null,r)},{text:'Отмена',style:'cancel'}])}><Ionicons name="ellipsis-horizontal" size={22} color="#555555"/></Pressable></View>)}
        <View style={{flexDirection:'row',justifyContent:'space-between',gap:12}}>{paidAmount>0 && <Pressable onPress={()=>void openFinance('refund')}><Text style={styles.formError}>Вернуть оплату</Text></Pressable>}<Pressable onPress={()=>void openFinance('history')}><Text style={styles.fillAmount}>История изменений</Text></Pressable></View>
      </View>}
      <Modal visible={financeMode!==null} transparent animationType="slide" onRequestClose={closeFinance}>
        <View style={styles.modalOverlay}><ScrollView style={[styles.modalContent,{flexGrow:0}]} contentContainerStyle={{paddingBottom:keyboardHeight>0?keyboardHeight+24:24}} keyboardShouldPersistTaps="handled">
          <View style={styles.refundHandle}/><Text style={styles.modalTitle}>{financeMode==='editRefund'?'Изменить возврат':financeMode==='deleteRefund'?'Удалить возврат?':financeMode==='edit'?'Изменить оплату':financeMode==='delete'?'Удалить оплату?':financeMode==='refund'?'Возврат оплаты':'История изменений'}</Text>
          {financeMode==='history'? <>{financeBusy?<ActivityIndicator/>:history.length===0?<Text style={styles.emptyCardText}>Изменений пока нет</Text>:history.map(h=><View key={`${h.kind}-${h.id}`} style={styles.refundSummary}><Text style={styles.infoValue}>{h.kind==='refund'?(h.action==='DELETE'?'Возврат удалён':'Возврат изменён'):(h.action==='DELETE'?'Оплата удалена':'Оплата изменена')}</Text><Text style={styles.emptyCardText}>{formatPaymentDate(h.created_at)}</Text>{['old_data','new_data'].map(k=>h[k]&&<View key={k}><Text style={styles.modalLabel}>{k==='old_data'?'БЫЛО':'СТАЛО'}</Text><Text style={styles.infoValue}>{formatMoney(Math.abs(Number(h[k].amount)))} ₸</Text><Text style={styles.emptyCardText}>{accounts.find(a=>a.id===h[k].account_id)?.name??h[k].account_id} · {formatPaymentDate(h[k].payment_date ?? h[k].operation_date)}</Text>{!!h[k].note&&<Text style={styles.emptyCardText}>{h[k].note}</Text>}</View>)}<Text style={styles.emptyCardText}>Причина: {h.reason}</Text></View>)}</>:<>
          {financeMode==='deleteRefund'?<View style={styles.refundSummary}><Text style={styles.infoValue}>{formatMoney(Math.abs(Number(financeRefund?.amount ?? 0)))} ₸ · {financeRefund?.account_name}</Text><Text style={styles.emptyCardText}>Баланс счёта: +{formatMoney(Math.abs(Number(financeRefund?.amount ?? 0)))} ₸</Text><Text style={styles.infoValue}>Оплачено после исправления: {formatMoney(paidAmount+Math.abs(Number(financeRefund?.amount ?? 0)))} ₸</Text><Text style={styles.emptyCardText}>История сохранится. Статус заказа не изменится.</Text></View>:financeMode==='delete'?<Text style={styles.infoValue}>{formatMoney(financePayment?.amount)} ₸ · {financePayment?.account_name}. История сохранится.</Text>:<>
            {financeMode==='refund'&&<View style={styles.refundHero}><Text style={styles.emptyCardText}>Доступно к возврату</Text><Text style={styles.refundHeroAmount}>{formatMoney(paidAmount)} ₸</Text></View>}
            <Text style={styles.modalLabel}>СУММА</Text><TextInput style={styles.input} value={financeAmount} onChangeText={setFinanceAmount} keyboardType="decimal-pad" editable={!financeBusy}/>
            <Text style={styles.modalLabel}>СЧЁТ</Text>{accounts.filter(a=>a.is_active||a.id===financePayment?.account_id||a.id===financeRefund?.account_id).map(a=><Pressable key={a.id} disabled={financeBusy} style={[styles.accountOption,financeAccount===a.id&&styles.accountOptionSelected]} onPress={()=>setFinanceAccount(a.id)}><View style={{flex:1}}><Text style={styles.infoValue}>{a.name}</Text><Text style={styles.accountTypeText}>{formatMoney(a.balance)} ₸</Text></View>{financeAccount===a.id&&<Ionicons name="checkmark" size={20}/>}</Pressable>)}
            {financeMode==='editRefund'&&<><Text style={styles.modalLabel}>ДАТА ВОЗВРАТА</Text><TextInput style={styles.input} value={financeDate} onChangeText={setFinanceDate} placeholder="ГГГГ-ММ-ДД" editable={!financeBusy}/></>}{financeMode==='edit'&&<><Text style={styles.modalLabel}>ДАТА ОПЛАТЫ</Text><TextInput style={styles.input} value={financeDate} onChangeText={setFinanceDate} placeholder="ГГГГ-ММ-ДД" editable={!financeBusy}/><Text style={styles.modalLabel}>КОММЕНТАРИЙ</Text><TextInput style={styles.input} value={financeNote} onChangeText={setFinanceNote} editable={!financeBusy} placeholder="Необязательно"/></>}
          </>}
          <Text style={styles.modalLabel}>ПРИЧИНА</Text><TextInput style={[styles.input,{minHeight:64}]} multiline value={financeReason} onChangeText={setFinanceReason} editable={!financeBusy} placeholder="Укажите причину"/>
          {financeMode==='refund'&&<View style={styles.refundSummary}><Text style={styles.infoValue}>Останется оплачено: {formatMoney(Math.max(0,paidAmount-(Number(financeAmount.replace(',','.'))||0)))} ₸</Text><Text style={styles.emptyCardText}>Статус заказа не изменится</Text></View>}
          <Pressable disabled={financeBusy} style={[styles.modalSaveButton,{marginTop:16,flex:0},(financeMode==='delete'||financeMode==='deleteRefund')&&{backgroundColor:'#B83A3A'}]} onPress={()=>void saveFinance()}><Text style={styles.modalSaveText}>{financeBusy?'Сохранение...':financeMode==='deleteRefund'?'Удалить возврат':financeMode==='delete'?'Удалить оплату':financeMode==='refund'?'Вернуть оплату':'Сохранить изменения'}</Text></Pressable>
          </>}{!!financeError&&<Text style={styles.formError}>{financeError}</Text>}<Pressable disabled={financeBusy} style={[styles.modalCancelButton,{marginTop:12,flex:0}]} onPress={closeFinance}><Text style={styles.modalCancelText}>{financeMode==='history'?'Закрыть':'Отмена'}</Text></Pressable>
        </ScrollView></View>
      </Modal>
      {/* PAYMENT MODAL */}

      <Modal
        visible={
          paymentModalVisible || accountModalVisible
        }
        animationType="slide"
        transparent
        statusBarTranslucent
        onRequestClose={() =>
          setPaymentModalVisible(
            false
          )
        }
      >
        <View
          style={
            styles.modalOverlay
          }
        >
          {accountModalVisible ? (
          <ScrollView
            style={styles.modalContent}
            contentContainerStyle={{ paddingBottom: keyboardHeight > 0 ? keyboardHeight + 15 : 15 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <Text
              style={
                styles.modalTitle
              }
            >
              Новый счёт
            </Text>

            <Text
              style={
                styles.modalLabel
              }
            >
              НАЗВАНИЕ
            </Text>

            <TextInput
              style={
                styles.input
              }
              value={
                accountName
              }
              onChangeText={
                setAccountName
              }
              placeholder="Например, Kaspi мамы"
              placeholderTextColor="#999999"
            />

            <Text
              style={
                styles.modalLabel
              }
            >
              ТИП
            </Text>

            <View
              style={
                styles.accountTypeRow
              }
            >
              <Pressable
                style={[
                  styles.typeButton,
                  accountType ===
                    'KASPI' &&
                    styles.typeButtonSelected,
                ]}
                onPress={() =>
                  setAccountType(
                    'KASPI'
                  )
                }
              >
                <Text
                  style={[
                    styles.typeButtonText,
                    accountType ===
                      'KASPI' &&
                      styles.typeButtonTextSelected,
                  ]}
                >
                  Kaspi
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.typeButton,
                  accountType ===
                    'CASH' &&
                    styles.typeButtonSelected,
                ]}
                onPress={() =>
                  setAccountType(
                    'CASH'
                  )
                }
              >
                <Text
                  style={[
                    styles.typeButtonText,
                    accountType ===
                      'CASH' &&
                      styles.typeButtonTextSelected,
                  ]}
                >
                  Наличные
                </Text>
              </Pressable>
            </View>

            <View
              style={
                styles.modalButtons
              }
            >
              <Pressable
                style={
                  styles.modalCancelButton
                }
                onPress={() =>
                  setAccountModalVisible(
                    false
                  )
                }
              >
                <Text
                  style={
                    styles.modalCancelText
                  }
                >
                  Отмена
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.modalSaveButton,
                  savingAccount &&
                    styles.buttonDisabled,
                ]}
                onPress={
                  handleCreateAccount
                }
                disabled={
                  savingAccount
                }
              >
                <Text
                  style={
                    styles.modalSaveText
                  }
                >
                  {savingAccount
                    ? 'Сохранение...'
                    : 'Создать'}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
          ) : (
          <ScrollView
            style={styles.modalContent}
            contentContainerStyle={{ paddingBottom: keyboardHeight > 0 ? keyboardHeight + 15 : 15 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <Text
              style={
                styles.modalTitle
              }
            >
              Добавить оплату
            </Text>

            <View style={styles.refundSummary}>
              <Text style={styles.emptyCardText}>Осталось оплатить</Text>
              <Text style={styles.total}>{formatMoney(remainingAmount)} ₸</Text>
              <Pressable disabled={savingPayment} onPress={() => {setPaymentAmount(String(remainingAmount)); setPaymentError('');}}><Text style={styles.fillAmount}>Внести весь остаток</Text></Pressable>
            </View>
            <Text
              style={
                styles.modalLabel
              }
            >
              СУММА
            </Text>

            <TextInput
              style={
                styles.input
              }
              value={
                paymentAmount
              }
              onChangeText={value => { setPaymentAmount(value); setPaymentError(value ? paymentValidation(value) : ''); }}
              editable={!savingPayment}
              placeholder="Например, 10000"
              placeholderTextColor="#999999"
              keyboardType="decimal-pad"
            />
            {!!paymentError && <Text style={styles.formError}>{paymentError}</Text>}

            <Text
              style={
                styles.modalLabel
              }
            >
              СЧЁТ
            </Text>

            {accounts.length === 0 ? (
              <View>
                <View
                  style={
                    styles.noAccountsCard
                  }
                >
                  <Text
                    style={
                      styles.noAccountsTitle
                    }
                  >
                    Счетов пока нет
                  </Text>

                  <Text
                    style={
                      styles.noAccountsText
                    }
                  >
                    Создай счёт, чтобы
                    указать, куда поступила
                    оплата.
                  </Text>
                </View>

                <Pressable
                  style={
                    styles.secondaryModalButton
                  }
                  onPress={() =>
                    setAccountModalVisible(
                      true
                    )
                  }
                >
                  <Text
                    style={
                      styles.secondaryModalButtonText
                    }
                  >
                    + Добавить счёт
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View>
                {accounts
                  .filter(
                    (account) =>
                      account.is_active
                  )
                  .map(
                    (account) => (
                      <Pressable
                        key={
                          account.id
                        }
                        style={[
                          styles.accountOption,
                          selectedAccountId ===
                            account.id &&
                            styles.accountOptionSelected,
                        ]}
                        onPress={() =>
                          setSelectedAccountId(
                            account.id
                          )
                        }
                      >
                        <View
                          style={
                            styles.accountOptionMain
                          }
                        >
                          <Text
                            style={
                              styles.accountOptionText
                            }
                          >
                            {
                              account.name
                            }
                          </Text>

                          <Text
                            style={
                              styles.accountTypeText
                            }
                          >
                            {account.type ===
                            'KASPI'
                              ? 'Kaspi'
                              : 'Наличные'}
                          </Text>
                        </View>

                        {selectedAccountId ===
                          account.id && (
                          <Text
                            style={
                              styles.selectedMark
                            }
                          >
                            ✓
                          </Text>
                        )}
                      </Pressable>
                    )
                  )}

                <Pressable
                  style={
                    styles.secondaryModalButton
                  }
                  onPress={() =>
                    setAccountModalVisible(
                      true
                    )
                  }
                >
                  <Text
                    style={
                      styles.secondaryModalButtonText
                    }
                  >
                    + Добавить другой счёт
                  </Text>
                </Pressable>
              </View>
            )}

            <View
              style={
                styles.modalButtons
              }
            >
              <Pressable
                style={
                  styles.modalCancelButton
                }
                onPress={() =>
                  setPaymentModalVisible(
                    false
                  )
                }
              >
                <Text
                  style={
                    styles.modalCancelText
                  }
                >
                  Отмена
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.modalSaveButton,
                  (savingPayment ||
                    accounts.length ===
                      0) &&
                    styles.buttonDisabled,
                ]}
                onPress={
                  handleCreatePayment
                }
                disabled={
                  savingPayment ||
                  accounts.length === 0
                }
              >
                <Text
                  style={
                    styles.modalSaveText
                  }
                >
                  {savingPayment
                    ? 'Сохранение...'
                    : 'Добавить'}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
          )}
        </View>
      </Modal>

    </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  refundHandle: {width:34,height:4,borderRadius:2,backgroundColor:'#DADADA',alignSelf:'center',marginBottom:16},
  refundHero: {alignItems:'center',gap:6,paddingVertical:12,marginBottom:12},
  refundHeroAmount: {fontSize:30,fontWeight:'700',color:'#111111'},
  refundSegments: {flexDirection:'row',backgroundColor:'#F0F0F0',borderRadius:12,padding:3,marginBottom:8},
  refundSegment: {flex:1,minHeight:38,justifyContent:'center',alignItems:'center',borderRadius:9,paddingHorizontal:2},
  refundSegmentActive: {backgroundColor:'#FFFFFF',shadowColor:'#000000',shadowOpacity:0.08,shadowRadius:3,shadowOffset:{width:0,height:1}},
  refundSegmentText: {fontSize:12,color:'#777777',textAlign:'center'},
  refundField: {minHeight:48,flexDirection:'row',alignItems:'center',backgroundColor:'#F7F7F7',borderRadius:12,paddingHorizontal:14,paddingVertical:10},
  refundAccountList: {backgroundColor:'#F7F7F7',borderRadius:12,marginTop:6},
  refundAccountRow: {flexDirection:'row',alignItems:'center',padding:12,borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:'#E5E5E5'},
  refundRetained: {flexDirection:'row',alignItems:'center',justifyContent:'space-between',borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:'#E5E5E5',paddingTop:14,marginTop:16},
  refundHint: {flexDirection:'row',alignItems:'center',gap:6,marginTop:12},
  refundSummary: {backgroundColor:'#F7F7F7', borderRadius:16, padding:16, gap:6, marginVertical:10},
  refundOption: {flexDirection:'row', alignItems:'center', gap:12, padding:14, borderRadius:14, borderWidth:1, borderColor:'#E8E8E8', marginBottom:8},
  refundSelected: {borderColor:'#111111', backgroundColor:'#F7F7F7'},
  fillAmount: {fontSize:14, fontWeight:'600', color:'#286090', marginTop:4},
  formError: {color:'#B83A3A', fontSize:13, marginTop:6, marginBottom:8},

  navigationActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },

  navigationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },

  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  contentContainer: {
    padding: 24,
    paddingBottom: 15,
  },

  center: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },

  backButton: {
    alignSelf: 'flex-start',
    marginBottom: 24,
  },

  backButtonText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#555555',
  },

  header: {
    marginBottom: 20,
  },

  headerMain: {
    width: '100%',
  },

  orderHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },

  pageLabel: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
    marginRight: 12,
  },

  client: {
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '700',
    color: '#111111',
  },

  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },

  statusBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },

  additionalInfoSection: {
    marginBottom: 20,
  },

  sectionHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
    marginBottom: 10,
    marginLeft: 4,
  },

  infoCard: {
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },

  additionalInfoTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#222222',
    marginBottom: 16,
  },

  infoRow: {
    marginBottom: 16,
  },

  infoRowLast: {
    marginBottom: 0,
  },

  infoLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
    marginBottom: 5,
  },

  infoValue: {
    fontSize: 15,
    lineHeight: 21,
    color: '#222222',
    fontWeight: '500',
  },

  emptyCard: {
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },

  emptyCardTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#333333',
    marginBottom: 5,
  },

  emptyCardText: {
    fontSize: 14,
    lineHeight: 19,
    color: '#777777',
  },

  actionRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 8,
    marginBottom: 30,
  },

  primaryActionButton: {
    flex: 3,
    minHeight: 48,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
  },

  primaryActionText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },

  cancelButton: {
    flex: 2,
    minHeight: 48,
    paddingHorizontal: 8,
    borderRadius: 12,
    backgroundColor: '#F3E8E8',
    alignItems: 'center',
    justifyContent: 'center',
  },

  cancelButtonText: {
    color: '#A33A3A',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },

  finishedStatusButton: {
    flex: 3,
    minHeight: 48,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: '#EAEAEA',
    alignItems: 'center',
    justifyContent: 'center',
  },

  finishedStatusButtonText: {
    color: '#555555',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },

  buttonDisabled: {
    opacity: 0.55,
  },

  section: {
    marginBottom: 20,
  },

  taskCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
    marginBottom: 10,
  },

  taskCardMain: {
    flex: 1,
    paddingRight: 12,
  },

  taskTitle: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600',
    color: '#111111',
  },

  taskDeadline: {
    marginTop: 6,
    fontSize: 13,
    color: '#777777',
  },

  taskBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },

  taskBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },

  itemsCard: {
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    overflow: 'hidden',
  },

  item: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E5E5',
  },

  itemLast: {
    borderBottomWidth: 0,
  },

  itemMain: {
    flex: 1,
    paddingRight: 16,
  },

  itemName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: '#111111',
  },

  itemDetails: {
    marginTop: 4,
    fontSize: 13,
    color: '#777777',
  },

  itemTotal: {
    fontSize: 15,
    fontWeight: '600',
    color: '#222222',
  },

  totalCard: {
    marginTop: 10,
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },

  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },

  summaryLabel: {
    fontSize: 14,
    color: '#777777',
  },

  summaryValue: {
    fontSize: 14,
    color: '#555555',
    fontWeight: '500',
  },

  discountValue: {
    fontSize: 14,
    color: '#A33A3A',
    fontWeight: '500',
  },

  totalDivider: {
    height: 1,
    backgroundColor: '#E0E0E0',
    marginVertical: 6,
  },

  totalLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: '#222222',
  },

  total: {
    fontSize: 21,
    fontWeight: '700',
    color: '#111111',
  },

  copyButton: {
    width: '100%',
    paddingVertical: 16,
    borderRadius: 12,
    backgroundColor: '#F7F7F7',
    alignItems: 'center',
    marginBottom: 25,
    marginTop: 0,
  },

  copyButtonText: {
    color: '#444444',
    fontSize: 14,
    fontWeight: '600',
  },

  paymentSummary: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },

  paymentSummaryItem: {
    flex: 1,
  },

  paymentSummaryLabel: {
    fontSize: 12,
    color: '#888888',
  },

  paymentSummaryValue: {
    marginTop: 5,
    fontSize: 15,
    fontWeight: '600',
    color: '#222222',
  },

  paymentRemaining: {
    marginTop: 5,
    fontSize: 15,
    fontWeight: '700',
    color: '#111111',
  },

  addPaymentButton: {
    marginTop: 10,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#111111',
    alignItems: 'center',
  },

  addPaymentButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },

  emptyPaymentCard: {
    marginTop: 10,
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },

  emptyPaymentText: {
    fontSize: 14,
    color: '#777777',
  },

  paymentsList: {
    marginTop: 10,
  },

  paymentCard: {
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  paymentMain: {
    flex: 1,
    paddingRight: 12,
  },

  paymentAmount: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111111',
  },

  paymentAccount: {
    marginTop: 4,
    fontSize: 13,
    color: '#777777',
  },

  paymentDate: {
    fontSize: 12,
    color: '#888888',
  },

  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
  },

  modalContent: {
    backgroundColor: '#FFFFFF',
    padding: 24,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
  },

modalTitle: {
  fontSize: 22,
  fontWeight: '700',
  color: '#111111',
  marginBottom: 22,
  textAlign: 'center',
},

  modalLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
    marginBottom: 8,
  },

  input: {
    borderWidth: 1,
    borderColor: '#DDDDDD',
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 16,
    color: '#111111',
    marginBottom: 20,
  },

  noAccountsCard: {
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#F7F7F7',
    marginBottom: 10,
  },

  noAccountsTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333333',
    marginBottom: 4,
  },

  noAccountsText: {
    fontSize: 13,
    lineHeight: 18,
    color: '#777777',
  },

  accountOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    borderRadius: 12,
    marginBottom: 8,
    backgroundColor: '#FFFFFF',
  },

  accountOptionSelected: {
    borderColor: '#111111',
    backgroundColor: '#F7F7F7',
  },

  accountOptionMain: {
    flex: 1,
  },

  accountOptionText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#111111',
  },

  accountTypeText: {
    marginTop: 3,
    fontSize: 12,
    color: '#777777',
  },

  selectedMark: {
    fontSize: 20,
    fontWeight: '700',
    color: '#111111',
    marginLeft: 10,
  },

  secondaryModalButton: {
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#EAEAEA',
    alignItems: 'center',
    marginBottom: 8,
  },

  secondaryModalButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333333',
  },

  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 14,
  },

  modalCancelButton: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: '#EAEAEA',
  },

  modalCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333333',
  },

  modalSaveButton: {
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: '#111111',
  },

  modalSaveText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },

  accountTypeRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
  },

  typeButton: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#EAEAEA',
    alignItems: 'center',
  },

  typeButtonSelected: {
    backgroundColor: '#A33A3A',
  },

  typeButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#444444',
  },

  typeButtonTextSelected: {
    color: '#FFFFFF',
  },

  notFoundTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#222222',
    marginBottom: 18,
  },
});