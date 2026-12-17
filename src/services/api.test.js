import {
  apiGetPayPalConfig,
  apiCreatePayPalOrder,
  apiCapturePayPalOrder,
  apiFetchMyBookings,
  apiFetchBookingById,
  setAuthToken,
  getAuthToken,
  SESSION_EXPIRED_EVENT,
} from './api';

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => 'application/json' },
  json: async () => body,
  text: async () => JSON.stringify(body),
});

beforeEach(() => {
  localStorage.clear();
  global.fetch = jest.fn();
});

afterEach(() => {
  jest.useRealTimers();
});

test('DEF-086: PayPal config has no hard-coded live fallback when the server is down', async () => {
  global.fetch.mockRejectedValue(new TypeError('Failed to fetch'));
  await expect(apiGetPayPalConfig()).rejects.toThrow();
});

test('DEF-001: create-order sends only the booking id and pay token, never an amount', async () => {
  global.fetch.mockResolvedValue(jsonResponse(200, { orderId: 'ORDER-1' }));
  await apiCreatePayPalOrder('LICHT-BK-ABC', 'tok123');
  const [url, init] = global.fetch.mock.calls[0];
  expect(url).toMatch(/\/payments\/paypal\/create-order$/);
  const body = JSON.parse(init.body);
  expect(body).toEqual({ bookingId: 'LICHT-BK-ABC', t: 'tok123' });
});

test('capture sends order id, booking id and pay token', async () => {
  global.fetch.mockResolvedValue(jsonResponse(200, { status: 'COMPLETED' }));
  await apiCapturePayPalOrder('ORDER-1', 'LICHT-BK-ABC', 'tok123');
  const body = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body).toEqual({ orderId: 'ORDER-1', bookingId: 'LICHT-BK-ABC', t: 'tok123' });
});

test('my bookings never puts the email in the URL', async () => {
  setAuthToken('abc');
  global.fetch.mockResolvedValue(jsonResponse(200, []));
  await apiFetchMyBookings('someone@example.test');
  const [url] = global.fetch.mock.calls[0];
  expect(url).toMatch(/\/bookings\/my$/);
  expect(url).not.toMatch(/email/);
});

test('booking lookup passes the pay-link token', async () => {
  global.fetch.mockResolvedValue(jsonResponse(200, { id: 'LICHT-BK-ABC' }));
  await apiFetchBookingById('LICHT-BK-ABC', 'tok 1');
  expect(global.fetch.mock.calls[0][0]).toMatch(/\/bookings\/LICHT-BK-ABC\?t=tok%201$/);
});

test('DEF-053: a 401 with a saved token clears it and announces the expired session', async () => {
  setAuthToken('expired');
  const listener = jest.fn();
  window.addEventListener(SESSION_EXPIRED_EVENT, listener);
  global.fetch.mockResolvedValue(jsonResponse(401, { message: 'Unauthorized' }));
  await expect(apiFetchBookingById('X')).resolves.toBeNull();
  expect(getAuthToken()).toBeFalsy();
  expect(listener).toHaveBeenCalledTimes(1);
  window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
});

test('DEF-038: a request that never answers is aborted with a clear timeout error', async () => {
  jest.useFakeTimers();
  global.fetch.mockImplementation((url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        reject(e);
      });
    })
  );
  const p = apiCreatePayPalOrder('LICHT-BK-ABC');
  jest.advanceTimersByTime(21000);
  await expect(p).rejects.toMatchObject({ timeout: true });
});
