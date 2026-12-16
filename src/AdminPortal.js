import React, { useState, useEffect } from 'react';
import './Admin.css';
import {
  apiAdminLogin,
  apiLogout,
  apiFetchAllBookings,
  apiCreateBooking,
  apiCancelBooking,
  apiVerifyBookingOtp,
  apiFetchQuotes,
  apiAssignCleaner,
  apiSendPaymentRequest,
  apiFetchOperatives,
  apiUpdateBookingStatus,
  apiDeleteBooking,
  apiUpdateQuoteStatus,
  apiCreateOperative,
  checkBackendHealth,
  getAuthToken,
  SESSION_EXPIRED_EVENT,
} from './services/api';
import InventoryPanel from './components/admin/InventoryPanel';

const todayIso = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const EMPTY_BOOKING_FORM = () => ({
  clientName: '',
  clientEmail: '',
  phone: '',
  serviceName: 'Corporate & Office Cleaning',
  frequency: 'One-Off Clean',
  propertySize: 'Standard Premises (1,500-3,500 sq ft)',
  date: todayIso(1),
  timeSlot: 'Morning Window (08:00 – 12:00)',
  address: '',
  totalPrice: 216,
  paymentMethod: 'Corporate Invoice Net-30',
  paymentReceived: false,
  quoteId: null,
  notes: '',
});

/** £1,234.50 */
export const gbp = (n) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(Number(n) || 0);

/** "2026-12-24" -> "Thu 24 Dec 2026" */
export const shortDate = (value) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return value || '';
  const [y, m, d] = String(value).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
};

/** Statuses an admin may pick by hand. Completion only happens through the customer's PIN. */
const MANUAL_STATUSES = [
  ['Booking Requested (Pending Assignment)', 'Booking requested'],
  ['Confirmed & Scheduled (Paid)', 'Confirmed & scheduled (paid)'],
  ['Cleaner Assigned', 'Cleaner assigned'],
  ['In Progress', 'In progress'],
];

