import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/AuthContext';
import { ApiError } from '@/services/api';
import { getClients, getClientDetails, archiveClient, restoreClient, deleteClient, mergeClients } from '@/services/clientsService';
import { Client } from '@/types/client';

type Action = 'archive' | 'delete' | 'restore' | 'merge';
type Confirmation = { client: Client; action: Action; primary?: Client; orders?: number; addresses?: number };
type MergePreview = { confirmation_required: boolean; orders_to_transfer: number; addresses_to_transfer: number };

function normalizePhone(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('8') ? '7' + digits.slice(1) : digits;
}

export default function Clients() {
  const { token } = useAuth();
  const [clients, setClients] = useState<Client[]>([]);
  const [archived, setArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const version = useRef(0);
  const [selected, setSelected] = useState<Client | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [modalMode, setModalMode] = useState<'actions' | 'merge' | 'confirmation'>('actions');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [actionError, setActionError] = useState('');
  const [mergeSource, setMergeSource] = useState<Client | null>(null);
  const [mergeCandidates, setMergeCandidates] = useState<Client[]>([]);
  const [mergeSearch, setMergeSearch] = useState('');

  const loadClients = useCallback(async () => {
    const current = ++version.current;
    setLoading(true);
    setError('');
    try {
      const data = token ? await getClients(token, { archived }) : [];
      if (current === version.current) setClients(data);
    } catch (e) {
      if (current === version.current) setError(e instanceof Error ? e.message : 'Не удалось загрузить клиентов');
    } finally {
      if (current === version.current) setLoading(false);
    }
  }, [token, archived]);

  useFocusEffect(useCallback(() => {
    void loadClients();
    return () => { ++version.current; };
  }, [loadClients]));

  const matches = (client: Client, query: string) => {
    const q = query.trim().toLowerCase();
    const digits = normalizePhone(q);
    return !q || client.name.toLowerCase().includes(q) || (!!digits && /^[+\d\s()-]+$/.test(q) && normalizePhone(client.phone ?? '').includes(digits));
  };
  const filteredClients = useMemo(() => clients.filter(c => matches(c, search)).sort((a,b) => a.name.localeCompare(b.name, 'ru')), [clients, search]);

  const switchTab = (next: boolean) => {
    if (next === archived || lock.current) return;
    ++version.current;
    setClients([]);
    setLoading(true);
    setArchived(next);
  };
  const openConfirmation = (value: Confirmation) => {
    setActionError('');
    setConfirmation(value);
    setModalMode('confirmation');
    
  };
  const prepareRemoval = async (client: Client) => {
    if (!token || lock.current) return;
    lock.current = true; setBusy(true); setActionError('');
    try {
      const details = await getClientDetails(token, client.id);
      openConfirmation({ client, action: details.orders.length > 0 ? 'archive' : 'delete' });
    } catch (e) { setActionError(e instanceof Error ? e.message : 'Не удалось проверить историю заказов'); }
    finally { lock.current = false; setBusy(false); }
  };
  const prepareMerge = async (client: Client) => {
    if (!token || lock.current) return;
    lock.current = true; setBusy(true); setActionError('');
    try {
      const active = await getClients(token, { archived: false });
      setMergeCandidates(active.filter(c => c.id !== client.id));
      setMergeSource(client); setMergeSearch(''); setModalMode('merge'); 
    } catch (e) { setActionError(e instanceof Error ? e.message : 'Не удалось загрузить клиентов'); }
    finally { lock.current = false; setBusy(false); }
  };
  const previewMerge = async (primary: Client) => {
    if (!token || !mergeSource || lock.current) return;
    lock.current = true; setBusy(true); setActionError('');
    try {
      const preview = await mergeClients(token, primary.id, mergeSource.id, false) as MergePreview;
      if (!preview.confirmation_required) throw new Error('Не удалось получить предварительный просмотр');
      openConfirmation({ client: mergeSource, primary, action: 'merge', orders: preview.orders_to_transfer, addresses: preview.addresses_to_transfer });
    } catch (e) { setActionError(e instanceof Error ? e.message : 'Не удалось проверить объединение'); }
    finally { lock.current = false; setBusy(false); }
  };
  const confirmAction = async () => {
    if (!token || !confirmation || lock.current) return;
    const { client, action, primary } = confirmation;
    lock.current = true; setBusy(true); setActionError('');
    try {
      if (action === 'archive') await archiveClient(token, client.id);
      else if (action === 'delete') await deleteClient(token, client.id, true);
      else if (action === 'restore') await restoreClient(token, client.id);
      else if (primary) await mergeClients(token, primary.id, client.id, true);
      await new Promise<void>(resolve => setTimeout(resolve, 300));
      setModalVisible(false);
      await loadClients();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CLIENT_HAS_ORDERS' && action === 'delete') {
        setConfirmation({ client, action: 'archive' });
        setActionError('У клиента появилась история заказов. Подтвердите архивирование.');
      } else setActionError(e instanceof Error ? e.message : 'Не удалось выполнить операцию');
    } finally { lock.current = false; setBusy(false); }
  };
  const close = () => { if (!lock.current) setModalVisible(false); };
  const action = confirmation?.action;
  const blue = action === 'restore' || action === 'merge';
  const title = action === 'restore' ? 'Восстановить клиента?' : action === 'archive' ? 'Архивировать клиента?' : action === 'merge' ? 'Объединить клиентов?' : 'Удалить клиента?';
  const description = action === 'restore' ? 'Клиент снова будет доступен при создании заказа.' : action === 'archive' ? 'Клиент будет скрыт из активного списка. История заказов сохранится.' : action === 'merge' ? `Основной клиент: ${confirmation?.primary?.name}. Перенос заказов: ${confirmation?.orders}. Новых адресов: ${confirmation?.addresses}. Вторая карточка будет удалена. Имя и телефон основного клиента сохранятся.` : 'Карточка клиента будет удалена без возможности восстановления.';

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View><Text style={styles.title}>Клиенты</Text><Text style={styles.count}>{clients.length} {getClientCountLabel(clients.length)}</Text></View>
          {!archived && <Pressable style={styles.addButton} onPress={() => router.push('/new-client')} hitSlop={8}><Text style={styles.addButtonText}>+</Text></Pressable>}
        </View>
        <View style={styles.tabs}>{[false,true].map(value => <Pressable key={String(value)} style={[styles.tab, archived === value && styles.tabActive]} onPress={() => switchTab(value)}><Text style={[styles.tabText, archived === value && styles.tabTextActive]}>{value ? 'Архив' : 'Активные'}</Text></Pressable>)}</View>
        <TextInput style={styles.searchInput} placeholder="Поиск клиента" placeholderTextColor="#999999" value={search} onChangeText={setSearch} autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
        <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>{search.trim() ? 'РЕЗУЛЬТАТЫ ПОИСКА' : archived ? 'АРХИВ' : 'ВСЕ КЛИЕНТЫ'}</Text>{!!search.trim() && <Text style={styles.resultCount}>{filteredClients.length}</Text>}</View>
        {loading ? <ActivityIndicator /> : error ? <View style={styles.emptyState}><Text style={styles.emptyText}>{error}</Text><Pressable style={styles.emptyButton} onPress={loadClients}><Text style={styles.emptyButtonText}>Повторить</Text></Pressable></View> : filteredClients.length === 0 ? <View style={styles.emptyState}>
          <View style={styles.emptyIcon}><Ionicons name={search.trim() ? 'search-outline' : archived ? 'archive-outline' : 'people-outline'} size={22} color="#999999" /></View>
          <Text style={styles.emptyTitle}>{search.trim() ? 'Ничего не найдено' : archived ? 'Архив пуст' : 'Клиентов пока нет'}</Text>
          <Text style={styles.emptyText}>{search.trim() ? 'Попробуйте изменить запрос' : archived ? 'Здесь будут архивированные клиенты' : 'Добавьте первого клиента'}</Text>
          {!archived && !search.trim() && <Pressable style={styles.emptyButton} onPress={() => router.push('/new-client')}><Text style={styles.emptyButtonText}>Добавить клиента</Text></Pressable>}
        </View> : <View style={styles.clientsList}>{filteredClients.map(client => <View key={client.id} style={styles.clientCard}>
          <Pressable style={styles.cardMain} onPress={() => router.push({ pathname: '/client-details', params: { id: client.id } })}>
            <View style={styles.clientAvatar}><Text style={styles.clientAvatarText}>{getInitials(client.name)}</Text></View>
            <View style={styles.clientInfo}><Text style={styles.clientName} numberOfLines={1}>{client.name}</Text><Text style={client.phone ? styles.clientPhone : styles.noPhoneText}>{client.phone ? formatPhoneNumber(client.phone) : 'Телефон не указан'}</Text><View style={styles.clientMeta}><Text style={styles.orderCount}>{getOrderCountText(Number(client.completed_orders_count ?? 0))}</Text></View></View>
          </Pressable>
          <Pressable hitSlop={8} style={styles.more} accessibilityLabel="Действия с клиентом" onPress={() => { setSelected(client); setActionError(''); setModalMode('actions'); setModalVisible(true); }}><Ionicons name="ellipsis-horizontal" size={23} color="#777777" /></Pressable>
        </View>)}</View>}
      </ScrollView>
            <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={close}
      >
        {modalMode === 'confirmation' ? (
          <View style={styles.overlay}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={close}
              disabled={busy}
            />

            <View style={styles.dialog}>
              <View
                style={[
                  styles.actionIcon,
                  blue && { backgroundColor: '#EEF6FF' },
                ]}
              >
                <Ionicons
                  name={
                    action === 'restore'
                      ? 'refresh-outline'
                      : action === 'merge'
                        ? 'git-merge-outline'
                        : action === 'archive'
                          ? 'archive-outline'
                          : 'trash-outline'
                  }
                  size={26}
                  color={blue ? '#4287ED' : '#D8444C'}
                />
              </View>

              <Text style={styles.dialogTitle}>
                {title}
              </Text>

              <Text style={styles.dialogText}>
                «{confirmation?.client.name}». {description}
              </Text>

              {!!actionError && (
                <Text style={styles.errorText}>
                  {actionError}
                </Text>
              )}

              <View style={styles.buttons}>
                <Pressable
                  disabled={busy}
                  style={[styles.cancel, { flex: 1 }]}
                  onPress={close}
                >
                  <Text style={styles.cancelText}>
                    Отмена
                  </Text>
                </Pressable>

                <Pressable
                  disabled={busy}
                  style={[
                    styles.confirm,
                    blue && { backgroundColor: '#4287ED' },
                  ]}
                  onPress={confirmAction}
                >
                  {busy ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <Text style={styles.confirmText}>
                      {action === 'restore'
                        ? 'Восстановить'
                        : action === 'merge'
                          ? 'Объединить'
                          : action === 'archive'
                            ? 'В архив'
                            : 'Удалить'}
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          </View>
        ) : modalMode === 'merge' ? (
          <View style={styles.overlay}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={close}
              disabled={busy}
            />

            <View style={styles.dialog}>
              <Text style={styles.dialogTitle}>
                Выберите основного клиента
              </Text>

              <Text style={styles.dialogText}>
                В него будут перенесены заказы и адреса
                клиента «{mergeSource?.name}».
              </Text>

              <TextInput
                style={[
                  styles.searchInput,
                  { width: '100%' },
                ]}
                placeholder="Имя или телефон"
                value={mergeSearch}
                onChangeText={setMergeSearch}
                editable={!busy}
              />

              <ScrollView
                style={{
                  width: '100%',
                  maxHeight: 260,
                }}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {mergeCandidates
                  .filter((c) => matches(c, mergeSearch))
                  .sort(
                    (a, b) =>
                      Number(
                        normalizePhone(b.phone ?? '') ===
                          normalizePhone(mergeSource?.phone ?? '')
                      ) -
                      Number(
                        normalizePhone(a.phone ?? '') ===
                          normalizePhone(mergeSource?.phone ?? '')
                      )
                  )
                  .map((c) => (
                    <Pressable
                      key={c.id}
                      disabled={busy}
                      style={styles.menuItem}
                      onPress={() => previewMerge(c)}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.menuText}>
                          {c.name}
                        </Text>

                        <Text style={styles.clientPhone}>
                          {formatPhoneNumber(c.phone ?? '')}
                        </Text>
                      </View>

                      <Ionicons
                        name="chevron-forward"
                        size={18}
                        color="#888"
                      />
                    </Pressable>
                  ))}

                {!mergeCandidates.some((c) =>
                  matches(c, mergeSearch)
                ) && (
                  <Text style={styles.emptyText}>
                    Нет подходящих клиентов
                  </Text>
                )}
              </ScrollView>

              {busy && <ActivityIndicator />}

              {!!actionError && (
                <Text style={styles.errorText}>
                  {actionError}
                </Text>
              )}

              <Pressable
                disabled={busy}
                style={styles.cancel}
                onPress={close}
              >
                <Text style={styles.cancelText}>
                  Отмена
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.overlay}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={close}
              disabled={busy}
            />

            <View style={styles.dialog}>
              <Text style={styles.dialogTitle}>
                {selected?.name}
              </Text>

              {archived ? (
                <Pressable
                  disabled={busy}
                  style={styles.menuItem}
                  onPress={() => {
                    if (selected) {
                      openConfirmation({
                        client: selected,
                        action: 'restore',
                      });
                    }
                  }}
                >
                  <Ionicons
                    name="refresh-outline"
                    size={22}
                    color="#4287ED"
                  />

                  <Text style={styles.menuText}>
                    Восстановить
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  disabled={busy}
                  style={styles.menuItem}
                  onPress={() =>
                    selected && prepareRemoval(selected)
                  }
                >
                  <Ionicons
                    name="archive-outline"
                    size={22}
                    color="#D8444C"
                  />

                  <Text style={styles.menuText}>
                    Удалить / архивировать
                  </Text>
                </Pressable>
              )}

              <Pressable
                disabled={busy}
                style={styles.menuItem}
                onPress={() =>
                  selected && prepareMerge(selected)
                }
              >
                <Ionicons
                  name="git-merge-outline"
                  size={22}
                  color="#4287ED"
                />

                <Text style={styles.menuText}>
                  Объединить с клиентом
                </Text>
              </Pressable>

              {busy && <ActivityIndicator />}

              {!!actionError && (
                <Text style={styles.errorText}>
                  {actionError}
                </Text>
              )}

              <Pressable
                disabled={busy}
                style={styles.cancel}
                onPress={close}
              >
                <Text style={styles.cancelText}>
                  Отмена
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </Modal>
    </View>
  );
}

