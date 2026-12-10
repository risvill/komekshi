import { apiFetch } from './api';

export type Payment = {
  id: string;
  order_id: string;
  account_id: string;
  amount: number | string;
  payment_date: string;
  created_at: string;
  account_name: string;
  account_type: 'KASPI' | 'CASH';
};

export type CreatePaymentData = {
  account_id: string;
  amount: number;
  payment_date?: string;
  note?: string | null;
};

export async function getPaymentsForOrder(
  token: string,
  orderId: string
): Promise<Payment[]> {
  return apiFetch(
    `/orders/${orderId}/payments`,
    {},
    token
  );
}

export async function createPayment(
  token: string,
  orderId: string,
  payment: CreatePaymentData,
  idempotencyKey?: string
): Promise<Payment> {
  return apiFetch(
    `/orders/${orderId}/payments`,
    {
      method: 'POST',
      idempotencyKey,
      body: JSON.stringify(payment),
    },
    token
  );
}
export const updatePayment = (token: string, id: string, data: Partial<CreatePaymentData> & { reason: string }, idempotencyKey?: string): Promise<Payment> => apiFetch(`/payments/${id}`, { method: 'PATCH', body: JSON.stringify(data), idempotencyKey }, token);
export const deletePayment = (token: string, id: string, data: { reason: string; confirm: boolean }, idempotencyKey?: string) => apiFetch(`/payments/${id}`, { method: 'DELETE', body: JSON.stringify(data), idempotencyKey }, token);
export const getPaymentHistory = (token: string, orderId: string) => apiFetch(`/orders/${orderId}/payment-history`, {}, token);
export const getRefundsForOrder = (token: string, orderId: string) => apiFetch(`/orders/${orderId}/refunds`, {}, token);
export type CreateRefundData = { account_id: string; amount: number; reason: string; operation_date?: string; confirm: boolean };
export const createRefund = (token: string, orderId: string, data: CreateRefundData, idempotencyKey?: string) => apiFetch(`/orders/${orderId}/refunds`, { method: 'POST', body: JSON.stringify(data), idempotencyKey }, token);
export type UpdateRefundData = {
  account_id?: string;
  amount?: number;
  operation_date?: string;
  reason: string;
};

export const updateRefund = (
  token: string,
  id: string,
  data: UpdateRefundData,
  idempotencyKey?: string
) =>
  apiFetch(
    `/refunds/${id}`,
    {
      method: 'PATCH',
      body: JSON.stringify(data),
      idempotencyKey,
    },
    token
  );

export const deleteRefund = (
  token: string,
  id: string,
  data: { reason: string; confirm: boolean },
  idempotencyKey?: string
) =>
  apiFetch(
    `/refunds/${id}`,
    {
      method: 'DELETE',
      body: JSON.stringify(data),
      idempotencyKey,
    },
    token
  );

export const getRefundHistory = (
  token: string,
  orderId: string
) =>
  apiFetch(
    `/orders/${orderId}/refund-history`,
    {},
    token
  );