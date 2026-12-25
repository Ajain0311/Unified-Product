import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse, AxiosError } from 'axios';
import { AppEnvironment } from '../config/environment';
import { storage } from './storage';

export interface AppError {
  message: string;
  statusCode?: number;
  isNetworkError?: boolean;
  isOffline?: boolean;
  isServerDown?: boolean;
  isTimeout?: boolean;
  isUnauthorized?: boolean;
  errors?: string[];
}

export interface AppRequestConfig extends AxiosRequestConfig {
  suppressAuthPrompt?: boolean;
  requestIdentity?: string | null;
}

export const createIdempotencyKey = (): string =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    const value = character === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });

export class ApiError extends Error implements AppError {
  statusCode?: number;
  isNetworkError?: boolean;
  isOffline?: boolean;
  isServerDown?: boolean;
  isTimeout?: boolean;
  isUnauthorized?: boolean;
  errors?: string[];

  constructor(message: string, options?: Partial<AppError>) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = options?.statusCode;
    this.isNetworkError = options?.isNetworkError;
    this.isOffline = options?.isOffline;
    this.isServerDown = options?.isServerDown;
    this.isTimeout = options?.isTimeout;
    this.isUnauthorized = options?.isUnauthorized;
    this.errors = options?.errors;
  }
}

interface CacheEntry {
  data: any;
  timestamp: number;
  ttlMs: number;
}

const CACHEABLE_PREFIXES: Record<string, number> = {
  banners: 60000,
  categories: 120000,
  restaurants: 30000,
  config: 300000,
  support: 120000,
  addresses: 30000,
};

// Exact-path caches avoid accidentally caching private sub-routes (e.g. /marketplace/conversations).
const CACHEABLE_EXACT_PATHS: Record<string, number> = {
  marketplace: 30000,
  'marketplace/categories': 120000,
};

class ApiClient {
  private client: AxiosInstance;
  private onUnauthorizedCallback: (() => void) | null = null;
  private isDeviceOnline: boolean = true;
  private generation = 0;
  private cacheIdentity: string | null = null;
  private cache = new Map<string, CacheEntry>();
  private inFlightRequests = new Map<string, Promise<any>>();

  constructor() {
    this.client = axios.create({
      baseURL: AppEnvironment.baseUrl,
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    });

    this.setupInterceptors();
  }

  public setDeviceOnline(online: boolean) {
    this.isDeviceOnline = online;
  }

  public getDeviceOnline(): boolean {
    return this.isDeviceOnline;
  }

  public registerUnauthorizedHandler(callback: () => void) {
    this.onUnauthorizedCallback = callback;
  }

