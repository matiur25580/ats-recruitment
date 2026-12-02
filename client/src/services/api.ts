import axios, { InternalAxiosRequestConfig } from 'axios';

let accessToken: string | null = null;
let refreshPromise: Promise<{ token: string; user: unknown }> | null = null;

export const setAccessToken = (token: string | null): void => {
  accessToken = token;
};

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  withCredentials: true,
});

api.interceptors.request.use(
  (config) => {
    if (accessToken && config.headers) config.headers.Authorization = `Bearer ${accessToken}`;
    return config;
  },
  (error) => Promise.reject(error)
);

const withCrossTabRefreshLock = <T>(work: () => Promise<T>): Promise<T> => {
  const lockManager = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { locks?: { request: <R>(name: string, callback: () => Promise<R>) => Promise<R> } }).locks
    : undefined;
  return lockManager ? lockManager.request('hireflow-session-refresh', work) : work();
};

export const refreshAccessToken = (): Promise<{ token: string; user: unknown }> => {
  if (!refreshPromise) {
    refreshPromise = withCrossTabRefreshLock(() => api.post('/auth/refresh'))
      .then((response) => {
        const token = response.data?.token;
        if (typeof token !== 'string') throw new Error('Refresh response did not include an access token');
        setAccessToken(token);
        return { token, user: response.data.user };
      })
      .finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
};

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config as (InternalAxiosRequestConfig & { _sessionRetry?: boolean }) | undefined;
    const url = config?.url || '';
    const publicAuthRequest = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout', '/auth/forgot-password', '/auth/reset-password']
      .some((path) => url.includes(path));
    if (error.response?.status !== 401 || !config || config._sessionRetry || publicAuthRequest) {
      return Promise.reject(error);
    }

    config._sessionRetry = true;
    try {
      const session = await refreshAccessToken();
      config.headers.Authorization = `Bearer ${session.token}`;
      return api(config);
    } catch (refreshError) {
      setAccessToken(null);
      localStorage.removeItem('user');
      return Promise.reject(refreshError);
    }
  }
);

export default api;
