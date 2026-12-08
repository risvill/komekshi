import { Platform } from 'react-native';
import Constants from 'expo-constants';

const API_URL =
  Platform.OS === 'ios' && Constants.isDevice
    ? 'http://172.20.10.2:3000'
    : 'http://127.0.0.1:3000';

const REQUEST_TIMEOUT = 30000;

type UnauthorizedHandler = (() => void) | null;

let unauthorizedHandler: UnauthorizedHandler = null;

export function setUnauthorizedHandler(
  handler: UnauthorizedHandler
) {
  unauthorizedHandler = handler;
}

export { API_URL };


// ==========================================
// API ERROR
// ==========================================

export class ApiError extends Error {
  status: number;
  code: string | null;
  data: any;

  constructor(
    message: string,
    status = 0,
    code: string | null = null,
    data: any = null
  ) {
    super(message);

    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}


// ==========================================
// REQUEST OPTIONS
// ==========================================

export type ApiRequestOptions = RequestInit & {
  idempotencyKey?: string;
  timeout?: number;
};


// ==========================================
// API FETCH
// ==========================================

export async function apiFetch(
  endpoint: string,
  options: ApiRequestOptions = {},
  token?: string | null
) {
  const {
    idempotencyKey,
    timeout = REQUEST_TIMEOUT,
    signal: externalSignal,
    ...requestOptions
  } = options;

  const controller = new AbortController();

  let timedOut = false;

  const abortRequest = () => {
    controller.abort();
  };

  if (externalSignal?.aborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener(
      'abort',
      abortRequest
    );
  }

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeout);

  try {
    const headers = new Headers(
      requestOptions.headers
    );

    if (!headers.has('Content-Type')) {
      headers.set(
        'Content-Type',
        'application/json'
      );
    }

    if (token) {
      headers.set(
        'Authorization',
        `Bearer ${token}`
      );
    }

    if (idempotencyKey) {
      headers.set(
        'Idempotency-Key',
        idempotencyKey
      );
    }

    const response = await fetch(
      `${API_URL}${endpoint}`,
      {
        ...requestOptions,
        headers,
        signal: controller.signal,
      }
    );

    // Истёкший или недействительный токен

    if (response.status === 401 && token) {
      unauthorizedHandler?.();

      throw new ApiError(
        'Сессия истекла. Войдите снова',
        401,
        'UNAUTHORIZED'
      );
    }

    // Ответ без содержимого

    if (response.status === 204) {
      return null;
    }

    // Безопасное чтение ответа

    const responseText = await response.text();

    let data: any = null;

    if (responseText) {
      try {
        data = JSON.parse(responseText);
      } catch {
        if (response.ok) {
          throw new ApiError(
            'Сервер вернул некорректный ответ',
            response.status,
            'INVALID_RESPONSE'
          );
        }
      }
    }

    // Ошибка сервера

    if (!response.ok) {
      throw new ApiError(
        typeof data?.message === 'string'
          ? data.message
          : 'Не удалось выполнить запрос',

        response.status,

        typeof data?.code === 'string'
          ? data.code
          : null,

        data
      );
    }

    return data;

  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    if (timedOut) {
      throw new ApiError(
        'Сервер не ответил вовремя. Проверьте результат операции перед повторной попыткой',
        0,
        'REQUEST_TIMEOUT'
      );
    }

    if (controller.signal.aborted) {
      throw new ApiError(
        'Запрос отменён',
        0,
        'REQUEST_ABORTED'
      );
    }

    throw new ApiError(
      'Не удалось подключиться к серверу. Проверьте подключение к интернету',
      0,
      'NETWORK_ERROR'
    );

  } finally {
    clearTimeout(timeoutId);

    externalSignal?.removeEventListener(
      'abort',
      abortRequest
    );
  }
}