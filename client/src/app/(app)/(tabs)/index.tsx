import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle } from 'react-native-svg';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState, useEffect } from 'react';

import { useAuth } from '@/context/AuthContext';
import { getOrders } from '@/services/ordersService';
import {
  getTasks,
  updateTaskStatus,
} from '@/services/tasksService';
import { ApiError } from '@/services/api';
import { Order } from '@/types/order';
import { Task, TaskStatus } from '@/types/task';

function formatDateKey(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type)?.value).join('-');
}

function getTodayDate() {
  return formatDateKey(new Date());
}

function orderDay(value?: string | null): string {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : formatDateKey(date);
}
function dayLabel(value: string) { return new Date(value + 'T12:00:00Z').toLocaleDateString('ru-RU', { timeZone: 'Asia/Almaty', day: 'numeric', month: 'long' }); }



function formatTime(
  time: string | null | undefined
) {
  if (!time) {
    return '';
  }

  const match = time.match(/^(\d{1,2}):(\d{2})/);

  if (!match) {
    return time;
  }

  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function formatDeadline(deadline: string) {
  const date = new Date(deadline);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return date.toLocaleTimeString('ru-RU', {
    timeZone: 'Asia/Almaty',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getOrderStatusLabel(status: string) {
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

function getTaskStatusLabel(status: TaskStatus) {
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

function getTaskOrdersText(task: Task) {
  if (!task.orders?.length) {
    return 'Без привязанных заказов';
  }

  if (task.orders.length === 1) {
    return (
      task.orders[0].client_name ||
      'Без клиента'
    );
  }

  if (task.orders.length === 2) {
    return task.orders
      .map(
        (order) =>
          order.client_name ||
          'Без клиента'
      )
      .join(' · ');
  }

  return `${task.orders.length} связанных заказа`;
}

export default function Today() {
  const { token } = useAuth();

  const [orders, setOrders] = useState<Order[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);

const [visibleTasksCount, setVisibleTasksCount] =
    useState(2);

  const [loading, setLoading] = useState(true);

  const [, setClock] = useState(0);
  useEffect(() => { const timer = setInterval(() => setClock(v => v + 1), 30000); return () => clearInterval(timer); }, []);
  const today = getTodayDate();
  const [chosen, setChosen] = useState<string | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const [filter, setFilter] = useState<'Все' | 'Заказы' | 'Задачи'>('Все');
  const selected = chosen ?? today;
  const monday = new Date(today + 'T12:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7 + weekOffset * 7);
  const days = Array.from({length: 7}, (_, i) => {
    const d = new Date(monday); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0,10);
  });

  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const generation = useRef(0);
  const loadToday = useCallback(async (refresh = false) => {
    const request = ++generation.current;
    if (refresh) {
  setAttentionOpen(false);
  setChosen(getTodayDate());
  setRefreshing(true);
}
    try {
      if (!token) return;
      const [ordersData, data] = await Promise.all([getOrders(token), getTasks(token)]);
      if (request === generation.current) {
        setOrders(ordersData);
        setTasks(data);
        setLoadError('');
      }
    } catch (error) {
      if (request === generation.current) setLoadError(error instanceof Error ? error.message : 'Не удалось загрузить данные');
    } finally {
      if (request === generation.current) { setLoading(false); setRefreshing(false); }
    }
  }, [token]);

  useFocusEffect(useCallback(() => {
  setAttentionOpen(false);
  setChosen(getTodayDate());
  void loadToday();

  return () => { generation.current++; };
}, [loadToday]));

  const handleTaskStatusChange = async (task: Task, status: TaskStatus) => {
    if (!token || task.status === status || lock.current) return;
    lock.current = true;
    setBusy(true);
    const finish = () => { lock.current = false; setBusy(false); };
    const submit = async (confirmation: { confirm?: boolean; expected_updated_at?: string; expected_order_ids?: string[] } = {}) => {
      try {
        const updated = await updateTaskStatus(token, task.id, status, confirmation);
        generation.current++;
        setRefreshing(false);
        setTasks(current => current.map(item => item.id === updated.id ? updated : item));
        finish();
        void loadToday();
      } catch (error) {
        if (error instanceof ApiError && ['TASK_RESTORE_CONFIRMATION_REQUIRED', 'SHARED_TASK_STATUS_CONFIRMATION_REQUIRED', 'TASK_STATUS_CHANGED'].includes(error.code ?? '')) {
          const data = error.data as { expected_updated_at?: string; expected_order_ids?: string[]; linked_orders_count?: number; is_shared?: boolean; is_restoring?: boolean };
          if (typeof data?.expected_updated_at !== 'string' || !Array.isArray(data.expected_order_ids)) {
            finish(); Alert.alert('Ошибка', 'Не удалось получить данные подтверждения'); return;
          }
          Alert.alert(data.is_restoring ? 'Восстановить задачу?' : 'Изменить статус задачи?',
            (error.code === 'TASK_STATUS_CHANGED' ? 'Данные изменились. Подтвердите повторно.\n' : '') +
            (data.is_shared ? `Связанных заказов: ${data.linked_orders_count ?? data.expected_order_ids.length}.\n` : '') + 'Статусы заказов не изменятся.',
            [{ text: 'Отмена', style: 'cancel', onPress: finish }, { text: 'Подтвердить', onPress: () => void submit({ confirm: true, expected_updated_at: data.expected_updated_at, expected_order_ids: data.expected_order_ids }) }], { cancelable: false });
          return;
        }
        finish();
        Alert.alert('Ошибка', error instanceof Error ? error.message : 'Не удалось изменить статус задачи');
      }
    };
    await submit();
  };

  const activeOrder = (o: Order) => ['ACCEPTED','IN_PROGRESS','AWAITING_PICKUP'].includes(o.status);
  // Past dates include the whole selected day; today and future dates
  // never count deadlines that have not actually passed.
  const overdueThrough = selected < today ? selected : today;
  const now = Date.now();
  const overdueOrder = (o: Order) => {
    const day = orderDay(o.order_date);
    if (!activeOrder(o) || !day || day > overdueThrough) return false;
    if (day < today) return true;
    return !!o.order_time && Date.parse(day + 'T' + formatTime(o.order_time) + ':00+05:00') < now;
  };
  const overdueTask = (t: Task) => {
    if (t.status === 'DONE' || !t.deadline) return false;
    const deadline = new Date(t.deadline);
    return deadline.getTime() < now && formatDateKey(deadline) <= overdueThrough;
  };
  const sortOrders = (a: Order,b: Order) => (orderDay(a.order_date) + (a.order_time ? formatTime(a.order_time) : '99:99')).localeCompare(orderDay(b.order_date) + (b.order_time ? formatTime(b.order_time) : '99:99')) || a.id.localeCompare(b.id);
  const sortTasks = (a: Task,b: Task) => Date.parse(a.deadline ?? '') - Date.parse(b.deadline ?? '') || a.id.localeCompare(b.id);
  const lateOrders = orders.filter(overdueOrder).sort(sortOrders);
  const lateTasks = tasks.filter(overdueTask).sort(sortTasks);
  const dayOrders = orders.filter(o => !['DRAFT','CANCELLED'].includes(o.status) && orderDay(o.order_date) === selected).sort(sortOrders);
  const dayTasks = tasks.filter(t => !!t.deadline && formatDateKey(new Date(t.deadline)) === selected).sort(sortTasks);
  const completed = dayOrders.filter(o => o.status === 'COMPLETED').length;
  const percent = dayOrders.length ? Math.round(completed / dayOrders.length * 100) : 0;
  const total = dayOrders.reduce((sum,o) => sum + Number(o.total ?? 0),0);
  const entries = [
    ...dayOrders.filter(o => filter !== 'Задачи').map(o => ({key:o.id, time:formatTime(o.order_time), done:o.status === 'COMPLETED', order:o, task:null as Task | null})),
    ...dayTasks.filter(t => filter !== 'Заказы').map(t => ({key:t.id, time:formatDeadline(t.deadline!), done:t.status === 'DONE', order:null as Order | null, task:t})),
  ].sort((a,b) => (a.time || '99:99').localeCompare(b.time || '99:99'));

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  const renderLate = (order: Order | null, task: Task | null) => {
    const date = order ? orderDay(order.order_date) : formatDateKey(new Date(task!.deadline!));
    const time = order ? formatTime(order.order_time) : formatDeadline(task!.deadline!);
    return (
      <Pressable key={(order ? 'o' : 't') + (order?.id ?? task!.id)}
        style={{backgroundColor:'#FFFFFF',borderRadius:12,padding:12,gap:5}}
        onPress={() => router.push({pathname:order?'/order-details':'/task-details',params:{id:order?.id ?? task!.id}})}>
        <View style={fresh.row}>
          <Text numberOfLines={1} style={{flex:1,fontSize:14,fontWeight:'600',color:'#222'}}>{order ? order.client_name || 'Без клиента' : task!.title}</Text>
          <Text style={{fontSize:12,color:'#888'}}>{order?'Заказ':'Задача'}</Text>
        </View>
        <View style={fresh.row}>
          <Text style={{flex:1,fontSize:12,color:'#888888'}}>{dayLabel(date)}{time ? ' · '+time : ''}</Text>
          <Ionicons name="chevron-forward" size={14} color="#AAA" />
        </View>
      </Pressable>
    );
  };
  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.contentContainer,{paddingBottom:30}]} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadToday(true)} />}>
      <Text style={styles.title}>{selected === today ? 'Сегодня' : dayLabel(selected)}</Text>
      <View style={fresh.row}>
        <Text style={[styles.date,{flex:1}]}>{new Date(days[0]+'T12:00:00Z').toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'Asia/Almaty'})}</Text>
        <Pressable hitSlop={10} onPress={()=>setWeekOffset(v=>v-1)}><Ionicons name="chevron-back" size={21} color="#777" /></Pressable>
        <Pressable hitSlop={10} onPress={()=>setWeekOffset(v=>v+1)}><Ionicons name="chevron-forward" size={21} color="#777" /></Pressable>
      </View>
      <View style={[fresh.row,{gap:6,marginTop:16}]}>{days.map((d,i)=><Pressable key={d} onPress={()=>setChosen(d)} style={[fresh.day,d===selected&&fresh.dark]}><Text style={{fontSize:12,color:d===selected?'#CCC':'#888'}}>{['Пн','Вт','Ср','Чт','Пт','Сб','Вс'][i]}</Text><Text style={{fontSize:18,fontWeight:'600',color:d===selected?'#FFF':'#222'}}>{Number(d.slice(-2))}</Text><View style={{width:4,height:4,borderRadius:2,backgroundColor:d===today?(d===selected?'#FFF':'#B83A3A'):'transparent'}}/></Pressable>)}</View>
      <View style={fresh.plan}>
        <View style={fresh.row}><View style={{flex:1,gap:5}}><Text style={fresh.lightText}>Заказов выполнено</Text><Text style={{fontSize:30,fontWeight:'700',color:'#FFF'}}>{completed} из {dayOrders.length}</Text></View><View style={{width:76,height:76,alignItems:'center',justifyContent:'center'}}><Svg width={76} height={76} viewBox="0 0 76 76" style={StyleSheet.absoluteFill}><Circle cx={38} cy={38} r={30} stroke="#505050" strokeWidth={5} fill="none"/>{percent>0&&<Circle cx={38} cy={38} r={30} stroke="#FFF" strokeWidth={5} fill="none" strokeDasharray={[188.5*percent/100,188.5]} strokeLinecap="round" rotation={-90} origin="38,38"/>}</Svg><Text style={{color:'#FFF',fontSize:16,fontWeight:'600'}}>{percent}%</Text></View></View>
        <View style={{height:1,backgroundColor:'#444'}}/><View style={fresh.row}><Text style={[fresh.lightText,{flex:1}]}>Стоимость заказов дня</Text><Text style={{color:'#FFF',fontSize:19,fontWeight:'600'}}>{total.toLocaleString('ru-RU')} ₸</Text></View>
      </View>
      <View style={[fresh.row,fresh.panel]}>{([{n:dayOrders.length,label:'Заказов',f:'Заказы'},{n:dayTasks.length,label:'Задачи',f:'Задачи'},{n:lateOrders.length+lateTasks.length,label:'Просрочено',f:'late'}] as const).map(item=><Pressable key={item.f} style={{flex:1,alignItems:'center',gap:5}} onPress={()=>{if(item.f==='late')setAttentionOpen(v=>!v);else {const f=item.f;setFilter(v=>v===f?'Все':f);}}}><Text style={{fontSize:27,fontWeight:'600',color:item.f==='late'?'#B83A3A':'#222'}}>{item.n}</Text><Text style={{fontSize:12,color:'#888'}}>{item.label}</Text></Pressable>)}</View>
      <View style={fresh.panel}><Pressable style={fresh.row} onPress={()=>setAttentionOpen(v=>!v)}><Ionicons name="alert-circle-outline" size={26} color="#B83A3A"/><View style={{flex:1,gap:5}}><Text style={{fontSize:16,fontWeight:'600',color:'#222'}}>Требуют внимания</Text><Text style={fresh.muted}>Заказы: {lateOrders.length} · Задачи: {lateTasks.length}</Text></View><Ionicons name={attentionOpen?'chevron-up':'chevron-down'} size={18} color="#222"/></Pressable>{attentionOpen&&<View style={{marginTop:12,gap:8}}>{lateOrders.map(o=>renderLate(o,null))}{lateTasks.map(t=>renderLate(null,t))}{!lateOrders.length&&!lateTasks.length&&<Text style={fresh.muted}>Просроченных дел нет</Text>}</View>}</View>
      {!!loadError&&<Pressable onPress={()=>void loadToday(true)}><Text style={styles.overdueText}>{loadError} · Повторить</Text></Pressable>}
      <Text style={[styles.sectionTitle,{marginTop:22,marginBottom:12}]}>Расписание дня</Text>
      <View style={[fresh.row,{backgroundColor:'#F5F5F5',borderRadius:12,padding:4,gap:4}]}>{(['Все','Заказы','Задачи'] as const).map(f=><Pressable key={f} onPress={()=>setFilter(f)} style={{flex:1,alignItems:'center',paddingVertical:9,borderRadius:9,backgroundColor:filter===f?'#222':'transparent'}}><Text style={{color:filter===f?'#FFF':'#777',fontWeight:'600',fontSize:13}}>{f}</Text></Pressable>)}</View>
      {!entries.length&&<View style={{alignItems:'center',padding:30,gap:10}}><Ionicons name="calendar-outline" size={30} color="#AAA"/><Text style={fresh.muted}>Нет запланированных дел</Text></View>}
      {entries.map(e=><View key={(e.order?'o':'t')+e.key} style={{flexDirection:'row',alignItems:'stretch',gap:9,marginTop:14}}><Text style={{width:43,paddingTop:14,fontSize:13,fontWeight:'500',color:e.done?'#999':'#222'}}>{e.time||'—'}</Text><View style={{width:10,alignSelf:'stretch',alignItems:'center',paddingTop:18}}><View style={{width:9,height:9,borderRadius:5,backgroundColor:e.done?'#BBB':'#B83A3A'}}/><View style={{width:1,flex:1,backgroundColor:'#E5E5E5'}}/></View><Pressable style={{flex:1,backgroundColor:e.done?'#F8F8F8':'#F3F3F3',borderRadius:16,padding:14,gap:8}} onPress={()=>router.push({pathname:e.order?'/order-details':'/task-details',params:{id:e.key}})}><View style={fresh.row}><Text style={{flex:1,fontSize:17,fontWeight:'600',color:e.done?'#888':'#222'}}>{e.order?(e.order.client_name||'Без клиента'):e.task?.title}</Text><Ionicons name={e.done?'checkmark-circle-outline':e.task?'list-outline':'chevron-forward'} size={18} color="#999"/></View><Text style={fresh.muted}>{e.order?e.order.items.map(x=>`${x.name} × ${x.quantity}`).join(' · '):'Задача · '+getTaskOrdersText(e.task!)}</Text><View style={fresh.row}><Text style={{flex:1,fontSize:12,color:e.done?'#888':e.order&&overdueOrder(e.order)||e.task&&overdueTask(e.task)?'#B83A3A':'#527DA8'}}>{e.order?getOrderStatusLabel(e.order.status):getTaskStatusLabel(e.task!.status)}</Text>{e.order&&<Text style={{fontSize:14,fontWeight:'600',color:'#222'}}>{Number(e.order.total).toLocaleString('ru-RU')} ₸</Text>}</View>{e.task&& !e.done&&<View style={{flexDirection:'row',gap:4}}>{(['TODO','IN_PROGRESS','DONE'] as const).map(st=><Pressable key={st} disabled={busy} onPress={event=>{event.stopPropagation();void handleTaskStatusChange(e.task!,st);}} style={{flex:1,paddingVertical:6,alignItems:'center',borderRadius:6,backgroundColor:e.task!.status===st?'#222':'#E5E5E5'}}><Text style={{fontSize:10,color:e.task!.status===st?'#FFF':'#555'}}>{st==='TODO'?'К делу':st==='IN_PROGRESS'?'В работе':'Готово'}</Text></Pressable>)}</View>}</Pressable></View>)}
    </ScrollView>
  );
}
const fresh = StyleSheet.create({row:{flexDirection:'row',alignItems:'center',gap:10},day:{flex:1,alignItems:'center',gap:8,paddingVertical:12,borderRadius:13,backgroundColor:'#e4e4e4'},dark:{backgroundColor:'#222'},plan:{marginTop:16,backgroundColor:'#222',borderRadius:22,padding:18,gap:14},lightText:{fontSize:14,color:'#BBB'},panel:{marginTop:14,backgroundColor:'#F5F5F5',borderRadius:16,padding:14},muted:{fontSize:13,color:'#888'}});

