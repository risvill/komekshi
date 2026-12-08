import { apiFetch } from './api';

import type {
  Client,
  ClientAddress,
  ClientAddressData,
} from '@/types/client';

import type { DeliveryType } from '@/types/order';


export type CreateClientData = {
  name: string;
  phone?: string;
  allow_duplicate?: boolean;
  email?: string;
  address?: string;
  notes?: string;
};


export type ClientOrderItem = {
  id: string;
  name: string;
  quantity: string;
  price: string;
  unit: 'piece' | 'portion';
  pieces_per_portion: number;
};


export type ClientOrder = {
  id: string;
  status: string;
  total: string;
  order_date: string | null;
  order_time: string | null;
  delivery_type: DeliveryType;
  address: string | null;
  created_at: string;
  items: ClientOrderItem[];
};


export type ClientDetails = {
  client: Client;
  orders: ClientOrder[];
  addresses: ClientAddress[];
  latest_address: string | null;
};


// Получение всех клиентов

export async function getClients(
  token: string,
  filters: { archived?: boolean; search?: string } = {}
): Promise<Client[]> {
  const query = new URLSearchParams({ archived: String(filters.archived ?? false), search: filters.search ?? "" });
  return apiFetch(`/clients?${query}`, {}, token);
}


// Создание клиента

export async function createClient(
  token: string,
  client: CreateClientData
): Promise<Client> {
  return apiFetch(
    '/clients',
    {
      method: 'POST',
      body: JSON.stringify(client),
    },
    token
  );
}


// Получение подробной информации о клиенте

export async function getClientDetails(
  token: string,
  clientId: string
): Promise<ClientDetails> {
  return apiFetch(
    `/clients/${clientId}`,
    {},
    token
  );
}


// Редактирование клиента

export async function updateClient(
  token: string,
  clientId: string,
  client: {
    name: string;
    phone?: string;
    allow_duplicate?: boolean;
  }
): Promise<Client> {
  return apiFetch(
    `/clients/${clientId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(client),
    },
    token
  );
}


// Получение сохранённых адресов клиента

export async function getClientAddresses(
  token: string,
  clientId: string
): Promise<ClientAddress[]> {
  return apiFetch(
    `/clients/${clientId}/addresses`,
    {},
    token
  );
}


// Добавление нового адреса

export async function createClientAddress(
  token: string,
  clientId: string,
  data: ClientAddressData
): Promise<ClientAddress> {
  return apiFetch(
    `/clients/${clientId}/addresses`,
    {
      method: 'POST',
      body: JSON.stringify(data),
    },
    token
  );
}


// Редактирование сохранённого адреса

export async function updateClientAddress(
  token: string,
  clientId: string,
  addressId: string,
  data: ClientAddressData
): Promise<ClientAddress> {
  return apiFetch(
    `/clients/${clientId}/addresses/${addressId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(data),
    },
    token
  );
}


// Удаление сохранённого адреса

export async function deleteClientAddress(
  token: string,
  clientId: string,
  addressId: string
): Promise<void> {
  await apiFetch(
    `/clients/${clientId}/addresses/${addressId}`,
    {
      method: 'DELETE',
    },
    token
  );
}
export const archiveClient = (token: string, id: string): Promise<Client> => apiFetch(`/clients/${id}/archive`, { method: 'PATCH', body: '{}' }, token);
export const restoreClient = (token: string, id: string): Promise<Client> => apiFetch(`/clients/${id}/restore`, { method: 'PATCH', body: '{}' }, token);
export async function deleteClient(token: string, id: string, confirm: boolean) {
  if (!confirm) throw new Error('Подтвердите удаление клиента');
  await apiFetch(`/clients/${id}`, { method: 'DELETE' }, token);
}
export const mergeClients = (token: string, primary_client_id: string, secondary_client_id: string, confirm = false) => apiFetch('/clients/merge', { method: 'POST', body: JSON.stringify({ primary_client_id, secondary_client_id, confirm }) }, token);