function getInitials(name: string) {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (parts.length === 0) {
    return '?';
  }

  if (parts.length === 1) {
    return parts[0]
      .slice(0, 1)
      .toUpperCase();
  }

  return (
    parts[0].slice(0, 1) +
    parts[1].slice(0, 1)
  ).toUpperCase();
}

function formatPhoneNumber(phone: string) {
  const digits = phone.replace(/\D/g, '');

  let normalized = digits;

  if (
    normalized.startsWith('8') &&
    normalized.length === 11
  ) {
    normalized =
      '7' + normalized.slice(1);
  } else if (
    normalized.startsWith('7') &&
    normalized.length === 11
  ) {
    // Already normalized.
  } else if (normalized.length === 10) {
    normalized = '7' + normalized;
  }

  if (
    normalized.length === 11 &&
    normalized.startsWith('7')
  ) {
    return `+7 ${normalized.slice(
      1,
      4
    )} ${normalized.slice(
      4,
      7
    )} ${normalized.slice(
      7,
      9
    )} ${normalized.slice(9, 11)}`;
  }

  return phone;
}

function getOrderCountText(count: number) {
  if (count === 0) {
    return '0 заказов';
  }

  const lastTwo = count % 100;
  const lastOne = count % 10;

  if (
    lastTwo >= 11 &&
    lastTwo <= 14
  ) {
    return `${count} заказов`;
  }

  if (lastOne === 1) {
    return `${count} заказ`;
  }

  if (
    lastOne >= 2 &&
    lastOne <= 4
  ) {
    return `${count} заказа`;
  }

  return `${count} заказов`;
}