export default function AdminPortal({ onExit, onBookingUpdate }) {
  // Restore an admin session only if a server-issued token is also present.
  // (The backend still verifies the token and admin role on every request.)
  const [adminUser, setAdminUser] = useState(() => {
    try {
      const stored = localStorage.getItem('licht_admin_auth');
      if (!stored || !getAuthToken()) return null;
      const parsed = JSON.parse(stored);
      return parsed && (parsed.role === 'ROLE_ADMIN' || parsed.role === 'ADMIN') ? parsed : null;
    } catch (e) {
      return null;
    }
  });

  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);

  const [backendStatus, setBackendStatus] = useState({ online: false });
  const [quotes, setQuotes] = useState([]);
  const [operatives, setOperatives] = useState([]);

  const [activeTab, setActiveTab] = useState('orders'); // 'orders' | 'quotes' | 'inventory'
  const [inventoryLowCount, setInventoryLowCount] = useState(null);

  // Bookings come only from the server (never from the browser's storage).
  const [bookings, setBookings] = useState([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [createBookingModalOpen, setCreateBookingModalOpen] = useState(false);
  const [newBookingForm, setNewBookingForm] = useState(EMPTY_BOOKING_FORM);
  const [isSavingBooking, setIsSavingBooking] = useState(false);
  const [bookingFormError, setBookingFormError] = useState('');

  const [addCleanerOpen, setAddCleanerOpen] = useState(false);
  const [newCleaner, setNewCleaner] = useState({ name: '', role: 'Cleaning Operative', phone: '' });

  const [adminNotice, setAdminNotice] = useState('');
  const showAdminError = (msg) => {
    setAdminNotice(`⚠ ${msg}`);
    setTimeout(() => setAdminNotice((curr) => (curr === `⚠ ${msg}` ? '' : curr)), 9000);
  };
  const showAdminSuccess = (msg) => {
    setAdminNotice(`✓ ${msg}`);
    setTimeout(() => setAdminNotice((curr) => (curr === `✓ ${msg}` ? '' : curr)), 6000);
  };

  const [otpModalBooking, setOtpModalBooking] = useState(null);
  const [enteredOtp, setEnteredOtp] = useState('');
  const [otpError, setOtpError] = useState('');
  const [auditModalBooking, setAuditModalBooking] = useState(null);

  const replaceBooking = (saved) => {
    if (!saved || !saved.id) return;
    setBookings((prev) => prev.map((b) => (b.id === saved.id ? { ...b, ...saved } : b)));
    if (onBookingUpdate) onBookingUpdate();
  };

  const loadAdminData = React.useCallback(async () => {
    const health = await checkBackendHealth();
    if (!health.online) {
      setBackendStatus({ online: false });
      showAdminError('The booking server is offline. Nothing can be loaded or saved until it is back.');
      return;
    }
    setBackendStatus({ online: true });
    try {
      const [serverBookings, serverQuotes, serverOperatives] = await Promise.all([
        apiFetchAllBookings(),
        apiFetchQuotes(),
        apiFetchOperatives().catch(() => []),
      ]);
      if (Array.isArray(serverBookings)) setBookings(serverBookings);
      if (Array.isArray(serverQuotes)) setQuotes(serverQuotes);
      if (Array.isArray(serverOperatives)) setOperatives(serverOperatives);
    } catch (err) {
      showAdminError(`Could not load data: ${err.message}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load (and reload) data whenever an admin is signed in — including straight after sign-in.
  useEffect(() => {
    try {
      localStorage.removeItem('licht_admin_operatives');
      localStorage.removeItem('licht_admin_fleet');
    } catch (e) {}
    if (adminUser) loadAdminData();
  }, [adminUser, loadAdminData]);

  // Server said the session expired: go back to the sign-in screen.
  useEffect(() => {
    const onExpired = () => {
      setAdminUser(null);
      setBookings([]);
      setQuotes([]);
      setOperatives([]);
      setAuthError('Your session has expired. Please sign in again.');
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const handleAdminLogin = async (e) => {
    e.preventDefault();
    if (isSigningIn) return;
    setAuthError('');
    setIsSigningIn(true);
    try {
      const res = await apiAdminLogin(adminEmail.trim(), adminPassword);
      if (res && res.success && res.user) {
        setAdminPassword('');
        localStorage.setItem('licht_admin_auth', JSON.stringify(res.user));
        setAdminUser(res.user);
        return;
      }
      setAuthError(res?.message || 'Sign-in failed. Check your email and password.');
    } catch (err) {
      setAuthError(err.message || 'Sign-in failed. Please try again.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleAdminLogout = () => {
    apiLogout();
    setAdminUser(null);
    setBookings([]);
    setQuotes([]);
    setOperatives([]);
    setAdminEmail('');
    setAdminPassword('');
    setOtpModalBooking(null);
    setAuditModalBooking(null);
    setCreateBookingModalOpen(false);
    try {
      ['licht_admin_auth', 'licht_user', 'licht_bookings', 'licht_cart'].forEach((k) => localStorage.removeItem(k));
    } catch (e) {}
  };

  const closeCreateBooking = () => {
    setCreateBookingModalOpen(false);
    setBookingFormError('');
    setNewBookingForm(EMPTY_BOOKING_FORM());
  };

  // Create a booking on a customer's behalf (phone / email orders, converted quotes).
  const handleCreateBookingSubmit = async (e) => {
    e.preventDefault();
    if (isSavingBooking) return;
    setBookingFormError('');
    const f = newBookingForm;
    if (!f.clientName.trim() || !f.address.trim() || !f.clientEmail.trim()) {
      setBookingFormError('Client name, email and address are required.');
      return;
    }
    if (!(Number(f.totalPrice) > 0)) {
      setBookingFormError('Enter the agreed price (more than £0).');
      return;
    }
    if (!f.date || f.date < todayIso(0)) {
      setBookingFormError('Choose a date from today onwards.');
      return;
    }

    const payload = {
      serviceName: f.serviceName,
      serviceImg: '/service_office.jpg',
      frequency: f.frequency,
      propertySize: f.propertySize,
      date: f.date,
      timeSlot: f.timeSlot,
      address: f.address.trim(),
      notes: f.notes.trim(),
      clientName: f.clientName.trim(),
      clientEmail: f.clientEmail.trim(),
      clientPhone: f.phone.trim(),
      totalPrice: Math.round(Number(f.totalPrice) * 100) / 100,
      paymentMethod: f.paymentMethod,
      paymentReceived: Boolean(f.paymentReceived),
      quoteId: f.quoteId || undefined,
    };

    setIsSavingBooking(true);
    let saved;
    try {
      saved = await apiCreateBooking(payload);
    } catch (err) {
      setBookingFormError(`The booking was NOT saved: ${err.message}`);
      setIsSavingBooking(false);
      return;
    }
    setIsSavingBooking(false);
    if (!saved || !saved.id) {
      setBookingFormError('The server did not confirm the booking. Check the bookings list before trying again.');
      return;
    }
    setBookings((prev) => [saved, ...prev.filter((b) => b.id !== saved.id)]);

    if (f.quoteId) {
      try {
        const q = await apiUpdateQuoteStatus(f.quoteId, 'Converted');
        setQuotes((prev) => prev.map((x) => (x.id === f.quoteId ? { ...x, ...(q || {}), status: 'Converted' } : x)));
      } catch (err) {
        showAdminError(`Booking saved, but the quote status was not updated: ${err.message}`);
      }
    }
    if (onBookingUpdate) onBookingUpdate();
    closeCreateBooking();
    showAdminSuccess(`Booking ${saved.id} created for ${saved.clientName}.`);
  };

  const handleCancelBooking = async (bookingId) => {
    if (!window.confirm(`Cancel booking ${bookingId}? The customer will be told and the cleaner released.`)) return;
    try {
      const res = await apiCancelBooking(bookingId);
      const saved = res && res.data;
      if (saved && saved.id) replaceBooking(saved);
      else replaceBooking({ id: bookingId, status: 'Cancelled' });
      showAdminSuccess(`Booking ${bookingId} cancelled.`);
    } catch (e) {
      showAdminError(`Could not cancel ${bookingId}: ${e.message}`);
    }
  };

  const handleDeleteBookingPermanently = async (bookingId) => {
    if (!window.confirm(`Permanently delete booking ${bookingId}? This cannot be undone.`)) return;
    try {
      await apiDeleteBooking(bookingId);
    } catch (e) {
      showAdminError(`Booking ${bookingId} was NOT deleted: ${e.message}`);
      return;
    }
    setBookings((prev) => prev.filter((b) => b.id !== bookingId));
    if (onBookingUpdate) onBookingUpdate();
    showAdminSuccess(`Booking ${bookingId} deleted.`);
  };

  const handleUpdateBookingStatus = async (bookingId, newStatus) => {
    if (newStatus === '__complete') {
      const target = bookings.find((b) => b.id === bookingId);
      if (target) {
        setOtpModalBooking(target);
        setEnteredOtp('');
        setOtpError('');
      }
      return;
    }
    if (newStatus === 'Cancelled') {
      handleCancelBooking(bookingId);
      return;
    }
    try {
      const saved = await apiUpdateBookingStatus(bookingId, newStatus);
      replaceBooking(saved && saved.id ? saved : { id: bookingId, status: newStatus });
      showAdminSuccess(`Booking ${bookingId} is now "${newStatus}".`);
    } catch (e) {
      showAdminError(`Status NOT changed for ${bookingId}: ${e.message}`);
    }
  };

  const handleAssignCleaner = async (bookingId, cleanerName) => {
    if (!cleanerName) return;
    try {
      const saved = await apiAssignCleaner(bookingId, cleanerName);
      replaceBooking(saved && saved.id ? saved : { id: bookingId, assignedCleaner: cleanerName, status: 'Cleaner Assigned' });
      showAdminSuccess(`Assigned ${cleanerName} to booking ${bookingId}. The customer has been emailed.`);
      apiFetchOperatives().then((ops) => Array.isArray(ops) && setOperatives(ops)).catch(() => {});
    } catch (e) {
      showAdminError(`Could not assign ${cleanerName} to ${bookingId}: ${e.message}`);
    }
  };

  const handleSendPaymentRequest = async (booking) => {
    try {
      await apiSendPaymentRequest(booking.id);
      showAdminSuccess(`Payment request emailed to ${booking.clientEmail} for booking ${booking.id} (${gbp(booking.totalPrice)}).`);
    } catch (e) {
      showAdminError(`Payment request NOT sent for ${booking.id}: ${e.message}`);
    }
  };

  // The customer gives the cleaner their PIN; only the server can confirm it.
  const handleVerifyOtpSubmit = async (e) => {
    e.preventDefault();
    if (!otpModalBooking) return;
    setOtpError('');
    if (!/^\d{4}$/.test(enteredOtp.trim())) {
      setOtpError("Enter the customer's 4-digit completion PIN.");
      return;
    }
    let res;
    try {
      res = await apiVerifyBookingOtp(otpModalBooking.id, enteredOtp.trim());
    } catch (err) {
      setOtpError(err.message);
      return;
    }
    if (!res || !res.success) {
      setOtpError(res?.message || 'That PIN is not right. Check it with the customer.');
      return;
    }
    replaceBooking(res.data && res.data.id ? res.data : { id: otpModalBooking.id, status: 'Completed & Verified', otpVerified: true });
    showAdminSuccess(`Booking ${otpModalBooking.id} completed. The payment request has been emailed to the customer.`);
    setOtpModalBooking(null);
    setEnteredOtp('');
  };

  const handleAddCleaner = async (e) => {
    e.preventDefault();
    if (!newCleaner.name.trim()) {
      showAdminError('Enter the cleaner’s name.');
      return;
    }
    try {
      const op = await apiCreateOperative({ name: newCleaner.name.trim(), role: newCleaner.role.trim(), phone: newCleaner.phone.trim() });
      if (op && op.id) setOperatives((prev) => [...prev, op]);
      setNewCleaner({ name: '', role: 'Cleaning Operative', phone: '' });
      setAddCleanerOpen(false);
      showAdminSuccess(`${op?.name || 'Cleaner'} added.`);
    } catch (err) {
      showAdminError(`Cleaner NOT added: ${err.message}`);
    }
  };

  const setQuoteStatus = async (quoteId, status) => {
    try {
      const saved = await apiUpdateQuoteStatus(quoteId, status);
      setQuotes((prev) => prev.map((q) => (q.id === quoteId ? { ...q, ...(saved || {}), status } : q)));
      return true;
    } catch (err) {
      showAdminError(`Quote status NOT changed: ${err.message}`);
      return false;
    }
  };

  // Opens the booking form pre-filled from the quote; the quote is marked Converted only once the booking is saved.
  const handleConvertQuoteToBooking = (quote) => {
    setNewBookingForm({
      ...EMPTY_BOOKING_FORM(),
      clientName: quote.name || '',
      clientEmail: quote.email || '',
      phone: quote.phone || '',
      serviceName: quote.serviceType || 'Corporate & Office Cleaning',
      address: quote.postcode ? `, ${quote.postcode}` : '',
      totalPrice: '',
      quoteId: quote.id,
      notes: `From quote #${quote.id}.${quote.message ? ` Customer message: ${quote.message}` : ''}`.slice(0, 2000),
    });
    setBookingFormError('');
    setCreateBookingModalOpen(true);
  };

  const handleMarkQuoteContacted = (quoteId) => setQuoteStatus(quoteId, 'Contacted');

  const handleDeleteQuote = (quoteId) => {
    if (!window.confirm('Close this enquiry? It will stay on record as Closed.')) return;
    setQuoteStatus(quoteId, 'Closed');
  };

  // Filtered Bookings
  const filteredBookings = bookings.filter(b => {
    const matchesSearch =
      (b.id || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (b.clientName || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (b.serviceName || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (b.address || '').toLowerCase().includes(searchQuery.toLowerCase());

    const isComp = (b.status || '').toLowerCase().includes('completed') || Boolean(b.otpVerified);
    const isCanc = (b.status || '').toLowerCase().includes('cancel');

    const matchesStatus =
      statusFilter === 'all'
        ? true
        : statusFilter === 'active'
        ? !isComp && !isCanc
        : statusFilter === 'completed'
        ? isComp
        : statusFilter === 'cancelled'
        ? isCanc
        : (b.status || '').toLowerCase().includes(statusFilter);

    return matchesSearch && matchesStatus;
  });

  /* ── ADMIN LOGIN SCREEN ── */
  if (!adminUser) {
    return (
      <div className="admin-login-wrapper">
        <div className="admin-login-card">
          <div className="admin-login-header">
            <div className="admin-brand-icon">
              <span>✦</span>
            </div>
            <span className="admin-login-badge"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '6px' }}><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>Staff only</span>
            <h1 className="admin-login-title">Admin sign-in</h1>
            <p className="admin-login-sub">
              Sign in to manage bookings, quotes, cleaners and stock.
            </p>
          </div>

          {authError && (
            <div role="alert" style={{ color: '#b91c1c', fontSize: '0.82rem', marginBottom: '14px', fontWeight: 600 }}>
              ⚠️ {authError}
            </div>
          )}

          <form onSubmit={handleAdminLogin}>
            <div className="admin-form-group">
              <label className="admin-form-label" htmlFor="admin-login-email">Admin Email</label>
              <input
                id="admin-login-email"
                type="email"
                required
                autoComplete="username"
                className="admin-form-input"
                placeholder="name@company.co.uk"
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
              />
            </div>

            <div className="admin-form-group">
              <label className="admin-form-label" htmlFor="admin-login-password">Password</label>
              <input
                id="admin-login-password"
                type="password"
                required
                autoComplete="current-password"
                className="admin-form-input"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
              />
            </div>

            <button type="submit" className="admin-submit-btn" disabled={isSigningIn} aria-busy={isSigningIn}>
              {isSigningIn ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          <button
            type="button"
            onClick={onExit}
            className="admin-back-link"
            style={{ background: 'none', border: 'none', width: '100%' }}
          >
            Return to Main Website
          </button>
        </div>
      </div>
    );
  }

  /* ── MAIN ADMIN PORTAL ── */
  return (
    <div className="admin-portal-app">
      {/* Top Header */}
      <header className="admin-header admin-header-clean">
        <div className="admin-header-left">
          <button type="button" className="admin-nav-logo-box" onClick={onExit} title="Back to Licht Home">
            <img src="/licht-logo.png" alt="LICHT MARKETING" className="admin-header-logo" />
          </button>
          <h1 className="admin-header-title" style={{ margin: 0 }}>Admin</h1>
        </div>

        <div className="admin-header-actions">
          <span
            className={`admin-status ${backendStatus.online ? 'online' : 'offline'}`}
            title={backendStatus.online ? 'Connected to the booking server' : 'Booking server offline: changes cannot be saved'}
          >
            <span className="admin-status-dot" />
            {backendStatus.online ? 'Online' : 'Offline'}
          </span>
          <button type="button" onClick={onExit} className="admin-header-link">
            View site
          </button>
          <span className="admin-header-user" title={adminUser?.email || ''}>
            <span className="admin-user-avatar">
              {adminUser?.name ? adminUser.name[0].toUpperCase() : 'A'}
            </span>
            <span className="admin-header-user-name">{adminUser?.name || 'Administrator'}</span>
          </span>
          <button type="button" onClick={handleAdminLogout} className="admin-header-link admin-header-signout">
            Sign out
          </button>
        </div>
      </header>

      {/* Section tabs */}
      <nav className="admin-tabs-nav">
        <button
          type="button"
          className={`admin-tab-btn ${activeTab === 'orders' ? 'active' : ''}`}
          onClick={() => setActiveTab('orders')}
        >
          <span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '6px', verticalAlign: '-2px' }}><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg> Bookings</span>
          <span className="admin-tab-count">{bookings.length}</span>
        </button>

        <button
          type="button"
          className={`admin-tab-btn ${activeTab === 'quotes' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('quotes');
            apiFetchQuotes()
              .then((q) => setQuotes(Array.isArray(q) ? q : []))
              .catch((e) => showAdminError(`Could not load quotes: ${e.message}`));
          }}
        >
          <span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '6px', verticalAlign: '-2px' }}><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg> Quotes</span>
          <span className="admin-tab-count">{quotes.length}</span>
        </button>


        <button
          type="button"
          className={`admin-tab-btn ${activeTab === 'inventory' ? 'active' : ''}`}
          onClick={() => setActiveTab('inventory')}
        >
          <span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '6px', verticalAlign: '-2px' }}><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg> Inventory</span>
          {inventoryLowCount > 0 && (
            <span className="admin-tab-count inv-tab-alert" title="Items at or below reorder level">{inventoryLowCount} low</span>
          )}
        </button>
      </nav>

      {/* Main Container */}
      <main className="admin-container">
        {adminNotice && (
          <div className={`admin-notice ${adminNotice.startsWith('⚠') ? 'warn' : 'ok'}`} role="status">
            <span>{adminNotice}</span>
            <button type="button" onClick={() => setAdminNotice('')} aria-label="Dismiss">✕</button>
          </div>
        )}

        {/* KPI Strip */}
        {activeTab !== 'inventory' && (
        <section className="admin-kpi-grid admin-kpi-clean">
          <div className="admin-kpi-card">
            <div className="admin-kpi-title">Total Orders</div>
            <div className="admin-kpi-val">{bookings.length}</div>
          </div>
          <div className="admin-kpi-card">
            <div className="admin-kpi-title">Completed</div>
            <div className="admin-kpi-val">
              {bookings.filter(b => (b.status || '').toLowerCase().includes('completed') || b.otpVerified).length}
            </div>
          </div>
          <div className="admin-kpi-card">
            <div className="admin-kpi-title">Quotes</div>
            <div className="admin-kpi-val">{quotes.length}</div>
          </div>
        </section>
        )}

        {/* ── TAB 4: INVENTORY ── */}
        {activeTab === 'inventory' && (
          <InventoryPanel
            onItemsChange={(list) => setInventoryLowCount(list.filter((i) => i.quantity <= i.reorderLevel).length)}
          />
        )}

        {/* ── TAB 1: BOOKINGS & ORDERS ── */}
        {activeTab === 'orders' && (
          <section>
            <div className="admin-section-header">
              <div>
                <h2 className="admin-section-title">Bookings</h2>
              </div>

              {addCleanerOpen && (
                <form id="admin-add-cleaner" onSubmit={handleAddCleaner} className="admin-add-cleaner" aria-label="Add a cleaner">
                  <div className="admin-form-group">
                    <label className="admin-form-label" htmlFor="new-cleaner-name">Name *</label>
                    <input id="new-cleaner-name" className="admin-form-input" required maxLength={120} value={newCleaner.name} onChange={(e) => setNewCleaner({ ...newCleaner, name: e.target.value })} />
                  </div>
                  <div className="admin-form-group">
                    <label className="admin-form-label" htmlFor="new-cleaner-role">Role</label>
                    <input id="new-cleaner-role" className="admin-form-input" maxLength={80} value={newCleaner.role} onChange={(e) => setNewCleaner({ ...newCleaner, role: e.target.value })} />
                  </div>
                  <div className="admin-form-group">
                    <label className="admin-form-label" htmlFor="new-cleaner-phone">Phone</label>
                    <input id="new-cleaner-phone" type="tel" className="admin-form-input" maxLength={30} value={newCleaner.phone} onChange={(e) => setNewCleaner({ ...newCleaner, phone: e.target.value })} />
                  </div>
                  <button type="submit" className="admin-submit-btn" style={{ margin: 0 }}>Save cleaner</button>
                </form>
              )}

              <div className="admin-controls-row">
                <button
                  type="button"
                  onClick={() => { setNewBookingForm(EMPTY_BOOKING_FORM()); setBookingFormError(''); setCreateBookingModalOpen(true); }}
                  className="admin-submit-btn admin-primary-btn"
                >
                  + New booking
                </button>
                <button
                  type="button"
                  onClick={() => setAddCleanerOpen((v) => !v)}
                  aria-expanded={addCleanerOpen}
                  aria-controls="admin-add-cleaner"
                  className="admin-nav-btn"
                >
                  + Add cleaner
                </button>

                <input
                  type="text"
                  aria-label="Search bookings"
                  placeholder="Search bookings..."
                  className="admin-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />

              </div>
            </div>

            {/* Status filter */}
            <div className="admin-filter-pills">
              {[
                ['all', 'All', bookings.length],
                ['active', 'Active', bookings.filter(b => !(b.status || '').toLowerCase().includes('completed') && !(b.status || '').toLowerCase().includes('cancel')).length],
                ['completed', 'Completed', bookings.filter(b => (b.status || '').toLowerCase().includes('completed') || b.otpVerified).length],
                ['cancelled', 'Cancelled', bookings.filter(b => (b.status || '').toLowerCase().includes('cancel')).length],
              ].map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`admin-filter-pill ${statusFilter === key ? 'active' : ''}`}
                >
                  {label} <span>{count}</span>
                </button>
              ))}
            </div>

            <div className="admin-table-card">
              {filteredBookings.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '56px 20px', color: 'var(--slate-mid)' }}>
                  <h3 style={{ color: 'var(--navy)', marginBottom: '6px' }}>No bookings yet</h3>
                  <p style={{ fontSize: '0.88rem', margin: 0 }}>New bookings will appear here.</p>
                </div>
              ) : (
                <div className="table-responsive">
                  <table className="admin-orders-table">
                    <thead>
                      <tr>
                        <th>Booking Ref</th>
                        <th>Client &amp; Contact</th>
                        <th>Service Details</th>
                        <th>Date &amp; Window</th>
                        <th>Assigned Cleaner</th>
                        <th>Payment Status</th>
                        <th>Job Status</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredBookings.map((b) => {
                        const isCompleted = (b.status || '').toLowerCase().includes('completed');
                        const isCancelled = (b.status || '').toLowerCase().includes('cancel');
                        const isInProgress = (b.status || '').toLowerCase().includes('progress');
                        const payState = String(b.paymentStatus || '').toUpperCase();
                        const isPaid = payState === 'PAID';

                        return (
                          <tr key={b.id} style={{ opacity: isCancelled ? 0.6 : 1 }}>
                            <td>
                              <div className="booking-ref-cell">{b.id}</div>
                              {b.paymentMethod?.includes('PayPal') ? (
                                <div style={{ marginTop: '3px' }}>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#003087', fontWeight: 800, background: '#dbeafe', padding: '2px 6px', borderRadius: '4px', fontSize: '0.7rem' }}>
                                    ● PayPal (GBP)
                                  </span>
                                </div>
                              ) : b.paymentMethod?.includes('Pay After Service') ? (
                                <div style={{ marginTop: '3px' }}>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#b45309', fontWeight: 800, background: '#fef3c7', padding: '2px 6px', borderRadius: '4px', fontSize: '0.7rem' }}>
                                    ⏳ Pay After Service
                                  </span>
                                </div>
                              ) : (
                                <div style={{ fontSize: '0.72rem', color: 'var(--slate-mid)' }}>
                                  {b.paymentMethod || 'Card'}
                                </div>
                              )}
                              {b.transactionId && (
                                <div style={{ fontSize: '0.66rem', fontFamily: 'monospace', color: 'var(--slate-mid)', marginTop: '2px' }}>
                                  Txn: {b.transactionId}
                                </div>
                              )}
                            </td>
                            <td>
                              <div className="booking-client-name">{b.clientName || 'Client'}</div>
                              <div className="booking-client-contact">
                                <a href={`mailto:${b.clientEmail}`} style={{ color: 'var(--teal)', textDecoration: 'none' }}>{b.clientEmail}</a>
                              </div>
                              {b.clientPhone && (
                                <div className="booking-client-contact" style={{ fontWeight: 600, color: '#0f172a' }}>
                                  📞 {b.clientPhone}
                                </div>
                              )}
                              <div className="booking-client-contact" style={{ color: 'var(--slate-mid)', fontSize: '0.75rem' }}>{b.address}</div>
                            </td>
                            <td>
                              <strong style={{ color: 'var(--navy)' }}>{b.serviceName}</strong>
                              <div style={{ fontSize: '0.74rem', color: 'var(--slate-mid)' }}>
                                {b.frequency} {b.propertySize ? `· ${b.propertySize}` : ''}
                              </div>
                              {b.notes && (
                                <div style={{ fontSize: '0.72rem', color: '#334155', fontStyle: 'italic', marginTop: '4px', maxWidth: '220px' }}>
                                  "{b.notes}"
                                </div>
                              )}
                            </td>
                            <td>
                              <div style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{shortDate(b.date)}</div>
                              <div style={{ fontSize: '0.75rem', color: 'var(--slate-mid)' }}>{b.timeSlot}</div>
                            </td>
                            <td>
                              {b.assignedCleaner ? (
                                <div>
                                  <div style={{ fontWeight: 700, color: '#0f766e', fontSize: '0.8rem' }}>
                                    👤 {b.assignedCleaner}
                                  </div>
                                  {b.assignedCleanerPhone && (
                                    <div style={{ fontSize: '0.7rem', color: 'var(--slate-mid)' }}>
                                      {b.assignedCleanerPhone}
                                    </div>
                                  )}
                                  <select
                                    aria-label={`Change assigned cleaner for ${b.id}`}
                                    value={b.assignedCleaner}
                                    onChange={(e) => handleAssignCleaner(b.id, e.target.value)}
                                    style={{
                                      fontSize: '0.68rem',
                                      marginTop: '4px',
                                      padding: '2px 6px',
                                      borderRadius: '6px',
                                      border: '1px solid #cbd5e1',
                                      background: '#f8fafc',
                                      cursor: 'pointer'
                                    }}
                                  >
                                    <option value={b.assignedCleaner}>Change Cleaner...</option>
                                    {operatives.map((op) => (
                                      <option key={op.id} value={op.name}>
                                        {op.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              ) : (
                                <select
                                  aria-label={`Assign cleaner for ${b.id}`}
                                  value=""
                                  onChange={(e) => handleAssignCleaner(b.id, e.target.value)}
                                  style={{
                                    fontSize: '0.74rem',
                                    fontWeight: 700,
                                    padding: '6px 8px',
                                    borderRadius: '8px',
                                    border: '1.5px solid #0f766e',
                                    background: '#f0fdfa',
                                    color: '#0f766e',
                                    cursor: 'pointer',
                                  }}
                                >
                                  <option value="">+ Assign Cleaner</option>
                                  {operatives.map((op) => (
                                    <option key={op.id} value={op.name}>
                                      {op.name} ({op.role.split(' ')[0]})
                                    </option>
                                  ))}
                                </select>
                              )}
                            </td>
                            <td>
                              {isCancelled ? (
                                <span style={{ fontSize: '0.74rem', color: '#475569' }}>—</span>
                              ) : payState.includes('REFUNDED') ? (
                                <span style={{ display: 'inline-block', background: '#f1f5f9', color: '#334155', fontWeight: 800, padding: '3px 8px', borderRadius: '6px', fontSize: '0.74rem' }}>
                                  {payState === 'PARTIALLY_REFUNDED' ? `Partly refunded (${gbp(b.refundedAmount)})` : 'Refunded'}
                                </span>
                              ) : isPaid ? (
                                <span style={{ display: 'inline-block', background: '#dcfce7', color: '#15803d', fontWeight: 800, padding: '3px 8px', borderRadius: '6px', fontSize: '0.74rem' }}>
                                  ✓ Paid ({gbp(b.paidAmount || b.totalPrice)})
                                </span>
                              ) : (
                                <div>
                                  <span style={{ display: 'inline-block', background: '#fef3c7', color: '#92400e', fontWeight: 800, padding: '3px 8px', borderRadius: '6px', fontSize: '0.74rem' }}>
                                    {payState === 'INVOICED' ? 'Invoiced' : 'Due'}: {gbp(b.totalPrice)}
                                  </span>
                                  {isCompleted && (
                                  <button
                                    type="button"
                                    onClick={() => handleSendPaymentRequest(b)}
                                    style={{
                                      display: 'block',
                                      marginTop: '5px',
                                      background: '#0070ba',
                                      color: '#ffffff',
                                      border: 'none',
                                      borderRadius: '6px',
                                      padding: '4px 8px',
                                      fontSize: '0.68rem',
                                      fontWeight: 700,
                                      cursor: 'pointer'
                                    }}
                                    title="Email secure payment link to customer"
                                  >
                                    ✉ Send payment link
                                  </button>
                                  )}
                                </div>
                              )}
                            </td>
                            <td>
                              <select
                                aria-label={`Update status for ${b.id}`}
                                value={b.status}
                                disabled={isCompleted || isCancelled}
                                onChange={(e) => handleUpdateBookingStatus(b.id, e.target.value)}
                                style={{
                                  fontSize: '0.74rem',
                                  fontWeight: 700,
                                  padding: '5px 8px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  background: isCompleted ? '#f0fdf4' : isInProgress ? '#eff6ff' : isCancelled ? '#fef2f2' : '#f8fafc',
                                  color: isCompleted ? '#166534' : isInProgress ? '#1e40af' : isCancelled ? '#991b1b' : '#1e293b',
                                  cursor: 'pointer',
                                }}
                              >
                                {isCompleted || isCancelled ? (
                                  <option value={b.status}>{b.status}</option>
                                ) : (
                                  <>
                                    {MANUAL_STATUSES.map(([value, label]) => (
                                      <option key={value} value={value}>{label}</option>
                                    ))}
                                    {!MANUAL_STATUSES.some(([v]) => v === b.status) && <option value={b.status}>{b.status}</option>}
                                    <option value="__complete">Complete with customer PIN…</option>
                                    <option value="Cancelled">Cancel booking…</option>
                                  </>
                                )}
                              </select>
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                                {!isCompleted && !isCancelled && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOtpModalBooking(b);
                                      setEnteredOtp('');
                                      setOtpError('');
                                    }}
                                    className="booking-action-btn"
                                    style={{
                                      background: '#0f766e',
                                      padding: '6px 12px',
                                      fontSize: '0.74rem',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                    }}
                                    title="Authenticate client OTP to confirm completion of service"
                                  >
                                    <span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '5px', verticalAlign: '-1px' }}><path d="M21 2l-2 2m-1.5 1.5L14 9l-1.5-1.5M10 13l-4 4-2-2-4 4 4 4 2-2 4-4"/></svg></span> Verify OTP
                                  </button>
                                )}
                                {isCompleted && (
                                  <span style={{ fontSize: '0.74rem', color: '#166534', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    <span>✓</span> Done
                                  </span>
                                )}
                                {!isCancelled && !isCompleted && (
                                  <button
                                    type="button"
                                    onClick={() => handleCancelBooking(b.id)}
                                    style={{
                                      background: '#fef2f2',
                                      color: '#ef4444',
                                      border: '1px solid #fecaca',
                                      borderRadius: '6px',
                                      padding: '6px 8px',
                                      fontSize: '0.72rem',
                                      cursor: 'pointer',
                                    }}
                                    title="Cancel booking"
                                  >
                                    Cancel
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDeleteBookingPermanently(b.id)}
                                  style={{
                                    background: '#f1f5f9',
                                    color: '#64748b',
                                    border: '1px solid #e2e8f0',
                                    borderRadius: '6px',
                                    padding: '6px 8px',
                                    fontSize: '0.72rem',
                                    cursor: 'pointer',
                                  }}
                                  title="Delete record"
                                >
                                  ✕
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}

        {/* ── TAB 2: INBOUND QUOTES ── */}
        {activeTab === 'quotes' && (
          <section>
            <div className="admin-section-header">
              <div>
                <h2 className="admin-section-title">Quotes</h2>

              </div>
            </div>

            <div className="admin-table-card">
              {quotes.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '56px 20px', color: 'var(--slate-mid)' }}>
                  <span style={{ fontSize: '2.8rem' }}>📫</span>
                  <h3 style={{ color: 'var(--navy)', marginTop: '14px', marginBottom: '6px' }}>No Inbound Quotes Yet</h3>
                  <p style={{ fontSize: '0.88rem', margin: 0 }}>
                    Inquiries submitted through the website Contact form will appear here in real time.
                  </p>
                </div>
              ) : (
                <div className="table-responsive">
                  <table className="admin-data-table">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Client / Company</th>
                        <th>Service Requested</th>
                        <th>Frequency &amp; Scale</th>
                        <th>Contact Info</th>
                        <th>Message</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {quotes.map((q) => (
                        <tr key={q.id}>
                          <td style={{ fontWeight: 700, color: 'var(--navy)' }}>#{q.id}</td>
                          <td>
                            <strong>{q.name}</strong>
                            {q.company && <div style={{ fontSize: '0.78rem', color: 'var(--slate-mid)' }}>{q.company}</div>}
                          </td>
                          <td>{q.serviceType || 'General Cleaning'}</td>
                          <td>
                            <div>{q.frequency || 'One-Off'}</div>
                            {q.propertySize && <div style={{ fontSize: '0.78rem', color: 'var(--slate-mid)' }}>{q.propertySize}</div>}
                          </td>
                          <td>
                            <div style={{ fontSize: '0.82rem' }}>✉ {q.email}</div>
                            {q.phone && <div style={{ fontSize: '0.78rem', color: 'var(--slate-mid)' }}>☎ {q.phone}</div>}
                            {q.postcode && <div style={{ fontSize: '0.78rem', color: 'var(--slate-mid)' }}>📍 {q.postcode}</div>}
                          </td>
                          <td style={{ maxWidth: '240px', fontSize: '0.8rem', color: '#475569' }}>
                            {q.message || 'No additional specifications.'}
                          </td>
                          <td>
                            <span className="order-status-badge badge-blue">
                              {q.status || 'New'}
                            </span>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                              {!['Converted', 'Closed'].includes(q.status) && (
                              <button
                                type="button"
                                onClick={() => handleConvertQuoteToBooking(q)}
                                style={{
                                  background: '#0f766e',
                                  color: '#ffffff',
                                  border: 'none',
                                  borderRadius: '6px',
                                  padding: '5px 9px',
                                  fontSize: '0.72rem',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  whiteSpace: 'nowrap',
                                }}
                                title="Convert this quote to a booked job"
                              >
                                Convert to booking
                              </button>
                              )}
                              {(!q.status || q.status === 'New') && (
                              <button
                                type="button"
                                onClick={() => handleMarkQuoteContacted(q.id)}
                                style={{
                                  background: '#f1f5f9',
                                  color: '#334155',
                                  border: '1px solid #cbd5e1',
                                  borderRadius: '6px',
                                  padding: '5px 8px',
                                  fontSize: '0.72rem',
                                  cursor: 'pointer',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                Mark contacted
                              </button>
                              )}
                              {!['Converted', 'Closed'].includes(q.status) && (
                              <button
                                type="button"
                                onClick={() => handleDeleteQuote(q.id)}
                                aria-label={`Close enquiry from ${q.name || 'customer'}`}
                                style={{
                                  background: '#fef2f2',
                                  color: '#ef4444',
                                  border: '1px solid #fecaca',
                                  borderRadius: '6px',
                                  padding: '5px 7px',
                                  fontSize: '0.72rem',
                                  cursor: 'pointer',
                                }}
                                title="Close enquiry"
                              >
                                Close
                              </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}

      </main>

      {/* ── MODAL: CREATE MANUAL BOOKING ── */}
      {createBookingModalOpen && (
        <div className="admin-modal-overlay" onClick={closeCreateBooking}>
          <div role="dialog" aria-modal="true" aria-labelledby="admin-create-booking-title" className="admin-modal-box large-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '640px' }}>
            <div className="admin-modal-header">
              <h3 id="admin-create-booking-title" className="admin-modal-title"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '6px', verticalAlign: '-2px' }}><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg> {newBookingForm.quoteId ? `Book from quote #${newBookingForm.quoteId}` : 'New booking for a customer'}</h3>
              <button
                type="button"
                className="admin-modal-close"
                aria-label="Close"
                onClick={closeCreateBooking}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateBookingSubmit} noValidate>
              {bookingFormError && (
                <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '10px 14px', borderRadius: '8px', fontSize: '0.84rem', fontWeight: 600, marginBottom: '14px' }}>
                  {bookingFormError}
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="admin-bk-client-name">Client Name *</label>
                  <input
                    id="admin-bk-client-name"
                    type="text"
                    required
                    className="admin-form-input"
                    placeholder="e.g. Jane Smith"
                    value={newBookingForm.clientName}
                    onChange={(e) => setNewBookingForm({ ...newBookingForm, clientName: e.target.value })}
                  />
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="admin-bk-client-email">Client Email *</label>
                  <input
                    id="admin-bk-client-email"
                    type="email"
                    required
                    className="admin-form-input"
                    placeholder="name@company.co.uk"
                    value={newBookingForm.clientEmail}
                    onChange={(e) => setNewBookingForm({ ...newBookingForm, clientEmail: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="admin-bk-service">Service Type</label>
                  <select
                    id="admin-bk-service"
                    className="admin-form-input"
                    value={newBookingForm.serviceName}
                    onChange={(e) => {
                      const svc = e.target.value;
                      const prices = {
                        'Corporate & Office Cleaning': 180,
                        'Home & Residential Cleaning': 95,
                        'Commercial & Retail Cleaning': 150,
                        'Care & Supported Living': 220,
                        'Deep & Specialist Cleaning': 240,
                        'Ongoing Contract Cleaning': 360,
                        'End-of-Tenancy Cleaning': 195,
                        'Post-Construction & Sparkle Clean': 280,
                      };
                      setNewBookingForm({
                        ...newBookingForm,
                        serviceName: svc,
                        totalPrice: prices[svc] ? Math.round(prices[svc] * 1.2 * 100) / 100 : newBookingForm.totalPrice
                      });
                    }}
                  >
                    <option value="Corporate & Office Cleaning">Corporate &amp; Office Cleaning (From £180)</option>
                    <option value="Home & Residential Cleaning">Home &amp; Residential Cleaning (From £95)</option>
                    <option value="Commercial & Retail Cleaning">Commercial &amp; Retail Cleaning (From £150)</option>
                    <option value="Care & Supported Living">Care &amp; Supported Living (From £220)</option>
                    <option value="Deep & Specialist Cleaning">Deep &amp; Specialist Cleaning (From £240)</option>
                    <option value="Ongoing Contract Cleaning">Ongoing Contract Cleaning (From £360)</option>
                    <option value="End-of-Tenancy Cleaning">End-of-Tenancy Cleaning (From £195)</option>
                    <option value="Post-Construction & Sparkle Clean">Post-Construction &amp; Sparkle Clean (From £280)</option>
                  </select>
                </div>

                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="admin-bk-frequency">Frequency</label>
                  <select
                    id="admin-bk-frequency"
                    className="admin-form-input"
                    value={newBookingForm.frequency}
                    onChange={(e) => setNewBookingForm({ ...newBookingForm, frequency: e.target.value })}
                  >
                    <option value="One-Off Clean">One-off</option>
                    <option value="Weekly Contract">Weekly</option>
                    <option value="Fortnightly Service">Fortnightly</option>
                    <option value="Monthly Service">Monthly</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="admin-bk-date">Scheduled Date</label>
                  <input
                    id="admin-bk-date"
                    type="date"
                    required
                    min={todayIso(0)}
                    className="admin-form-input"
                    value={newBookingForm.date}
                    onChange={(e) => setNewBookingForm({ ...newBookingForm, date: e.target.value })}
                  />
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="admin-bk-timeslot">Time Slot</label>
                  <select
                    id="admin-bk-timeslot"
                    className="admin-form-input"
                    value={newBookingForm.timeSlot}
                    onChange={(e) => setNewBookingForm({ ...newBookingForm, timeSlot: e.target.value })}
                  >
                    <option value="Morning Window (08:00 – 12:00)">Morning Window (08:00 – 12:00)</option>
                    <option value="Afternoon Window (12:00 – 16:00)">Afternoon Window (12:00 – 16:00)</option>
                    <option value="Evening Shift (18:00 – 22:00)">Evening Shift (18:00 – 22:00)</option>
                  </select>
                </div>
              </div>

              <div className="admin-form-group">
                <label className="admin-form-label" htmlFor="admin-bk-address">Service Address *</label>
                <input
                  id="admin-bk-address"
                  type="text"
                  required
                  className="admin-form-input"
                  placeholder="e.g. 100 Bishopsgate, London, EC2N 4AG"
                  value={newBookingForm.address}
                  onChange={(e) => setNewBookingForm({ ...newBookingForm, address: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="admin-bk-price">Price (£ inc. VAT)</label>
                  <input
                    id="admin-bk-price"
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    required
                    className="admin-form-input"
                    value={newBookingForm.totalPrice}
                    onChange={(e) => setNewBookingForm({ ...newBookingForm, totalPrice: e.target.value })}
                  />
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="admin-bk-payment">Payment Method</label>
                  <select
                    id="admin-bk-payment"
                    className="admin-form-input"
                    value={newBookingForm.paymentMethod}
                    onChange={(e) => setNewBookingForm({ ...newBookingForm, paymentMethod: e.target.value })}
                  >
                    <option value="Corporate Invoice Net-30">Corporate Invoice Net-30</option>
                    <option value="Credit / Debit Card">Credit / Debit Card</option>
                    <option value="Bank Transfer (BACS)">Bank Transfer (BACS)</option>
                    <option value="PayPal (after service)">PayPal link after the clean</option>
                  </select>
                </div>
              </div>

              <label htmlFor="admin-bk-paid" style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem', color: 'var(--navy)', margin: '4px 0 8px', cursor: 'pointer' }}>
                <input
                  id="admin-bk-paid"
                  type="checkbox"
                  checked={Boolean(newBookingForm.paymentReceived)}
                  onChange={(e) => setNewBookingForm({ ...newBookingForm, paymentReceived: e.target.checked })}
                  style={{ width: '18px', height: '18px' }}
                />
                Payment already received in full
              </label>

              <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
                <button
                  type="button"
                  onClick={closeCreateBooking}
                  className="admin-nav-btn"
                  style={{ background: '#f1f5f9', color: 'var(--navy)', flex: 1, justifyContent: 'center' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="admin-submit-btn"
                  style={{ flex: 2, margin: 0, background: '#0f766e' }}
                  disabled={isSavingBooking}
                  aria-busy={isSavingBooking}
                >
                  {isSavingBooking ? "Saving…" : "Create booking"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── 3. JOB COMPLETION OTP VERIFICATION MODAL ── */}
      {otpModalBooking && (
        <div className="admin-modal-overlay" onClick={() => setOtpModalBooking(null)}>
          <div className="admin-modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
            <div className="admin-modal-header">
              <h3 className="admin-modal-title"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '5px', verticalAlign: '-1px' }}><path d="M21 2l-2 2m-1.5 1.5L14 9l-1.5-1.5M10 13l-4 4-2-2-4 4 4 4 2-2 4-4"/></svg>Verify Customer Job OTP</h3>
              <button
                type="button"
                onClick={() => setOtpModalBooking(null)}
                className="admin-modal-close"
              >
                ✕
              </button>
            </div>

            <div style={{ background: '#f8fafc', borderRadius: '12px', padding: '16px', marginBottom: '20px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Booking Reference:</div>
              <div style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--navy)', fontFamily: 'monospace' }}>
                {otpModalBooking.id}
              </div>
              <div style={{ fontSize: '0.84rem', marginTop: '6px' }}>
                <strong>Client:</strong> {otpModalBooking.clientName} ({otpModalBooking.clientEmail})
              </div>
              <div style={{ fontSize: '0.82rem', color: '#475569', marginTop: '2px' }}>
                📍 {otpModalBooking.address}
              </div>
            </div>

            <p style={{ fontSize: '0.86rem', color: 'var(--slate-mid)', lineHeight: 1.5, marginBottom: '20px' }}>
              To verify that the operative arrived on-site and the cleaning service was delivered, enter the <strong>4-digit verification code</strong> provided by the customer at the property.
            </p>

            {otpError && (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '10px 14px', borderRadius: '8px', fontSize: '0.82rem', fontWeight: 600, marginBottom: '16px' }}>
                ⚠️ {otpError}
              </div>
            )}

            <form onSubmit={handleVerifyOtpSubmit}>
              <div className="admin-form-group">
                <label className="admin-form-label" htmlFor="admin-otp-input">Customer's 4-digit completion PIN *</label>
                <input
                  id="admin-otp-input"
                  inputMode="numeric"
                  autoComplete="off"
                  type="text"
                  maxLength={10}
                  required
                  autoFocus
                  placeholder="4 digits"
                  value={enteredOtp}
                  onChange={(e) => setEnteredOtp(e.target.value)}
                  className="admin-form-input"
                  style={{
                    fontFamily: 'monospace',
                    fontSize: '1.8rem',
                    textAlign: 'center',
                    letterSpacing: '8px',
                    fontWeight: 900,
                    color: '#0f766e',
                    padding: '14px',
                  }}
                />
                <div style={{ fontSize: '0.72rem', color: 'var(--slate-mid)', marginTop: '6px', textAlign: 'center' }}>
                  Please enter the 4-digit verification code provided by the client upon on-site inspection.
                </div>
              </div>

              <div style={{ display: 'flex', gap: '12px', marginTop: '24px' }}>
                <button
                  type="button"
                  onClick={() => setOtpModalBooking(null)}
                  className="admin-nav-btn"
                  style={{ background: '#f1f5f9', color: 'var(--navy)', flex: 1, justifyContent: 'center' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="admin-submit-btn"
                  style={{ flex: 2, margin: 0, background: '#0f766e' }}
                >
                  Verify OTP &amp; Mark Completed
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    
      {/* ── MODAL: VERIFIED COMPLETED ORDER AUDIT & VAT RECEIPT ── */}
      {auditModalBooking && (
        <div
          className="admin-modal-overlay"
          onClick={() => setAuditModalBooking(null)}
          style={{ zIndex: 2500 }}
        >
          <div
            className="admin-modal-box"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '600px', background: '#ffffff', borderRadius: '16px', overflow: 'hidden', padding: 0 }}
          >
            <div style={{ background: '#10264A', padding: '24px', color: '#ffffff', borderBottom: '3px solid #0e7c8c' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div style={{ fontSize: '0.72rem', color: '#38bdf8', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                    Operations &amp; Dispatch Audit
                  </div>
                  <h3 style={{ margin: '4px 0 0', fontSize: '1.25rem', fontWeight: 800 }}>
                    Verified Service Completion Record
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setAuditModalBooking(null)}
                  style={{ background: 'none', border: 'none', color: '#ffffff', fontSize: '1.2rem', cursor: 'pointer' }}
                >
                  ✕
                </button>
              </div>
            </div>

            <div style={{ padding: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '12px 16px', borderRadius: '12px', marginBottom: '20px' }}>
                <div>
                  <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', color: '#065f46', fontWeight: 800 }}>
                    Fulfillment Status
                  </div>
                  <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#047857' }}>
                    ✓ Completed &amp; Verified
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', color: '#065f46', fontWeight: 800 }}>
                    Customer PIN
                  </div>
                  <span style={{ fontFamily: 'monospace', fontWeight: 800, color: '#065f46', fontSize: '1.1rem' }}>
                    {auditModalBooking.otpVerified ? 'Verified' : '—'}
                  </span>
                </div>
              </div>

              <div style={{ background: '#f8fafc', padding: '16px', borderRadius: '12px', marginBottom: '18px', border: '1px solid #e2e8f0', fontSize: '0.84rem' }}>
                <div style={{ marginBottom: '8px' }}>
                  <strong>Order ID:</strong> <code>{auditModalBooking.id}</code>
                </div>
                <div style={{ marginBottom: '8px' }}>
                  <strong>Client Name:</strong> {auditModalBooking.clientName}
                </div>
                <div style={{ marginBottom: '8px' }}>
                  <strong>Client Email:</strong> {auditModalBooking.clientEmail}
                </div>
                <div style={{ marginBottom: '8px' }}>
                  <strong>Service:</strong> {auditModalBooking.serviceName}
                </div>
                <div style={{ marginBottom: '8px' }}>
                  <strong>Scope &amp; Frequency:</strong> {auditModalBooking.frequency} {auditModalBooking.propertySize ? `· ${auditModalBooking.propertySize}` : ''}
                </div>
                <div style={{ marginBottom: '8px' }}>
                  <strong>Service Location:</strong> {auditModalBooking.address}
                </div>
                <div style={{ marginBottom: '8px' }}>
                  <strong>Scheduled Date:</strong> {shortDate(auditModalBooking.date)} ({auditModalBooking.timeSlot})
                </div>
                {auditModalBooking.completedAt && (
                  <div style={{ marginBottom: '8px', color: '#15803d', fontWeight: 600 }}>
                    <strong>Completed &amp; Signed Off:</strong> {auditModalBooking.completedAt}
                  </div>
                )}
                <div>
                  <strong>Total Invoice Paid:</strong> {gbp(auditModalBooking.totalPrice || auditModalBooking.paidAmount)} (inc. VAT)
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => window.print()}
                  style={{
                    flex: 1,
                    background: '#10264A',
                    color: '#ffffff',
                    border: 'none',
                    padding: '12px',
                    borderRadius: '10px',
                    fontWeight: 700,
                    fontSize: '0.84rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px'
                  }}
                >
                  <span>🖨️</span> Print Audit Summary
                </button>
                <button
                  type="button"
                  onClick={() => setAuditModalBooking(null)}
                  style={{
                    padding: '12px 18px',
                    background: '#f1f5f9',
                    border: '1px solid #cbd5e1',
                    borderRadius: '10px',
                    fontWeight: 700,
                    fontSize: '0.84rem',
                    cursor: 'pointer'
                  }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}