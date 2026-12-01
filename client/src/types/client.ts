export type Client = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  completed_orders_count: number;
};
export type ClientAddress = {
  id: string;
  client_id: string;
  label: string | null;
  address: string;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ClientAddressData = {
  label?: string | null;
  address: string;
};