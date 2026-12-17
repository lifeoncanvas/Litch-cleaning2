/**
 * @file api.js
 * @description Centralized API client for the Licht Cleaning frontend and the
 *              Spring Boot REST API.
 *
 *              Rule: a failed request is NEVER reported as a success. Write
 *              operations (login, register, booking, quote, payment) throw or
 *              return { success: false } so the UI can show a real error.
 *              Read operations may fall back to the last cached copy, but say so
 *              via the `fromCache` flag.
 */

const getApiBaseUrl = () => {
  if (process.env.REACT_APP_API_URL) return process.env.REACT_APP_API_URL;
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return '/api';
  }
  return 'http://localhost:8081/api';
};

export const API_BASE_URL = getApiBaseUrl();

const CONNECTION_ERROR = 'We could not reach our booking server. Please try again in a few minutes or call us.';

/* ------------------------------------------------------------------ */
/* Token helpers                                                       */
/* ------------------------------------------------------------------ */
export const getAuthToken = () => {
  try {
    return localStorage.getItem('licht_jwt_token') || '';
  } catch {
    return '';
  }
};

export const setAuthToken = (token) => {
  try {
    if (token) localStorage.setItem('licht_jwt_token', token);
    else localStorage.removeItem('licht_jwt_token');
  } catch (e) {
    console.warn('Could not store JWT token:', e);
  }
};

const getHeaders = () => {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
};

/**
 * Parse a response as JSON. Throws on non-2xx, HTML fallbacks and invalid JSON.
 */
