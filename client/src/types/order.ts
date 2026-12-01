export type DeliveryType = 'PICKUP' | 'DELIVERY' | null;

export type OrderItemFromApi = {
  id: string;
  product_id: string | null;
  name: string;
  quantity: string;
  price: string;
  unit: 'piece' | 'portion';
  pieces_per_portion: number;
};

export type Order = {
  id: string;
  client_id: string | null;
  client_name: string | null;
  status: string;
  subtotal: string;
  discount_type: 'PERCENT' | 'FIXED' | null;
  discount_value: string | null;
  total: string;
  order_date: string | null;
  order_time: string | null;
  delivery_type: DeliveryType;
  address: string | null;
  wishes?: string | null;
  created_at: string;
  updated_at: string;
  items: OrderItemFromApi[];
};

export type OrderDeliveryData = {
  delivery_type: DeliveryType;
  address?: string | null;
  address_id?: string | null;
  address_label?: string | null;
  save_address?: boolean;
};

export type UpdateOrderItem = {
  id?: string;
  product_id: string | null;
  quantity: number;
};

export type UpdateOrderData = OrderDeliveryData & {
  client_id: string | null;
  discount_type: 'PERCENT' | 'FIXED' | null;
  discount_value: number | null;
  order_date: string | null;
  order_time: string | null;
  items: UpdateOrderItem[];
};