  private setupInterceptors() {
    // Request interceptor: attach bearer token and log
    this.client.interceptors.request.use(
      async (config) => {
        // Fast pre-check: if device is confirmed offline, reject immediately with clear offline message
        if (!this.isDeviceOnline) {
          throw new ApiError('No internet connection. Please check your network and try again.', {
            isNetworkError: true,
            isOffline: true,
          });
        }

        // Dynamically ensure baseURL matches environment in case of runtime change
        config.baseURL = AppEnvironment.baseUrl;

        // Prevent double '/api/api/' if caller provides '/api/...'
        if (config.url && config.baseURL && config.baseURL.endsWith('/api')) {
          if (config.url.startsWith('/api/')) {
            config.url = config.url.substring(4);
          } else if (config.url.startsWith('api/')) {
            config.url = '/' + config.url.substring(4);
          }
        }

        if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
          delete config.headers['Content-Type'];
        }

        const method = config.method?.toLowerCase();
        if (
          method &&
          ['post', 'put', 'patch', 'delete'].includes(method) &&
          !config.headers['Idempotency-Key']
        ) {
          config.headers['Idempotency-Key'] = createIdempotencyKey();
        }

        const request = config as AppRequestConfig;
        const token = await storage.getToken();
        if (request.requestIdentity !== undefined && request.requestIdentity !== token) {
          throw new ApiError('Session changed. Please retry.');
        }
        request.requestIdentity = token;
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }

        if (AppEnvironment.enableLogging) {
          console.log(
            `[API Request] ${config.method?.toUpperCase()} ${config.baseURL}${config.url}`,
          );
        }

        return config;
      },
      (error) => Promise.reject(this.normalizeError(error)),
    );

    // Response interceptor: handle 401, server down, and timeouts
    this.client.interceptors.response.use(
      (response: AxiosResponse) => {
        if (AppEnvironment.enableLogging) {
          console.log(`[API Response] ${response.status} ${response.config.url}`);
        }
        return response;
      },
      async (error: AxiosError) => {
        const normalized = this.normalizeError(error);

        // Ordinary network errors should NEVER trigger logout
        const requestConfig = error.config as AppRequestConfig | undefined;
        if (
          normalized.isUnauthorized &&
          !requestConfig?.suppressAuthPrompt &&
          requestConfig?.requestIdentity === (await storage.getToken())
        ) {
          if (this.onUnauthorizedCallback) {
            this.onUnauthorizedCallback();
          }
        }

        if (AppEnvironment.enableLogging) {
          console.warn(`[API Error] ${normalized.statusCode || 'NETWORK'} - ${normalized.message}`);
        }

        return Promise.reject(normalized);
      },
    );
  }

  public normalizeError(error: any): ApiError {
    if (error instanceof ApiError) {
      return error;
    }

    if (axios.isAxiosError(error)) {
      const axiosErr = error as AxiosError<any>;

      // Network timeout
      if (axiosErr.code === 'ECONNABORTED' || axiosErr.message.includes('timeout')) {
        return new ApiError('Request timed out. Please check your connection and try again.', {
          isTimeout: true,
          statusCode: 408,
        });
      }

      // No HTTP response received from server
      if (!axiosErr.response) {
        if (!this.isDeviceOnline) {
          return new ApiError(
            'No internet connection. Please verify your device is connected to Wi-Fi or mobile data.',
            { isNetworkError: true, isOffline: true },
          );
        }
        return new ApiError(
          'Unable to reach the SuperApp server. Please verify your network or try again in a few moments.',
          { isNetworkError: true, isServerDown: true },
        );
      }

      const status = axiosErr.response.status;
      const data = axiosErr.response.data;

      // Extract error message from ASP.NET Core ApiResponse or standard payload
      let message = 'An unexpected server error occurred.';
      let errors: string[] = [];

      if (typeof data === 'string') {
        message = data;
      } else if (data) {
        message =
          data.message ||
          data.title ||
          (data.errors ? Object.values(data.errors).flat().join(', ') : message);
        if (Array.isArray(data.errors)) {
          errors = data.errors;
        }
      }

      if (status === 401) {
        return new ApiError(message || 'Authentication expired or invalid. Please log in again.', {
          statusCode: 401,
          isUnauthorized: true,
        });
      }

      if (status === 403) {
        return new ApiError(message || 'You do not have permission to perform this action.', {
          statusCode: 403,
        });
      }

      if (status === 404) {
        return new ApiError(message || 'The requested resource was not found.', {
          statusCode: 404,
        });
      }

      if (status >= 500) {
        return new ApiError(message || 'Server encountered an error. Please try again shortly.', {
          statusCode: status,
        });
      }

      return new ApiError(message, {
        statusCode: status,
        errors,
      });
    }

    return new ApiError(error?.message || 'An unexpected application error occurred.');
  }

  private getCacheKey(url: string, config?: AxiosRequestConfig): string {
    const paramsKey = config?.params ? JSON.stringify(config.params) : '';
    return `${url}:${paramsKey}`;
  }

  public clearCache(keyword?: string) {
    if (!keyword) {
      this.generation++;
      this.inFlightRequests.clear();
      this.cache.clear();
      return;
    }
    for (const key of this.cache.keys()) {
      if (key.includes(keyword)) {
        this.cache.delete(key);
      }
    }
    for (const key of this.inFlightRequests.keys()) {
      if (key.includes(keyword)) {
        this.inFlightRequests.delete(key);
      }
    }
  }

  async get<T = any>(url: string, config?: AppRequestConfig): Promise<T> {
    const identity = await storage.getToken();
    if (identity !== this.cacheIdentity) {
      this.clearCache();
      this.cacheIdentity = identity;
    }
    const cacheKey = this.getCacheKey(url, config);
    const isNoCache = config?.headers?.['Cache-Control'] === 'no-cache';

    // 1. Instant cache hit check (0ms memory lookup)
    if (isNoCache) this.clearCache(url);
    const generation = this.generation;
    if (!isNoCache) {
      const cached = this.cache.get(cacheKey);
      if (cached && Date.now() - cached.timestamp < cached.ttlMs) {
        return cached.data;
      }
    }

    // 2. In-flight promise reuse to prevent duplicate concurrent network requests
    if (!isNoCache && this.inFlightRequests.has(cacheKey)) {
      return this.inFlightRequests.get(cacheKey)!;
    }

    const promise = (async () => {
      try {
        const response = await this.client.get<T>(url, {
          ...config,
          requestIdentity: identity,
        } as AppRequestConfig);
        if (identity !== (await storage.getToken()))
          throw new ApiError('Session changed. Please retry.');
        const data = response.data;

        // Auto-cache common read feeds
        if (!isNoCache && generation === this.generation) {
          const segments = url
            .replace(/^\/api\//, '/')
            .split('?')[0]
            .split('/')
            .filter(Boolean);
          const exactPath = segments.join('/');
          const ttl =
            CACHEABLE_EXACT_PATHS[exactPath] ??
            (segments[0] ? CACHEABLE_PREFIXES[segments[0]] : undefined);
          if (ttl) {
            if (this.cache.size >= 100) this.cache.delete(this.cache.keys().next().value!);
            this.cache.set(cacheKey, { data, timestamp: Date.now(), ttlMs: ttl });
          }
        }

        return data;
      } finally {
        if (!isNoCache && generation === this.generation) this.inFlightRequests.delete(cacheKey);
      }
    })();

    if (!isNoCache) this.inFlightRequests.set(cacheKey, promise);
    return promise;
  }

  async post<T = any>(url: string, data?: any, config?: AppRequestConfig): Promise<T> {
    const response = await this.client.post<T>(url, data, config);
    this.clearCache();
    return response.data;
  }

  async put<T = any>(url: string, data?: any, config?: AppRequestConfig): Promise<T> {
    const response = await this.client.put<T>(url, data, config);
    this.clearCache();
    return response.data;
  }

  async delete<T = any>(url: string, config?: AppRequestConfig): Promise<T> {
    const response = await this.client.delete<T>(url, config);
    this.clearCache();
    return response.data;
  }
}

export const apiClient = new ApiClient();
