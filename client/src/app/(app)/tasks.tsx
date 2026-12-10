import { useCallback, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import {
  Alert,
  RefreshControl,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/context/AuthContext';
import {
  getTasks,
  updateTaskStatus,
} from '@/services/tasksService';
import { ApiError } from '@/services/api';
import { Task, TaskStatus } from '@/types/task';

export default function TasksScreen() {
  const { token } = useAuth();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [doneExpanded, setDoneExpanded] = useState(false);
  const [busy, setBusy] = useState(false);

  const lock = useRef(false);
  const generation = useRef(0);

  const loadTasks = useCallback(
    async (refresh = false) => {
      const request = ++generation.current;

      if (refresh) {
        setRefreshing(true);
      }

      try {
        if (!token) return;

        const data = await getTasks(token);

        if (request === generation.current) {
          setTasks(data);
          setLoadError('');
        }
      } catch (error) {
        if (request === generation.current) {
          setLoadError(
            error instanceof Error
              ? error.message
              : 'Не удалось загрузить задачи'
          );
        }
      } finally {
        if (request === generation.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [token]
  );

  useFocusEffect(
    useCallback(() => {
      void loadTasks();

      return () => {
        generation.current++;
      };
    }, [loadTasks])
  );

  // =================================
  // CHANGE TASK STATUS
  // =================================

  const handleStatusChange = async (
    task: Task,
    status: TaskStatus
  ) => {
    if (
      !token ||
      task.status === status ||
      lock.current
    ) {
      return;
    }

    lock.current = true;
    setBusy(true);

    const finish = () => {
      lock.current = false;
      setBusy(false);
    };

    const submit = async (
      confirmation: {
        confirm?: boolean;
        expected_updated_at?: string;
        expected_order_ids?: string[];
      } = {}
    ) => {
      try {
        const updated = await updateTaskStatus(
          token,
          task.id,
          status,
          confirmation
        );

        generation.current++;
        setRefreshing(false);

        setTasks((current) =>
          current.map((item) =>
            item.id === updated.id ? updated : item
          )
        );

        finish();
        void loadTasks();
      } catch (error) {
        if (
          error instanceof ApiError &&
          [
            'TASK_RESTORE_CONFIRMATION_REQUIRED',
            'SHARED_TASK_STATUS_CONFIRMATION_REQUIRED',
            'TASK_STATUS_CHANGED',
          ].includes(error.code ?? '')
        ) {
          const data = error.data as {
            expected_updated_at?: string;
            expected_order_ids?: string[];
            linked_orders_count?: number;
            is_shared?: boolean;
            is_restoring?: boolean;
          };

          if (
            typeof data?.expected_updated_at !==
              'string' ||
            !Array.isArray(data.expected_order_ids)
          ) {
            finish();

            Alert.alert(
              'Ошибка',
              'Не удалось получить данные подтверждения'
            );

            return;
          }

          Alert.alert(
            data.is_restoring
              ? 'Восстановить задачу?'
              : 'Изменить статус задачи?',

            (error.code === 'TASK_STATUS_CHANGED'
              ? 'Данные изменились. Подтвердите повторно.\n'
              : '') +
              (data.is_shared
                ? `Связанных заказов: ${
                    data.linked_orders_count ??
                    data.expected_order_ids.length
                  }.\n`
                : '') +
              'Статусы заказов не изменятся.',

            [
              {
                text: 'Отмена',
                style: 'cancel',
                onPress: finish,
              },
              {
                text: 'Подтвердить',
                onPress: () =>
                  void submit({
                    confirm: true,
                    expected_updated_at:
                      data.expected_updated_at,
                    expected_order_ids:
                      data.expected_order_ids,
                  }),
              },
            ],

            { cancelable: false }
          );

          return;
        }

        finish();

        Alert.alert(
          'Ошибка',
          error instanceof Error
            ? error.message
            : 'Не удалось изменить статус задачи'
        );
      }
    };

    await submit();
  };

  // =================================
  // TASK HELPERS
  // =================================

  const isOverdue = (task: Task) =>
    task.status !== 'DONE' &&
    !!task.deadline &&
    new Date(task.deadline).getTime() < Date.now();

  const sortTasks = (list: Task[]) =>
    [...list].sort((a, b) => {
      const time = (task: Task) =>
        task.deadline &&
        Number.isFinite(Date.parse(task.deadline))
          ? Date.parse(task.deadline)
          : Infinity;

      return (
        time(a) - time(b) ||
        a.id.localeCompare(b.id)
      );
    });

  const formatDeadline = (
    value: string | null
  ): {
    date: string;
    time: string | null;
  } => {
    if (!value) {
      return {
        date: 'Без срока',
        time: null,
      };
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return {
        date: 'Без срока',
        time: null,
      };
    }

    const now = new Date();

    const dayKey = (d: Date) =>
      d.toLocaleDateString('en-CA', {
        timeZone: 'Asia/Almaty',
      });

    const tomorrow = new Date(
      now.getTime() + 86400000
    );

    const time = date.toLocaleTimeString(
      'ru-RU',
      {
        timeZone: 'Asia/Almaty',
        hour: '2-digit',
        minute: '2-digit',
      }
    );

    if (dayKey(date) === dayKey(now)) {
      return {
        date: 'Сегодня',
        time,
      };
    }

    if (dayKey(date) === dayKey(tomorrow)) {
      return {
        date: 'Завтра',
        time,
      };
    }

    return {
      date: date.toLocaleDateString('ru-RU', {
        timeZone: 'Asia/Almaty',
        day: 'numeric',
        month: 'long',
      }),
      time,
    };
  };

  const getTaskOrdersText = (task: Task) => {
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
            order.client_name || 'Без клиента'
        )
        .join(' · ');
    }

    return `${task.orders.length} связанных заказа`;
  };

  // =================================
  // TASK CARD
  // =================================

  const renderTask = (item: Task) => {
    const deadline = formatDeadline(item.deadline);
    const overdue = isOverdue(item);

    return (
      <Pressable
        key={item.id}
        style={styles.taskCard}
        disabled={busy}
        onPress={() =>
          router.push({
            pathname: '/task-details',
            params: {
              id: item.id,
            },
          })
        }
      >
        <View style={styles.taskCardContent}>
          <View style={styles.taskCardTop}>
            {/* LEFT SIDE */}

            <View style={styles.taskCardMain}>
              <Text
                style={styles.taskTitle}
                numberOfLines={2}
              >
                {item.title}
              </Text>

              <Text style={styles.taskOrders}>
                {getTaskOrdersText(item)}
              </Text>
            </View>

            {/* RIGHT SIDE */}

            <View style={styles.taskDateBlock}>
              <Text style={styles.taskDate}>
                {deadline.date}
              </Text>

              {deadline.time && (
                <View style={styles.taskTimeRow}>
                  <Ionicons
                    name="time-outline"
                    size={15}
                    color="#777777"
                  />

                  <Text style={styles.taskDeadline}>
                    Время: {deadline.time}
                  </Text>
                </View>
              )}
            </View>
          </View>

          {/* STATUS BUTTONS */}

          <View style={styles.statusButtons}>
            <Pressable
              style={[
                styles.statusButton,
                item.status === 'TODO' &&
                  styles.statusButtonActive,
              ]}
              disabled={busy}
              onPress={(event) => {
                event.stopPropagation();

                void handleStatusChange(
                  item,
                  'TODO'
                );
              }}
            >
              <Text
                style={[
                  styles.statusButtonText,
                  item.status === 'TODO' &&
                    styles.statusButtonTextActive,
                ]}
              >
                К выполнению
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.statusButton,
                item.status === 'IN_PROGRESS' &&
                  styles.statusButtonActive,
              ]}
              disabled={busy}
              onPress={(event) => {
                event.stopPropagation();

                void handleStatusChange(
                  item,
                  'IN_PROGRESS'
                );
              }}
            >
              <Text
                style={[
                  styles.statusButtonText,
                  item.status === 'IN_PROGRESS' &&
                    styles.statusButtonTextActive,
                ]}
              >
                В работе
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.statusButton,
                item.status === 'DONE' &&
                  styles.statusButtonActive,
              ]}
              disabled={busy}
              onPress={(event) => {
                event.stopPropagation();

                void handleStatusChange(
                  item,
                  'DONE'
                );
              }}
            >
              <Text
                style={[
                  styles.statusButtonText,
                  item.status === 'DONE' &&
                    styles.statusButtonTextActive,
                ]}
              >
                Готово
              </Text>
            </Pressable>
          </View>
        </View>

        {/* OVERDUE FOOTER */}

        {overdue && (
          <View style={styles.overdueFooter}>
            <Ionicons
              name="time-outline"
              size={15}
              color="#B83A3A"
            />

            <Text style={styles.overdueFooterText}>
              Задача просрочена
            </Text>
          </View>
        )}
      </Pressable>
    );
  };

  // =================================
  // TASK GROUPS
  // =================================

  const todoTasks = sortTasks(
    tasks.filter(
      (task) => task.status === 'TODO'
    )
  );

  const inProgressTasks = sortTasks(
    tasks.filter(
      (task) => task.status === 'IN_PROGRESS'
    )
  );

  const doneTasks = sortTasks(
    tasks.filter(
      (task) => task.status === 'DONE'
    )
  );

  // =================================
  // SCREEN
  // =================================

  return (
    <SafeAreaView
      style={styles.safeArea}
      edges={['top']}
    >
      <ScrollView
        style={styles.container}
        contentContainerStyle={
          styles.contentContainer
        }
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              if (!lock.current) {
                void loadTasks(true);
              }
            }}
          />
        }
      >
        {/* HEADER */}

        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            hitSlop={8}
            style={styles.backButtonContainer}
          >
            <Text style={styles.backButton}>
              ←
            </Text>
          </Pressable>

          <Text style={styles.title}>
            Задачи
          </Text>

          <Pressable
            style={styles.addButton}
            onPress={() =>
              router.push('/new-task')
            }
            accessibilityRole="button"
            accessibilityLabel="Создать задачу"
          >
            <Text style={styles.addButtonText}>
              +
            </Text>
          </Pressable>
        </View>

        {/* ERROR */}

        {!!loadError && (
          <Pressable
            onPress={() => void loadTasks(true)}
            style={styles.errorBox}
          >
            <Text style={styles.overdue}>
              {loadError}
            </Text>

            <Text style={styles.emptyText}>
              Повторить
            </Text>
          </Pressable>
        )}

        {/* LOADING / EMPTY STATE */}

        {loading ? (
          <View style={styles.loadingBox}>
            <Text style={styles.emptyText}>
              Загружаем задачи...
            </Text>
          </View>
        ) : tasks.length === 0 && !loadError ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>
              Задач пока нет
            </Text>

            <Text style={styles.emptyDescription}>
              Создай первую задачу, чтобы не
              держать рабочие дела в голове.
            </Text>

            <Pressable
              style={styles.emptyCreateButton}
              onPress={() =>
                router.push('/new-task')
              }
            >
              <Text
                style={styles.emptyCreateButtonText}
              >
                Создать задачу
              </Text>
            </Pressable>
          </View>
        ) : (
          <View>
            {/* TODO */}

            {todoTasks.length > 0 && (
              <View style={styles.section}>
                <Text style={styles.sectionHeader}>
                  К ВЫПОЛНЕНИЮ
                </Text>

                {todoTasks.map(renderTask)}
              </View>
            )}

            {/* IN PROGRESS */}

            {inProgressTasks.length > 0 && (
              <View style={styles.section}>
                <Text style={styles.sectionHeader}>
                  В РАБОТЕ
                </Text>

                {inProgressTasks.map(renderTask)}
              </View>
            )}

            {/* COMPLETED TASKS */}

            {doneTasks.length > 0 && (
              <View style={styles.section}>
                <Pressable
                  style={styles.doneToggle}
                  onPress={() =>
                    setDoneExpanded((value) => !value)
                  }
                  accessibilityRole="button"
                  accessibilityState={{
                    expanded: doneExpanded,
                  }}
                >
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={20}
                    color="#777777"
                  />

                  <Text style={styles.doneToggleTitle}>
                    Выполненные задачи
                  </Text>

                  <Text style={styles.doneToggleCount}>
                    {doneTasks.length}
                  </Text>

                  <Ionicons
                    name={
                      doneExpanded
                        ? 'chevron-up'
                        : 'chevron-down'
                    }
                    size={18}
                    color="#777777"
                  />
                </Pressable>

                {doneExpanded &&
                  doneTasks.map(renderTask)}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

// =================================
// STYLES
// =================================

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  contentContainer: {
    flexGrow: 1,
    padding: 24,
    paddingBottom: 40,
  },

  overdue: {
    color: '#B83A3A',
    fontWeight: '600',
  },

  errorBox: {
    padding: 12,
    marginBottom: 12,
    borderRadius: 12,
    backgroundColor: '#F7F7F7',
  },

  /* HEADER */

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    marginBottom: 28,
    minHeight: 44,
  },

  backButtonContainer: {
    width: 32,
    height: 32,
    alignItems: 'flex-start',
    justifyContent: 'center',
    position: 'absolute',
    left: 0,
  },

  backButton: {
    fontSize: 20,
    lineHeight: 30,
    color: '#111111',
  },

  title: {
    fontSize: 24,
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
    position: 'absolute',
    right: 0,
  },

  addButtonText: {
    color: '#FFFFFF',
    fontSize: 30,
    lineHeight: 32,
    fontWeight: '300',
  },

  /* SECTIONS */

  section: {
    marginBottom: 10,
  },

  sectionHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
    marginBottom: 15,
    marginLeft: 4,
  },

  /* TASK CARD */

  taskCard: {
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    marginBottom: 10,
    overflow: 'hidden',
  },

  taskCardContent: {
    padding: 16,
  },

  taskCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },

  taskCardMain: {
    flex: 1,
    minWidth: 0,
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
    lineHeight: 18,
    color: '#555555',
  },

  /* DATE AND TIME */

  taskDateBlock: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },

  taskDate: {
    fontSize: 14,
    lineHeight: 22,
    fontWeight: '500',
    color: '#777777',
    textAlign: 'right',
    marginBottom: 7,
  },

  taskTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
  },

  taskDeadline: {
    fontSize: 13,
    lineHeight: 18,
    color: '#777777',
  },

  /* STATUS BUTTONS */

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
    justifyContent: 'center',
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

  /* OVERDUE FOOTER */

  overdueFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F3E4E4',
    paddingHorizontal: 16,
    paddingVertical: 9,
  },

  overdueFooterText: {
    color: '#B83A3A',
    fontSize: 12,
    fontWeight: '500',
  },

  /* COMPLETED TASKS */

  doneToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F7F7F7',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 10,
    gap: 8,
  },

  doneToggleTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
    color: '#555555',
  },

  doneToggleCount: {
    fontSize: 14,
    fontWeight: '500',
    color: '#888888',
  },

  /* LOADING */

  loadingBox: {
    paddingTop: 30,
  },

  emptyText: {
    textAlign: 'center',
    color: '#777777',
    fontSize: 15,
  },

  /* EMPTY STATE */

  emptyState: {
    alignItems: 'center',
    paddingTop: 45,
    paddingHorizontal: 20,
  },

  emptyTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: '#222222',
    marginBottom: 8,
  },

  emptyDescription: {
    fontSize: 14,
    lineHeight: 20,
    color: '#777777',
    textAlign: 'center',
    maxWidth: 300,
    marginBottom: 20,
  },

  emptyCreateButton: {
    backgroundColor: '#111111',
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },

  emptyCreateButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
});