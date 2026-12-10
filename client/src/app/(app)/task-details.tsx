import DateTimePicker from '@react-native-community/datetimepicker';
import { ApiError } from '@/services/api';
import { getOrders } from '@/services/ordersService';
import type { Order } from '@/types/order';
import {
  ActivityIndicator,
  Alert,
  Modal,
  TextInput,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState, useRef } from 'react';

import { useAuth } from '@/context/AuthContext';
import {
  deleteTask,
  updateTask,
  type TaskConfirmation,
  getTask,
  updateTaskStatus,
} from '@/services/tasksService';
import { Task, TaskStatus } from '@/types/task';
import { SafeAreaView } from 'react-native-safe-area-context';

function getStatusLabel(status: TaskStatus) {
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

function getStatusColors(status: TaskStatus) {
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

function getOrderDisplayName(
  order: Task['orders'][number]
) {
  return (
    order.client_name?.trim() ||
    order.clientName?.trim() ||
    order.client?.name?.trim() ||
    order.name?.trim() ||
    `Заказ #${order.id.slice(0, 8)}`
  );
}

function formatDeadline(
  value: string | null
) {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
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
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );

  const time = date.toLocaleTimeString(
    'ru-RU',
    {
      hour: '2-digit',
      minute: '2-digit',
    }
  );

  if (
    targetDay.getTime() ===
    today.getTime()
  ) {
    return `Сегодня, ${time}`;
  }

  if (
    targetDay.getTime() ===
    tomorrow.getTime()
  ) {
    return `Завтра, ${time}`;
  }

  return `${date.toLocaleDateString(
    'ru-RU',
    {
      day: 'numeric',
      month: 'long',
    }
  )}, ${time}`;
}

export default function TaskDetails() {
  const { id } =
    useLocalSearchParams<{
      id: string;
    }>();

  const { token } = useAuth();

  const [task, setTask] =
    useState<Task | null>(null);

  const [loading, setLoading] =
    useState(true);

  const [updatingStatus, setUpdatingStatus] =
    useState(false);

  const [deleting, setDeleting] =
    useState(false);

  useEffect(() => {
    const loadTask = async () => {
      if (!token || !id) {
        setLoading(false); return;
      }

      try {
        setLoading(true);

        const data =
          await getTask(token, id);

        setTask(data);
      } catch (error) {
        console.error(
          'Failed to load task:',
          error
        );

        Alert.alert(
          'Ошибка',
          'Не удалось загрузить задачу'
        );
      } finally {
        setLoading(false);
      }
    };

    loadTask();
  }, [token, id]);

  const lock = useRef(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [deadline, setDeadline] = useState<Date | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [errorText, setErrorText] = useState('');
  const [saving, setSaving] = useState(false);
  const [picker, setPicker] = useState<'date' | 'time' | null>(null);
  const [draft, setDraft] = useState(new Date());
  const [decision, setDecision] = useState<{kind: 'delete' | 'status' | 'edit'; status?: TaskStatus; confirmation?: TaskConfirmation; count: number} | null>(null);
  const dirty = !!task && (title.trim() !== task.title || (deadline?.toISOString() ?? null) !== (task.deadline ? new Date(task.deadline).toISOString() : null) || [...ids].sort().join(',') !== task.orders.map(o => o.id).sort().join(','));
  const openEdit = async () => {
    if (!task || !token || lock.current) return;
    lock.current = true;
    setSaving(true);
    try {
      const data = await getOrders(token);
      setOrders(data.filter(o => ['ACCEPTED','IN_PROGRESS','AWAITING_PICKUP'].includes(o.status)));
      setTitle(task.title); setDeadline(task.deadline ? new Date(task.deadline) : null);
      setIds(task.orders.map(o => o.id)); setErrorText(''); setPicker(null); setEditing(true);
    } catch (e) { Alert.alert('Ошибка', e instanceof Error ? e.message : 'Не удалось загрузить заказы'); }
    finally { lock.current = false; setSaving(false); }
  };
  const closeEdit = () => {
    if (lock.current) return;
    if (decision) { setDecision(null); return; }
    Keyboard.dismiss();
    if (dirty) Alert.alert('Несохранённые изменения','Выйти без сохранения?', [{text:'Остаться',style:'cancel'},{text:'Выйти',style:'destructive',onPress:()=>setEditing(false)}]);
    else setEditing(false);
  };
  const run = async (kind: 'delete' | 'status' | 'edit', status?: TaskStatus, confirmation?: TaskConfirmation, confirmedEdit = false) => {
    if (!token || !task || lock.current) return;
    if (kind === 'edit' && !title.trim()) { setErrorText('Введите название задачи'); return; }
    lock.current = true; setSaving(true); setErrorText('');
    setUpdatingStatus(kind === 'status'); setDeleting(kind === 'delete');
    try {
      if (kind === 'delete') { await deleteTask(token, task.id, confirmation); setDecision(null); router.back(); }
      else if (kind === 'status' && status) { setTask(await updateTaskStatus(token, task.id, status, confirmation)); setDecision(null); }
      else if (kind === 'edit') {
        setTask(await updateTask(token, task.id, {title:title.trim(), deadline:deadline?.toISOString() ?? null, order_ids:ids, confirm_shared_task_change:confirmedEdit}));
        setDecision(null); setEditing(false); Keyboard.dismiss();
      }
    } catch (e) {
      if (e instanceof ApiError && ['TASK_DELETE_CONFIRMATION_REQUIRED','TASK_DELETE_CHANGED','TASK_RESTORE_CONFIRMATION_REQUIRED','SHARED_TASK_STATUS_CONFIRMATION_REQUIRED','TASK_STATUS_CHANGED','SHARED_TASK_CHANGE_CONFIRMATION_REQUIRED'].includes(e.code ?? '')) {
        const d = e.data as {expected_updated_at?:string; expected_order_ids?:string[]; linked_orders_count?:number; current_task?:Task};
        setDecision({kind,status,confirmation:{confirm:true,expected_updated_at:d.expected_updated_at,expected_order_ids:d.expected_order_ids},count:d.linked_orders_count ?? d.current_task?.orders?.length ?? task.orders.length});
        Keyboard.dismiss();
      } else { const message = e instanceof Error ? e.message : 'Не удалось сохранить изменения'; if (editing || decision) setErrorText(message); else Alert.alert('Ошибка',message); }
    } finally { lock.current=false; setSaving(false); setUpdatingStatus(false); setDeleting(false); }
  };
  const handleStatusChange = (status: TaskStatus) => run('status',status);
  const handleDelete = () => run('delete');

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  if (!task) {
    return (
      <View style={styles.center}>
        <Text style={styles.notFoundTitle}>
          Задача не найдена
        </Text>

        <Pressable
          style={styles.backButton}
          onPress={() =>
            router.replace('/tasks')
          }
        >
          <Text style={styles.backButtonText}>
            ← Вернуться к задачам
          </Text>
        </Pressable>
      </View>
    );
  }

  const statusColors =
    getStatusColors(task.status);

  const deadlineText =
    formatDeadline(task.deadline);

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top']}>
    <ScrollView
      style={styles.container}
      contentContainerStyle={
        styles.contentContainer
      }
      showsVerticalScrollIndicator={false}
      pointerEvents={saving || decision || editing ? "none" : "auto"}
    >
      {/* BACK */}

      <Pressable
        style={styles.backButton}
        onPress={() =>
          router.back()
        }
      >
        <Text style={styles.backButtonText}>
          ← 
        </Text>
      </Pressable>

      {/* HEADER */}

      <View style={styles.header}>
        <View style={styles.headerMain}>
          <Text style={styles.pageLabel}>
            ЗАДАЧА
          </Text>

          <Text style={styles.title}>
            {task.title}
          </Text>
        </View>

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
                color: statusColors.text,
              },
            ]}
          >
            {getStatusLabel(task.status)}
          </Text>
        </View>
      </View>

      {/* DEADLINE */}

      {(
        <View style={styles.infoCard}>
          <Text style={styles.infoLabel}>
            СРОК
          </Text>

          <Text style={[styles.infoValue, task.status !== 'DONE' && task.deadline && new Date(task.deadline).getTime() < Date.now() ? {color:"#B83A3A"} : null]}>
            {deadlineText || "Без срока"}
          </Text>
        </View>
      )}

      {/* STATUS ACTION */}

      <View style={styles.actionSection}>
        {task.status === 'TODO' && (
          <Pressable
            style={[
              styles.primaryButton,
              updatingStatus &&
                styles.buttonDisabled,
            ]}
            onPress={() =>
              void handleStatusChange(
                'IN_PROGRESS'
              )
            }
            disabled={updatingStatus}
          >
            <Text
              style={styles.primaryButtonText}
            >
              {updatingStatus
                ? 'Сохранение...'
                : 'Начать выполнение'}
            </Text>
          </Pressable>
        )}

        {task.status === 'IN_PROGRESS' && (
          <Pressable
            style={[
              styles.primaryButton,
              updatingStatus &&
                styles.buttonDisabled,
            ]}
            onPress={() =>
              void handleStatusChange(
                'DONE'
              )
            }
            disabled={updatingStatus}
          >
            <Text
              style={styles.primaryButtonText}
            >
              {updatingStatus
                ? 'Сохранение...'
                : 'Завершить задачу'}
            </Text>
          </Pressable>
        )}

        {task.status === 'DONE' && (
          <Pressable
            style={[
              styles.secondaryButton,
              updatingStatus &&
                styles.buttonDisabled,
            ]}
            onPress={() =>
              void handleStatusChange(
                'TODO'
              )
            }
            disabled={updatingStatus}
          >
            <Text
              style={
                styles.secondaryButtonText
              }
            >
              {updatingStatus
                ? 'Сохранение...'
                : 'Вернуть в работу'}
            </Text>
          </Pressable>
        )}
      </View>

      {/* ORDERS */}

      <View style={styles.ordersSection}>
        <Text style={styles.sectionHeader}>
          СВЯЗАННЫЕ ЗАКАЗЫ
        </Text>

        {task.orders.length === 0 ? (
          <View style={styles.emptyOrders}>
            <Text
              style={styles.emptyOrdersTitle}
            >
              Нет связанных заказов
            </Text>

            <Text
              style={styles.emptyOrdersText}
            >
              Эта задача выполняется без
              привязки к конкретному заказу.
            </Text>
          </View>
        ) : (
          <View>
            {task.orders.map((order) => (
              <Pressable
                key={order.id}
                style={styles.orderCard}
                onPress={() =>
                  router.push({
                    pathname:
                      '/order-details',
                    params: {
                      id: order.id,
                    },
                  })
                }
              >
                <View style={styles.orderCardMain}>
                  <Text style={styles.orderLabel}>
                    Заказ #{order.id.slice(0, 8)}
                  </Text>

                  <Text
                    style={styles.orderClient}
                    numberOfLines={1}
                  >
                    {getOrderDisplayName(order)}
                  </Text>
                </View>

                <Text
                  style={styles.orderArrow}
                >
                  ›
                </Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>

      <Pressable style={[styles.secondaryButton,{marginBottom:12}]} onPress={openEdit}><Text style={styles.secondaryButtonText}>Редактировать задачу</Text></Pressable>
      {/* DELETE */}

      <View style={styles.deleteSection}>
        <Pressable
          style={[
            styles.deleteButton,
            deleting &&
              styles.buttonDisabled,
          ]}
          onPress={handleDelete}
          disabled={deleting}
        >
          <Text
            style={styles.deleteButtonText}
          >
            {deleting
              ? 'Удаление...'
              : 'Удалить задачу'}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
    <Modal visible={editing || !!decision} transparent animationType="slide" onRequestClose={closeEdit}>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
            {decision ? <>
              <Text style={styles.modalTitle}>{decision.kind === 'delete' ? 'Удалить задачу?' : decision.kind === 'edit' ? 'Изменить общую задачу?' : task.status === 'DONE' ? 'Восстановить задачу?' : 'Изменить статус?'}</Text>
              <Text style={styles.emptyOrdersText}>{decision.count ? `Связанных заказов: ${decision.count}. ` : ''}Заказы и оплаты не изменятся.{decision.kind === 'delete' ? ' Задача будет удалена без восстановления.' : ''}</Text>
              <Pressable disabled={saving} style={[styles.primaryButton,{marginTop:20,backgroundColor:decision.kind === 'delete' ? '#B83A3A' : '#111111'}]} onPress={()=>run(decision.kind,decision.status,decision.confirmation,true)}><Text style={styles.primaryButtonText}>{saving ? 'Подождите...' : decision.kind === 'delete' ? 'Удалить' : 'Подтвердить'}</Text></Pressable>
              <Pressable disabled={saving} style={[styles.secondaryButton,{marginTop:8}]} onPress={()=>{setDecision(null);setErrorText('');}}><Text style={styles.secondaryButtonText}>Отмена</Text></Pressable>
            </> : <>
              <Text style={styles.modalTitle}>Редактирование задачи</Text>
              <TextInput style={styles.field} value={title} onChangeText={setTitle} placeholder="Название задачи" editable={!saving}/>
              <View style={{flexDirection:'row',gap:8,marginVertical:12}}>
                {(['date','time'] as const).map(mode=><Pressable key={mode} style={[styles.field,{flex:1}]} onPress={()=>{setDraft(deadline || new Date());setPicker(mode);}}><Text>{deadline ? (mode === 'date' ? deadline.toLocaleDateString('ru-RU') : deadline.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})) : mode === 'date' ? 'Дата' : 'Время'}</Text></Pressable>)}
              </View>
              {deadline && <Pressable onPress={()=>{setDeadline(null);setPicker(null);}}><Text style={{color:'#B83A3A'}}>Убрать срок</Text></Pressable>}
              {picker && <><DateTimePicker value={draft} mode={picker} display="spinner" onChange={(_,v)=>{if(v)setDraft(v);}}/><Pressable style={styles.secondaryButton} onPress={()=>{const next=new Date(deadline || new Date());if(picker==='date')next.setFullYear(draft.getFullYear(),draft.getMonth(),draft.getDate());else next.setHours(draft.getHours(),draft.getMinutes(),0,0);next.setSeconds(0,0);setDeadline(next);setPicker(null);}}><Text>Готово</Text></Pressable></>}
              <Text style={[styles.sectionHeader,{marginTop:20}]}>СВЯЗАННЫЕ ЗАКАЗЫ</Text>
              {[...task.orders.filter(o=>!orders.some(a=>a.id===o.id)).map(o=>({id:o.id,name:getOrderDisplayName(o),historical:true})),...orders.map(o=>({id:o.id,name:o.client_name || 'Без клиента',historical:false}))].map(o=><Pressable key={o.id} disabled={saving || (o.historical && !ids.includes(o.id))} style={styles.orderCard} onPress={()=>setIds(old=>old.includes(o.id)?old.filter(x=>x!==o.id):[...old,o.id])}><Text style={{flex:1}}>{o.name}{o.historical?' · Неактивный':''}</Text><Text>{ids.includes(o.id)?'✓':'○'}</Text></Pressable>)}
              <Pressable disabled={saving || !dirty || !!picker} style={[styles.primaryButton,{opacity:saving || !dirty || picker ? 0.5:1}]} onPress={()=>run('edit')}><Text style={styles.primaryButtonText}>{saving?'Сохранение...':'Сохранить изменения'}</Text></Pressable>
              <Pressable disabled={saving} style={[styles.secondaryButton,{marginTop:8}]} onPress={closeEdit}><Text style={styles.secondaryButtonText}>Отмена</Text></Pressable>
            </>}
            {!!errorText && <Text style={{color:'#B83A3A',marginTop:12}}>{errorText}</Text>}
          </ScrollView>
        </View>
      </View>
    </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  overlay:{flex:1,backgroundColor:'rgba(0,0,0,0.35)',justifyContent:'flex-end'},
  sheet:{backgroundColor:'#FFFFFF',borderTopLeftRadius:24,borderTopRightRadius:24,padding:24,paddingBottom:40,maxHeight:'90%'},
  modalTitle:{fontSize:22,fontWeight:'700',textAlign:'center',marginBottom:20,color:'#111111'},
  field:{backgroundColor:'#F7F7F7',borderRadius:12,padding:14,minHeight:48,color:'#111111'},
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  contentContainer: {
    padding: 24,
    paddingBottom: 50,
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
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 24,
  },

  headerMain: {
    flex: 1,
    paddingRight: 14,
  },

  pageLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
    marginBottom: 8,
  },

  title: {
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '700',
    color: '#111111',
  },

  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    marginTop: 2,
  },

  statusBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },

  infoCard: {
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
    marginBottom: 16,
  },

  infoLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
    marginBottom: 6,
  },

  infoValue: {
    fontSize: 16,
    fontWeight: '600',
    color: '#222222',
  },

  actionSection: {
    marginBottom: 30,
  },

  primaryButton: {
    width: '100%',
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#111111',
    alignItems: 'center',
  },

  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },

  secondaryButton: {
    width: '100%',
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#EAEAEA',
    alignItems: 'center',
  },

  secondaryButtonText: {
    color: '#333333',
    fontSize: 15,
    fontWeight: '600',
  },

  buttonDisabled: {
    opacity: 0.55,
  },

  ordersSection: {
    marginBottom: 5,
  },

  sectionHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
    marginBottom: 10,
    marginLeft: 4,
  },

  emptyOrders: {
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
  },

  emptyOrdersTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#333333',
    marginBottom: 5,
  },

  emptyOrdersText: {
    fontSize: 13,
    lineHeight: 19,
    color: '#777777',
  },

  orderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
    marginBottom: 10,
  },

  orderCardMain: {
    flex: 1,
    paddingRight: 12,
  },

  orderLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#999999',
    letterSpacing: 0.7,
    marginBottom: 5,
  },

  orderClient: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },

  orderArrow: {
    fontSize: 28,
    lineHeight: 30,
    color: '#777777',
  },

  deleteSection: {
    paddingTop: 4,
  },

  deleteButton: {
    width: '100%',
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#F3E8E8',
    alignItems: 'center',
  },

  deleteButtonText: {
    color: '#A33A3A',
    fontSize: 14,
    fontWeight: '600',
  },

  notFoundTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#222222',
    marginBottom: 18,
  },
});