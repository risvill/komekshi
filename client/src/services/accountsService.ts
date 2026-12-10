import { apiFetch } from './api';

export type AccountType = 'KASPI' | 'CASH';

export type Account = {
  id: string;
  name: string;
  type: AccountType;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  balance: number | string;
  has_history?: boolean;
};

export type CreateAccountData = {
  name: string;
  type: AccountType;
};

export type UpdateAccountData = {
  name: string;
  type: AccountType;
};

export async function getAccounts(
  token: string, archived = false
): Promise<Account[]> {
  return apiFetch(`/accounts?archived=${archived}`, {}, token);
}

export async function createAccount(
  token: string,
  account: CreateAccountData,
  idempotencyKey?: string
): Promise<Account> {
  return apiFetch(
    '/accounts',
    {
      method: 'POST',
      idempotencyKey,
      body: JSON.stringify(account),
    },
    token
  );
}

export async function updateAccount(
  token: string,
  accountId: string,
  account: UpdateAccountData
): Promise<Account> {
  return apiFetch(
    `/accounts/${accountId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(account),
    },
    token
  );
}

export async function deleteAccount(
  token: string,
  accountId: string,
  confirmation?: boolean | string
): Promise<void> {
  if (typeof confirmation === "string") throw new Error("Сначала выполните отдельный перевод между счетами");
  await apiFetch(
    `/accounts/${accountId}`, 
    {
      method: 'DELETE',
      body: JSON.stringify({
        confirm: confirmation === true,
      }),
    },
    token
  );
}
export const getAccount = (token: string, id: string): Promise<Account> => apiFetch(`/accounts/${id}`, {}, token);
export const archiveAccount = (token: string, id: string, confirm = false): Promise<Account> => apiFetch(`/accounts/${id}/archive`, { method: 'PATCH', body: JSON.stringify({ confirm }) }, token);
export const restoreAccount = (token: string, id: string): Promise<Account> => apiFetch(`/accounts/${id}/restore`, { method: 'PATCH', body: '{}' }, token);
export type AccountOperationData = { amount: number; operation_date?: string; reason?: string; confirm: boolean };
export const transferAccounts = (token: string, data: AccountOperationData & { from_account_id: string; to_account_id: string }, idempotencyKey?: string) => apiFetch('/accounts/transfer', { method: 'POST', body: JSON.stringify(data), idempotencyKey }, token);
export const setInitialBalance = (token: string, id: string, data: AccountOperationData, idempotencyKey?: string) => apiFetch(`/accounts/${id}/initial-balance`, { method: 'POST', body: JSON.stringify(data), idempotencyKey }, token);
export const adjustAccountBalance = (token: string, id: string, data: AccountOperationData & { direction: 'INCREASE' | 'DECREASE'; reason: string }, idempotencyKey?: string) => apiFetch(`/accounts/${id}/adjustments`, { method: 'POST', body: JSON.stringify(data), idempotencyKey }, token);
export type AccountTransaction = {
  id: string;
  type: string;
  amount: number | string;
  account_id: string;
  related_account_id: string | null;
  order_id: string | null;
  operation_date: string;
  created_at: string;
  reason: string | null;
  client_name: string | null;
  related_account_name: string | null;
};

export type AccountHistoryDirection = 'all' | 'in' | 'out';

export type AccountHistoryParams = {
  start_date?: string;
  end_date?: string;
  direction?: AccountHistoryDirection;
  limit?: number;
  cursor?: string | null;
};

export type AccountHistoryResponse = {
  account: Account;
  balance: number | string;
  start_date: string;
  end_date: string;
  incoming: number | string;
  outgoing: number | string;
  has_more: boolean;
  next_cursor: string | null;
  transactions: AccountTransaction[];
};

export async function getAccountTransactions(
  token: string,
  id: string,
  params: AccountHistoryParams = {}
): Promise<AccountHistoryResponse> {
  const query = new URLSearchParams();

  if (params.start_date) {
    query.set('start_date', params.start_date);
  }

  if (params.end_date) {
    query.set('end_date', params.end_date);
  }

  query.set('direction', params.direction ?? 'all');
  query.set('limit', String(params.limit ?? 30));

  if (params.cursor) {
    query.set('cursor', params.cursor);
  }

  return apiFetch(
    `/accounts/${id}/transactions?${query.toString()}`,
    {},
    token
  );
}