export const safeJsonFetch = async (res, contextName = 'Request') => {
  const text = await res.text();
  const trimmed = (text || '').trim();
  if (!trimmed) {
    if (!res.ok) throw new Error(`${contextName} failed (HTTP ${res.status}).`);
    return {};
  }
  if (trimmed.startsWith('<')) {
    throw new Error(`${contextName} failed: server returned an HTML page (HTTP ${res.status}).`);
  }
  let data;
  try {
    data = JSON.parse(trimmed);
  } catch {
    throw new Error(`${contextName} failed: invalid server response.`);
  }
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `${contextName} failed (HTTP ${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return data;
};

const REQUEST_TIMEOUT_MS = 20000;

/** Fired when the server says the saved sign-in is no longer valid (expired or revoked). */
export const SESSION_EXPIRED_EVENT = 'licht:session-expired';

/**
 * fetch + safeJsonFetch with a timeout. Network failures and timeouts become friendly
 * errors (err.timeout = true when the server may still have processed the request).
 * A 401 on a request that carried a token clears it and fires SESSION_EXPIRED_EVENT.
 */
const request = async (path, { method = 'GET', body, context = 'Request', timeoutMs = REQUEST_TIMEOUT_MS } = {}) => {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const hadToken = Boolean(getAuthToken());
  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: getHeaders(),
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller ? controller.signal : undefined,
    });
  } catch (e) {
    if (e && e.name === 'AbortError') {
      const err = new Error(
        method === 'GET'
          ? 'The server took too long to answer. Please try again.'
          : 'We could not confirm this with the server in time. Please check before trying again (for bookings, look in My bookings).'
      );
      err.timeout = true;
      throw err;
    }
    throw new Error(CONNECTION_ERROR);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (res.status === 401 && hadToken && !path.startsWith('/auth/')) {
    setAuthToken(null);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
    const err = new Error('Your session has expired. Please sign in again.');
    err.status = 401;
    err.sessionExpired = true;
    throw err;
  }
  return safeJsonFetch(res, context);
};

/** Wrap auth calls so the UI always gets { success, message, user?, token? }. */
const authRequest = async (path, body, context) => {
  try {
    const data = await request(path, { method: 'POST', body, context });
    if (data?.token) setAuthToken(data.token);
    else if (data?.data?.token) setAuthToken(data.data.token);
    return data;
  } catch (err) {
    let message;
    if (err.status === 400 || err.status === 401 || err.status === 403 || err.status === 409) {
      // Credential / validation problems: show the server's explanation if it gave one.
      message = err.message && !/^(Unauthorized|Forbidden|Bad Request|Conflict)$/i.test(err.message)
        ? err.message
        : 'That didn\'t work. Check your details and try again.';
    } else if (err.status) {
      message = `${context} is unavailable right now. Please try again in a few minutes.`;
    } else {
      message = err.message;
    }
    return { success: false, message };
  }
};

/* ------------------------------------------------------------------ */
/* Health                                                              */
/* ------------------------------------------------------------------ */
export const checkBackendHealth = async () => {
  try {
    const data = await request('/health', { context: 'Health check' });
    return { online: true, data };
  } catch (err) {
    return { online: false, error: err.message };
  }
};

/* ------------------------------------------------------------------ */
/* Authentication                                                      */
/* ------------------------------------------------------------------ */
export const apiLogin = (email, password) => authRequest('/auth/login', { email, password }, 'Sign in');
export const apiAdminLogin = (email, password) => authRequest('/auth/admin-login', { email, password }, 'Admin sign in');
export const apiRegister = (userData) => authRequest('/auth/register', userData, 'Registration');
export const apiForgotPassword = (email) => authRequest('/auth/forgot-password', { email }, 'Password reset');
export const apiResetPassword = (email, token, newPassword) =>
  authRequest('/auth/reset-password', { email, token, newPassword }, 'Password reset');

export const apiLogout = () => setAuthToken(null);

/* ------------------------------------------------------------------ */
/* Bookings                                                            */
/* ------------------------------------------------------------------ */
const readCache = (key) => {
  try {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) : [];
  } catch {
    return [];
  }
};

/** Admin: all bookings. Throws if the server is unreachable (no silent local fallback). */
export const apiFetchAllBookings = () => request('/bookings', { context: 'Load bookings' });

/** Client: own bookings. Falls back to the cached copy, flagged with fromCache. */
export const apiFetchMyBookings = async (email) => {
  try {
    const data = await request('/bookings/my', { context: 'Load bookings' });
    return { bookings: Array.isArray(data) ? data : [], fromCache: false };
  } catch (err) {
    const list = readCache('licht_bookings').filter((b) => !email || String(b.clientEmail || '').toLowerCase() === String(email).toLowerCase());
    return { bookings: list, fromCache: true, error: err.message };
  }
};

/** Throws on failure so the UI never shows a booking that was not saved. */
export const apiCreateBooking = (bookingData) =>
  request('/bookings', { method: 'POST', body: bookingData, context: 'Create booking' });

/** Booking by id: works for the owner/admin, or with the pay-link token from the email (t). */
export const apiFetchBookingById = async (id, payToken) => {
  try {
    const q = payToken ? `?t=${encodeURIComponent(payToken)}` : '';
    return await request(`/bookings/${encodeURIComponent(id)}${q}`, { context: 'Load booking' });
  } catch {
    return null;
  }
};

const bookingAction = (id, action, method, body, context) =>
  request(`/bookings/${encodeURIComponent(id)}/${action}`, { method, body, context });

export const apiAssignCleaner = (id, cleanerName) => bookingAction(id, 'assign', 'PUT', { cleaner: cleanerName }, 'Assign cleaner');
export const apiSendPaymentRequest = (id) => bookingAction(id, 'request-payment', 'POST', undefined, 'Send payment request');
export const apiDispatchBooking = (id, dispatchData) => bookingAction(id, 'dispatch', 'PUT', dispatchData, 'Dispatch booking');
export const apiUpdateBookingStatus = (id, status) => bookingAction(id, 'status', 'PUT', { status }, 'Update status');
export const apiDeleteBooking = (id) =>
  request(`/bookings/${encodeURIComponent(id)}`, { method: 'DELETE', context: 'Delete booking' });
export const apiCancelBooking = (id) => bookingAction(id, 'cancel', 'PUT', undefined, 'Cancel booking');

export const apiVerifyBookingOtp = async (id, otp) => {
  try {
    return await bookingAction(id, 'verify-otp', 'PUT', { otp }, 'Verify PIN');
  } catch (err) {
    return { success: false, message: err.message };
  }
};

/* ------------------------------------------------------------------ */
/* Quotes                                                              */
/* ------------------------------------------------------------------ */
/** Throws on failure so the enquiry form can tell the visitor it was NOT sent. */
export const apiSubmitQuote = (quoteData) =>
  request('/quotes', { method: 'POST', body: quoteData, context: 'Send enquiry' });

export const apiFetchQuotes = () => request('/quotes', { context: 'Load quotes' });
export const apiUpdateQuoteStatus = (id, status) =>
  request(`/quotes/${encodeURIComponent(id)}/status`, { method: 'PUT', body: { status }, context: 'Update quote' });

/* ------------------------------------------------------------------ */
/* Operatives & fleet                                                  */
/* ------------------------------------------------------------------ */
export const apiFetchOperatives = () => request('/operatives', { context: 'Load operatives' });
export const apiCreateOperative = (op) => request('/operatives', { method: 'POST', body: op, context: 'Add cleaner' });
export const apiUpdateOperativeStatus = (id, status) =>
  request(`/operatives/${encodeURIComponent(id)}/status`, { method: 'PUT', body: { status }, context: 'Update operative' });
/* Inventory (admin only) */
export const apiFetchInventory = () => request('/inventory', { context: 'Load inventory' });
export const apiCreateInventoryItem = (item) =>
  request('/inventory', { method: 'POST', body: item, context: 'Add item' });
export const apiUpdateInventoryItem = (id, item) =>
  request(`/inventory/${encodeURIComponent(id)}`, { method: 'PUT', body: item, context: 'Update item' });
export const apiAdjustInventoryStock = (id, delta) =>
  request(`/inventory/${encodeURIComponent(id)}/adjust`, { method: 'PATCH', body: { delta }, context: 'Adjust stock' });
export const apiDeleteInventoryItem = (id) =>
  request(`/inventory/${encodeURIComponent(id)}`, { method: 'DELETE', context: 'Delete item' });

export const apiFetchFleet = () => request('/fleet', { context: 'Load fleet' });
export const apiUpdateFleetStatus = (id, status) =>
  request(`/fleet/${encodeURIComponent(id)}/status`, { method: 'PUT', body: { status }, context: 'Update fleet' });

/* ------------------------------------------------------------------ */
/* PayPal — orders are created and captured by our server only         */
/* ------------------------------------------------------------------ */
/** Throws when the server can't provide PayPal settings: online payment is then unavailable. */
export const apiGetPayPalConfig = () => request('/payments/paypal/config', { context: 'Online payment' });

/** The server charges the booking's outstanding balance; no amount is sent from the browser. */
export const apiCreatePayPalOrder = (bookingId, payToken) =>
  request('/payments/paypal/create-order', {
    method: 'POST',
    body: { bookingId, t: payToken || undefined },
    context: 'Start PayPal payment',
  });

export const apiCapturePayPalOrder = (orderId, bookingId, payToken) =>
  request('/payments/paypal/capture-order', {
    method: 'POST',
    body: { orderId, bookingId, t: payToken || undefined },
    context: 'Confirm PayPal payment',
    timeoutMs: 45000,
  });

const apiService = {
  checkBackendHealth,
  apiLogin,
  apiAdminLogin,
  apiRegister,
  apiLogout,
  apiForgotPassword,
  apiResetPassword,
  apiFetchAllBookings,
  apiFetchMyBookings,
  apiCreateBooking,
  apiFetchBookingById,
  apiAssignCleaner,
  apiSendPaymentRequest,
  apiDispatchBooking,
  apiUpdateBookingStatus,
  apiDeleteBooking,
  apiUpdateQuoteStatus,
  apiCreateOperative,
  apiVerifyBookingOtp,
  apiCancelBooking,
  apiSubmitQuote,
  apiFetchQuotes,
  apiFetchOperatives,
  apiUpdateOperativeStatus,
  apiFetchFleet,
  apiUpdateFleetStatus,
  apiGetPayPalConfig,
  apiCreatePayPalOrder,
  apiCapturePayPalOrder,
};

export default apiService;
