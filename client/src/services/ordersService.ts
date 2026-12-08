import { apiFetch } from './api';

import type {
  Order,
  OrderDeliveryData,
  UpdateOrderData,
} from '@/types/order';


export type CreateOrderItemData = {
  product_id?: string;
  name: string;
  quantity: number;
  price: number;
  unit: 'piece' | 'portion';
};


export type CreateOrderData = Partial<OrderDeliveryData> & {
  status?: "DRAFT" | "ACCEPTED";
  client_id?: string | null;
  discount_type?: 'PERCENT' | 'FIXED' | null;
  discount_value?: number | null;
  order_date?: string | null;
  order_time?: string | null;
  items: CreateOrderItemData[];
};


// Получение всех заказов

export async function getOrders(
  token: string
): Promise<Order[]> {
  return apiFetch('/orders', {}, token);
}


// Создание заказа

export async function createOrder(
  token: string,
  order: CreateOrderData,
  idempotencyKey?: string
): Promise<Order> {
  return apiFetch(
    '/orders',
    {
      method: 'POST',
      idempotencyKey,
      body: JSON.stringify(order),
    },
    token
  );
}


// Редактирование заказа

export async function updateOrder(
  token: string,
  orderId: string,
  data: UpdateOrderData & { confirm_refund?: boolean; refund_account_id?: string; refund_amount?: number }
): Promise<Order> {
  return apiFetch(
    `/orders/${orderId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(data),
    },
    token
  );
}


// Изменение статуса заказа

export async function updateOrderStatus(
  token: string,
  orderId: string,
  status: string,
  confirmation: { confirm_unfinished_tasks?: boolean; complete_unfinished_tasks?: boolean } = {}
): Promise<Order> {
  return apiFetch(
    `/orders/${orderId}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status, ...confirmation }),
    },
    token
  );
}


// Получение задач заказа

export async function getTasksForOrder(
  token: string,
  orderId: string
) {
  return apiFetch(
    `/orders/${orderId}/tasks`,
    {},
    token
  );
}


// Повторение заказа

export async function repeatOrder(
  token: string,
  orderId: string,
  idempotencyKey?: string
): Promise<Order> {
  return apiFetch(
    `/orders/${orderId}/repeat`,
    {
      method: 'POST',
      idempotencyKey,
    },
    token
  );
}
export const restoreOrder = (token: string, id: string, confirm = false): Promise<Order> => apiFetch(`/orders/${id}/restore`, { method: 'PATCH', body: JSON.stringify({ confirm }) }, token);
export type CancelOrderData = { confirm?: boolean; refund_type?: 'FULL' | 'PARTIAL' | 'NONE'; refund_amount?: number; refund_account_id?: string; expected_net_paid_amount?: number; expected_updated_at?: string };
export const cancelOrder = (token: string, id: string, data: CancelOrderData = {}) => apiFetch(`/orders/${id}/cancel`, { method: 'PATCH', body: JSON.stringify(data) }, token);
export const deleteOrder = (token: string, id: string, data: { confirm?: boolean; expected_updated_at?: string; expected_task_ids?: string[] } = {}) => apiFetch(`/orders/${id}`, { method: 'DELETE', body: JSON.stringify(data) }, token);
