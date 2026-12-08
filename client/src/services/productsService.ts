
import { apiFetch } from './api';
import { Product } from '@/types/product';

export async function getProducts(token: string, filters: { archived?: boolean; search?: string } = {}): Promise<Product[]> {
  const query = new URLSearchParams({ archived: String(filters.archived ?? false), search: filters.search ?? "" });
  return apiFetch(`/products?${query}`, {}, token);
}

export type CreateProductData = {
  name: string;
  price: number;
  unit: 'piece' | 'portion';
  pieces_per_portion?: number;
  allow_duplicate?: boolean;
};

export type UpdateProductData = CreateProductData;

export async function createProduct(
  token: string,
  product: CreateProductData
): Promise<Product> {
  return apiFetch(
    '/products',
    {
      method: 'POST',
      body: JSON.stringify(product),
    },
    token
  );
}

export async function updateProduct(
  token: string,
  productId: Product['id'],
  product: UpdateProductData
): Promise<Product> {
  return apiFetch(
    `/products/${productId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(product),
    },
    token
  );
}

export async function deleteProduct(
  token: string,
  productId: Product['id']
): Promise<void> {
  await apiFetch(
    `/products/${productId}`,
    {
      method: 'DELETE',
    },
    token
  );
}

export async function archiveProduct(
  token: string,
  id: string
): Promise<Product> {
  return apiFetch(
    `/products/${id}/archive`,
    {
      method: 'PATCH',
      body: '{}',
    },
    token
  );
}

export async function restoreProduct(
  token: string,
  id: string
): Promise<Product> {
  return apiFetch(
    `/products/${id}/restore`,
    {
      method: 'PATCH',
      body: '{}',
    },
    token
  );
}