const styles = StyleSheet.create({
  overdueCard: { borderLeftWidth: 3, borderLeftColor: '#B83A3A' },
  overdueText: { color: '#B83A3A' },
  overdueLabel: { fontSize: 11, fontWeight: '600', color: '#B83A3A', marginBottom: 10, letterSpacing: 0.5 },
  todayLabel: { fontSize: 12, fontWeight: '600', color: '#888888', marginBottom: 10 },
  doneHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 },
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  contentContainer: {
    padding: 24,
    paddingBottom: 30,
  },

  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },

  title: {
    fontSize: 32,
    fontWeight: '700',
    color: '#111111',
  },

  date: {
    marginTop: 6,
    fontSize: 16,
    color: '#666666',
    textTransform: 'capitalize',
  },

  section: {
    marginTop: 25,
  },

  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 15,
    
  },
  cardContainer: {
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    paddingVertical: 3,
    paddingHorizontal: 16,
  },

  cardContainerGap: {
    marginBottom: 12,
  },

  sectionTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#111111',
  },

  linkText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#208AEF',
  },

  /*
   * ЗАКАЗЫ
   */

  orderItem: {
    paddingVertical: 14,
  },

  orderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  orderClient: {
    flex: 1,
    fontSize: 18,
    fontWeight: '600',
    color: '#111111',
    marginRight: 12,
  },

  orderStatus: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    fontSize: 12,
    fontWeight: '600',
    overflow: 'hidden',
  },

  productsList: {
    marginTop: 10,
  },

  productRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
  },

  productName: {
    flex: 1,
    fontSize: 14,
    color: '#444444',
    marginRight: 12,
  },

  productQuantity: {
    fontSize: 14,
    color: '#777777',
  },

  moreProductsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
  },

  moreProductsText: {
    fontSize: 14,
    color: '#888888',
  },

  moreProductsArrow: {
    fontSize: 22,
    lineHeight: 24,
    color: '#555555',
  },

  orderBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 13,
  },

  orderTime: {
    fontSize: 14,
    color: '#777777',
  },

  orderPrice: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },

  statusGray: {
    backgroundColor: '#EAEAEA',
    color: '#555555',
  },

  statusBlue: {
    backgroundColor: '#E8F1FA',
    color: '#286090',
  },

  statusYellow: {
    backgroundColor: '#F4EFE2',
    color: '#806A2F',
  },

  statusGreen: {
    backgroundColor: '#E8F3EC',
    color: '#287044',
  },

  statusRed: {
    backgroundColor: '#F3E8E8',
    color: '#A33A3A',
  },

  /*
   * ЗАДАЧИ
   */

  taskCard: {
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    padding: 16,
    marginBottom: 10,
  },

  taskCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },

  taskCardMain: {
    flex: 1,
    paddingRight: 12,
  },

  taskTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: '#111111',
    lineHeight: 22,
    marginBottom: 7,
  },

  taskOrders: {
    fontSize: 14,
    color: '#555555',
    marginBottom: 5,
  },

  taskDeadline: {
    fontSize: 13,
    color: '#777777',
  },

  taskDeadlineDone: {
    color: '#999999',
  },

  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },

  statusBadgeTodo: {
    backgroundColor: '#EAEAEA',
  },

  statusBadgeProgress: {
    backgroundColor: '#E8F1FA',
  },

  statusBadgeDone: {
    backgroundColor: '#E8F3EC',
  },

  statusBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },

  statusBadgeTextTodo: {
    color: '#555555',
  },

  statusBadgeTextProgress: {
    color: '#286090',
  },

  statusBadgeTextDone: {
    color: '#287044',
  },

  statusButtons: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E5E5E5',
  },

  statusButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 5,
    borderRadius: 8,
    backgroundColor: '#EAEAEA',
  },

  statusButtonActive: {
    backgroundColor: '#111111',
  },

  statusButtonText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#555555',
  },

  statusButtonTextActive: {
    color: '#FFFFFF',
  },

  taskItemBorder: {
    marginBottom: 10,
  },

  /*
   * ОБЩЕЕ
   */

  emptyCard: {
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    padding: 18,
  },

  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },

  emptyText: {
    marginTop: 5,
    fontSize: 14,
    color: '#777777',
  },

  expandButton: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 32,
    marginTop: 10,
  },

  expandButtonText: {
    fontSize: 20,
    lineHeight: 28,
    color: '#208AEF',
  },
});