function getClientCountLabel(count: number) {
  const lastTwo = count % 100;
  const lastOne = count % 10;

  if (
    lastTwo >= 11 &&
    lastTwo <= 14
  ) {
    return 'клиентов';
  }

  if (lastOne === 1) {
    return 'клиент';
  }

  if (
    lastOne >= 2 &&
    lastOne <= 4
  ) {
    return 'клиента';
  }

  return 'клиентов';
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  content: {
    padding: 24,
    paddingBottom: 100,
  },

  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },

  title: {
    fontSize: 32,
    fontWeight: '700',
    color: '#111111',
  },

  count: {
    marginTop: 5,
    fontSize: 15,
    color: '#777777',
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
    fontSize: 29,
    lineHeight: 32,
    fontWeight: '300',
  },

  searchInput: {
    height: 50,
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    paddingHorizontal: 16,
    fontSize: 15,
    color: '#111111',
  },

  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 28,
    marginBottom: 10,
    paddingHorizontal: 4,
  },

  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#888888',
    letterSpacing: 0.8,
  },

  resultCount: {
    fontSize: 12,
    fontWeight: '600',
    color: '#999999',
  },

  clientsList: {
    gap: 10,
  },

  clientCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F7F7F7',
    borderRadius: 16,
    padding: 16,
  },

  clientAvatar: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },

  clientAvatarText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#333333',
  },

  clientInfo: {
    flex: 1,
    minWidth: 0,
  },

  clientName: {
    fontSize: 17,
    fontWeight: '600',
    color: '#111111',
  },

  clientPhone: {
    marginTop: 4,
    fontSize: 14,
    color: '#666666',
  },

  noPhoneText: {
    marginTop: 4,
    fontSize: 14,
    color: '#999999',
  },

  clientMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
  },

  orderCount: {
    fontSize: 12,
    fontWeight: '600',
    color: '#888888',
  },

  arrow: {
    fontSize: 28,
    lineHeight: 32,
    color: '#777777',
    marginLeft: 10,
  },

  emptyState: {
    alignItems: 'center',
    paddingVertical: 20,
    borderRadius: 16,
    backgroundColor: '#FAFAFA',
    paddingHorizontal: 20,
  },

  emptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 16,
    backgroundColor: '#F7F7F7',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },

  emptyIconText: {
    fontSize: 28,
    fontWeight: '300',
    color: '#888888',
  },

  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111111',
  },

  emptyText: {
    marginTop: 7,
    fontSize: 14,
    color: '#888888',
    textAlign: 'center',
  },

  emptyButton: {
    marginTop: 20,
    backgroundColor: '#111111',
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },

  emptyButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  tabs: {flexDirection:'row',gap:8,marginBottom:14},
  tab: {flex:1,paddingVertical:12,borderRadius:12,backgroundColor:'#F1F1F1',alignItems:'center'},
  tabActive: {backgroundColor:'#B83A3A'},
  tabText: {fontSize:14,fontWeight:'600',color:'#333'},
  tabTextActive: {color:'#FFF'},
  cardMain: {flex:1,flexDirection:'row',alignItems:'center',minWidth:0},
  more: {padding:8,marginLeft:4},
  overlay: {flex:1,backgroundColor:'rgba(0,0,0,0.35)',alignItems:'center',justifyContent:'center',paddingHorizontal:24},
  dialog: {width:'100%',maxWidth:340,maxHeight:'85%',borderRadius:22,padding:22,backgroundColor:'#FFF',alignItems:'center',gap:12},
  dialogTitle: {fontSize:20,fontWeight:'700',color:'#111',textAlign:'center'},
  dialogText: {fontSize:14,lineHeight:21,color:'#777',textAlign:'center'},
  menuItem: {width:'100%',flexDirection:'row',alignItems:'center',gap:12,padding:12,borderRadius:12,backgroundColor:'#F7F7F7',marginBottom:4},
  menuText: {fontSize:15,fontWeight:'600',color:'#222',flexShrink:1},
  errorText: {fontSize:13,lineHeight:19,color:'#B83A3A',textAlign:'center'},
  actionIcon: {width:54,height:54,borderRadius:27,backgroundColor:'#FDEDEE',alignItems:'center',justifyContent:'center'},
  buttons: {flexDirection:'row',gap:10,width:'100%'},
  cancel: {minHeight:48,borderRadius:12,backgroundColor:'#F1F1F1',alignItems:'center',justifyContent:'center',paddingHorizontal:12,alignSelf:'stretch'},
  cancelText: {fontSize:14,fontWeight:'600',color:'#333'},
  confirm: {flex:1,minHeight:48,borderRadius:12,backgroundColor:'#D8444C',alignItems:'center',justifyContent:'center',paddingHorizontal:5},
  confirmText: {fontSize:14,fontWeight:'600',color:'#FFF'},
});
