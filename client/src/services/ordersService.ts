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
  order: CreateOrderData
): Promise<Order> {
  return apiFetch(
    '/orders',
    {
      method: 'POST',
      body: JSON.stringify(order),
    },
    token
  );
}


// Редактирование заказа

export async function updateOrder(
  token: string,
  orderId: string,
  data: UpdateOrderData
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
  status: string
): Promise<Order> {
  return apiFetch(
    `/orders/${orderId}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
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
  orderId: string
): Promise<Order> {
  return apiFetch(
    `/orders/${orderId}/repeat`,
    {
      method: 'POST',
    },
    token
  );
}