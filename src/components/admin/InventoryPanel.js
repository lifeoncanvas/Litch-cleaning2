import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  apiFetchInventory,
  apiCreateInventoryItem,
  apiUpdateInventoryItem,
  apiAdjustInventoryStock,
  apiDeleteInventoryItem,
} from '../../services/api';

const CATEGORIES = ['Chemicals', 'Equipment', 'Consumables', 'PPE', 'Other'];

const EMPTY_FORM = {
  name: '',
  sku: '',
  category: 'Chemicals',
  quantity: '0',
  unit: '',
  reorderLevel: '5',
  unitCost: '',
  supplier: '',
  location: '',
  notes: '',
};

const isLow = (item) => item.quantity <= item.reorderLevel;
const gbp = (n) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(Number(n) || 0);

/** Admin portal tab: manage cleaning stock (supplies, equipment, PPE). */
export default function InventoryPanel({ onItemsChange }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [lowOnly, setLowOnly] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [adjustAmounts, setAdjustAmounts] = useState({});
  const [error, setError] = useState('');

  // Keep the parent's callback in a ref so a new function each render does not re-trigger loading.
  const onItemsChangeRef = useRef(onItemsChange);
  onItemsChangeRef.current = onItemsChange;

  const publish = useCallback((next) => {
    setItems(next);
    onItemsChangeRef.current?.(next);
  }, []);

  const onError = useCallback((msg) => setError(msg), []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetchInventory();
      publish(Array.isArray(data) ? data : []);
    } catch (e) {
      onError?.(`Could not load inventory: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }, [publish, onError]);

  useEffect(() => {
    load();
  }, [load]);

  const replaceItem = (updated) => publish(items.map((i) => (i.id === updated.id ? updated : i)));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (category !== 'all' && i.category !== category) return false;
      if (lowOnly && !isLow(i)) return false;
      if (!q) return true;
      return [i.name, i.sku, i.supplier, i.location].some((v) => (v || '').toLowerCase().includes(q));
    });
  }, [items, search, category, lowOnly]);

  const lowCount = items.filter(isLow).length;
  const outCount = items.filter((i) => i.quantity === 0).length;
  const stockValue = items.reduce((sum, i) => sum + (Number(i.unitCost) || 0) * i.quantity, 0);
  const categoryOptions = Array.from(new Set([...CATEGORIES, ...items.map((i) => i.category)]));

  const openAdd = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (item) => {
    setEditingId(item.id);
    setForm({
      name: item.name || '',
      sku: item.sku || '',
      category: item.category || 'Other',
      quantity: String(item.quantity ?? 0),
      unit: item.unit || '',
      reorderLevel: String(item.reorderLevel ?? 0),
      unitCost: item.unitCost != null ? String(item.unitCost) : '',
      supplier: item.supplier || '',
      location: item.location || '',
      notes: item.notes || '',
    });
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const quantity = parseInt(form.quantity, 10);
    const reorderLevel = parseInt(form.reorderLevel || '0', 10);
    const unitCost = form.unitCost === '' ? null : Number(form.unitCost);
    if (!form.name.trim()) return setFormError('Name is required.');
    if (!form.category.trim()) return setFormError('Category is required.');
    if (!Number.isInteger(quantity) || quantity < 0) return setFormError('Quantity must be 0 or more.');
    if (!Number.isInteger(reorderLevel) || reorderLevel < 0) return setFormError('Reorder level must be 0 or more.');
    if (unitCost !== null && (Number.isNaN(unitCost) || unitCost < 0)) return setFormError('Unit cost must be 0 or more.');

    const payload = { ...form, quantity, reorderLevel, unitCost };
    setSaving(true);
    setFormError('');
    try {
      if (editingId) {
        replaceItem(await apiUpdateInventoryItem(editingId, payload));
      } else {
        const created = await apiCreateInventoryItem(payload);
        publish([...items, created].sort((a, b) => a.name.localeCompare(b.name)));
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const adjust = async (item, delta) => {
    if (!delta) return;
    setBusyId(item.id);
    setError('');
    try {
      replaceItem(await apiAdjustInventoryStock(item.id, delta));
      setAdjustAmounts((a) => ({ ...a, [item.id]: '' }));
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (item) => {
    if (!window.confirm(`Delete "${item.name}" from inventory? This cannot be undone.`)) return;
    setBusyId(item.id);
    try {
      await apiDeleteInventoryItem(item.id);
      publish(items.filter((i) => i.id !== item.id));
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const field = (key) => ({
    value: form[key],
    onChange: (e) => setForm({ ...form, [key]: e.target.value }),
  });

  return (
    <section>
      <div className="admin-kpi-grid admin-kpi-clean">
        <div className="admin-kpi-card">
          <div className="admin-kpi-title">Items</div>
          <div className="admin-kpi-val">{items.length}</div>
        </div>
        <div className="admin-kpi-card">
          <div className="admin-kpi-title">Low stock</div>
          <div className={`admin-kpi-val ${lowCount ? 'warn' : ''}`}>{lowCount}</div>
        </div>
        <div className="admin-kpi-card">
          <div className="admin-kpi-title">Out of stock</div>
          <div className={`admin-kpi-val ${outCount ? 'danger' : ''}`}>{outCount}</div>
        </div>
        <div className="admin-kpi-card">
          <div className="admin-kpi-title">Stock value</div>
          <div className="admin-kpi-val">{gbp(stockValue)}</div>
        </div>
      </div>

      {error && (
        <div className="inv-error-banner" role="alert">
          <span>⚠ {error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Dismiss">✕</button>
        </div>
      )}

      <div className="admin-section-header">
        <div>
          <h2 className="admin-section-title">Inventory</h2>
        </div>
        <div className="admin-controls-row">
          <button type="button" className="admin-submit-btn inv-add-btn" onClick={openAdd}>
            + Add Item
          </button>
          <input
            type="text"
            aria-label="Search inventory"
            placeholder="Search items..."
            className="admin-search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Filter by category"
            className="admin-filter-select"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="all">All categories</option>
            {categoryOptions.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <label className="inv-low-toggle">
            <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
            Low stock only
          </label>
        </div>
      </div>

      <div className="admin-table-card">
        <div className="table-responsive">
          <table className="admin-data-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Category</th>
                <th>In Stock</th>
                <th>Adjust</th>
                <th>Unit Cost</th>
                <th>Supplier / Location</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="inv-empty">Loading inventory…</td></tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="inv-empty">
                    {items.length === 0 ? 'No items yet. Click “+ Add Item” to start tracking stock.' : 'No items match your filters.'}
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const busy = busyId === item.id;
                  const amount = parseInt(adjustAmounts[item.id], 10);
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="inv-name">{item.name}</div>
                        {item.sku && <div className="inv-sub">{item.sku}</div>}
                      </td>
                      <td><span className="inv-cat-pill">{item.category}</span></td>
                      <td>
                        <span className={`inv-qty ${item.quantity === 0 ? 'out' : isLow(item) ? 'low' : ''}`}>
                          {item.quantity}
                        </span>{' '}
                        <span className="inv-sub">{item.unit}</span>
                        {item.quantity === 0 ? (
                          <div className="inv-flag out">Out of stock</div>
                        ) : isLow(item) ? (
                          <div className="inv-flag low">Reorder (min {item.reorderLevel})</div>
                        ) : null}
                      </td>
                      <td>
                        <div className="inv-adjust">
                          <button type="button" disabled={busy || item.quantity === 0} onClick={() => adjust(item, -1)} aria-label={`Remove one ${item.name}`}>−</button>
                          <button type="button" disabled={busy} onClick={() => adjust(item, 1)} aria-label={`Add one ${item.name}`}>+</button>
                          <input
                            type="number"
                            min="1"
                            placeholder="Qty"
                            aria-label={`Amount to add or remove for ${item.name}`}
                            value={adjustAmounts[item.id] || ''}
                            onChange={(e) => setAdjustAmounts({ ...adjustAmounts, [item.id]: e.target.value })}
                          />
                          <button type="button" className="inv-text-btn" disabled={busy || !(amount > 0)} onClick={() => adjust(item, amount)}>In</button>
                          <button type="button" className="inv-text-btn" disabled={busy || !(amount > 0) || amount > item.quantity} onClick={() => adjust(item, -amount)}>Out</button>
                        </div>
                      </td>
                      <td>{item.unitCost != null ? gbp(item.unitCost) : '—'}</td>
                      <td>
                        <div>{item.supplier || '—'}</div>
                        {item.location && <div className="inv-sub">{item.location}</div>}
                      </td>
                      <td className="inv-row-actions">
                        <button type="button" onClick={() => openEdit(item)} disabled={busy}>Edit</button>
                        <button type="button" className="danger" onClick={() => remove(item)} disabled={busy}>Delete</button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="admin-modal-overlay" onClick={() => !saving && setModalOpen(false)}>
          <div className="admin-modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '620px' }}>
            <div className="admin-modal-header">
              <h3 className="admin-modal-title">{editingId ? 'Edit Item' : 'Add Inventory Item'}</h3>
              <button type="button" className="admin-modal-close" onClick={() => setModalOpen(false)} aria-label="Close">✕</button>
            </div>
            <form onSubmit={handleSave} noValidate>
              <div className="inv-form-grid">
                <div className="admin-form-group inv-span-2">
                  <label className="admin-form-label" htmlFor="inv-name">Name *</label>
                  <input id="inv-name" className="admin-form-input" maxLength={120} placeholder="e.g. Multi-surface cleaner 5L" {...field('name')} />
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="inv-category">Category *</label>
                  <input id="inv-category" className="admin-form-input" list="inv-category-list" maxLength={60} {...field('category')} />
                  <datalist id="inv-category-list">
                    {categoryOptions.map((c) => <option key={c} value={c} />)}
                  </datalist>
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="inv-sku">SKU</label>
                  <input id="inv-sku" className="admin-form-input" maxLength={60} placeholder="Optional" {...field('sku')} />
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="inv-qty">Quantity *</label>
                  <input id="inv-qty" type="number" min="0" className="admin-form-input" {...field('quantity')} />
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="inv-unit">Unit</label>
                  <input id="inv-unit" className="admin-form-input" maxLength={30} placeholder="e.g. bottles, boxes" {...field('unit')} />
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="inv-reorder">Reorder level</label>
                  <input id="inv-reorder" type="number" min="0" className="admin-form-input" {...field('reorderLevel')} />
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="inv-cost">Unit cost (£)</label>
                  <input id="inv-cost" type="number" min="0" step="0.01" className="admin-form-input" placeholder="Optional" {...field('unitCost')} />
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="inv-supplier">Supplier</label>
                  <input id="inv-supplier" className="admin-form-input" maxLength={120} {...field('supplier')} />
                </div>
                <div className="admin-form-group">
                  <label className="admin-form-label" htmlFor="inv-location">Location</label>
                  <input id="inv-location" className="admin-form-input" maxLength={120} placeholder="e.g. Store room, Van 2" {...field('location')} />
                </div>
                <div className="admin-form-group inv-span-2">
                  <label className="admin-form-label" htmlFor="inv-notes">Notes</label>
                  <textarea id="inv-notes" className="admin-form-input" rows={2} maxLength={500} {...field('notes')} />
                </div>
              </div>
              {formError && <div className="inv-form-error" role="alert">{formError}</div>}
              <button type="submit" className="admin-submit-btn" disabled={saving}>
                {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Add Item'}
              </button>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
