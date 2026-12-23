import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Package,
  PackageCheck,
  Plus,
  Layers,
  BookOpen,
  Search,
  X,
  ChevronDown,
  ArrowUpRight,
  Pencil,
  AlertTriangle,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { apiClient } from '../../lib/apiClient';
import { formatDate } from '../../lib/formatters';
import { Modal } from '../../components/Modal';
import { SearchableSelect } from '../../components/SearchableSelect';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';

const PAGE_SIZE = 10;

const INVENTORY_CATEGORIES = [
  { value: 'Textbooks', label: 'Textbooks (CBC Curriculum)' },
  { value: 'Classroom Accessories', label: 'Classroom Accessories (Chalk/Erasers/Stationery)' },
  { value: 'Equipment', label: 'Sports, Science Lab & Electronics Equipment' },
  { value: 'Brooms', label: 'Brooms & Cleaning Gear' },
  { value: 'Dustbins', label: 'Dustbins & Waste Bins' },
] as const;

type InventoryTab = 'catalog' | 'checkouts';
type CheckoutStatusFilter = 'ALL' | 'ACTIVE' | 'OVERDUE' | 'RETURNED';

export const InventoryView: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<any[]>([]);
  const [allItemsForCheckout, setAllItemsForCheckout] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [checkouts, setCheckouts] = useState<any[]>([]);
  const [showItemModal, setShowItemModal] = useState(false);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingItem, setEditingItem] = useState<any | null>(null);

  // Tabs & filters
  const [activeTab, setActiveTab] = useState<InventoryTab>('catalog');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [checkoutStatusFilter, setCheckoutStatusFilter] = useState<CheckoutStatusFilter>('ALL');
  const [checkoutSearch, setCheckoutSearch] = useState('');
  const catalogTabRef = useRef<HTMLButtonElement>(null);
  const checkoutsTabRef = useRef<HTMLButtonElement>(null);

  // Pagination and database search state
  const [pagination, setPagination] = useState({
    total: 0,
    limit: PAGE_SIZE,
    offset: 0,
    hasMore: false,
  });
  const [searchTerm, setSearchTerm] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [itemForm, setItemForm] = useState({
    name: '',
    category: 'Textbooks',
    description: '',
    totalQuantity: 1,
  });

  const [editForm, setEditForm] = useState({
    name: '',
    category: 'Textbooks',
    description: '',
    totalQuantity: 1,
  });

  const [checkoutForm, setCheckoutForm] = useState({
    itemId: '',
    recipientId: '',
    quantity: 1,
    expectedReturnDate: '',
    notes: '',
  });

  const [submitting, setSubmitting] = useState(false);
  const [returningCheckoutId, setReturningCheckoutId] = useState<string | null>(null);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [itRes, chkRes, allItRes, allocRes] = await Promise.all([
        apiClient.get('/api/inventory/items', { params: { limit: PAGE_SIZE, offset: 0 } }),
        apiClient.get('/api/inventory/checkouts'),
        apiClient.get('/api/inventory/items', { params: { all: 'true' } }),
        apiClient.get('/api/allocations').catch(() => ({ data: { data: { teachers: [] } } })),
      ]);

      const initialBatch = (itRes.data.data || []).slice(0, PAGE_SIZE);
      const totalCount = itRes.data.pagination?.total ?? (itRes.data.data || []).length;
      setItems(initialBatch);
      setPagination({
        total: totalCount,
        limit: PAGE_SIZE,
        offset: 0,
        hasMore: initialBatch.length < totalCount,
      });
      setCheckouts(chkRes.data.data || []);
      setAllItemsForCheckout(allItRes.data.data || itRes.data.data || []);
      setTeachers(allocRes.data?.data?.teachers || []);
      setActiveSearch('');
      setSearchTerm('');
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to load inventory data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    try {
      setSearching(true);
      const trimmed = searchTerm.trim();
      const res = await apiClient.get('/api/inventory/items', {
        params: { search: trimmed || undefined, limit: PAGE_SIZE, offset: 0 },
      });
      const searchBatch = (res.data.data || []).slice(0, PAGE_SIZE);
      const totalCount = res.data.pagination?.total ?? searchBatch.length;
      setItems(searchBatch);
      setPagination({
        total: totalCount,
        limit: PAGE_SIZE,
        offset: 0,
        hasMore: searchBatch.length < totalCount,
      });
      setActiveSearch(trimmed);
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Search failed');
    } finally {
      setSearching(false);
    }
  };

  const handleClearSearch = async () => {
    setSearchTerm('');
    setActiveSearch('');
    setCategoryFilter('ALL');
    try {
      setSearching(true);
      const res = await apiClient.get('/api/inventory/items', {
        params: { limit: PAGE_SIZE, offset: 0 },
      });
      const initialBatch = (res.data.data || []).slice(0, PAGE_SIZE);
      const totalCount = res.data.pagination?.total ?? initialBatch.length;
      setItems(initialBatch);
      setPagination({
        total: totalCount,
        limit: PAGE_SIZE,
        offset: 0,
        hasMore: initialBatch.length < totalCount,
      });
    } catch {
      toast.error('Failed to reset catalog list');
    } finally {
      setSearching(false);
    }
  };

  const handleLoadMore = async () => {
    try {
      setLoadingMore(true);
      const nextOffset = items.length;
      const res = await apiClient.get('/api/inventory/items', {
        params: {
          search: activeSearch || undefined,
          limit: PAGE_SIZE,
          offset: nextOffset,
        },
      });

      const newItems = (res.data.data || []).slice(0, PAGE_SIZE);
      setItems((prev) => {
        const existingIds = new Set(prev.map((i) => i.id));
        const filtered = newItems.filter((i: any) => !existingIds.has(i.id));
        return [...prev, ...filtered];
      });

      const totalCount = res.data.pagination?.total ?? pagination.total;
      const loadedCount = items.length + newItems.length;
      setPagination({
        total: totalCount,
        limit: PAGE_SIZE,
        offset: nextOffset,
        hasMore: loadedCount < totalCount,
      });
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to load more items');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    try {
      setSubmitting(true);
      await apiClient.post('/api/inventory/items', itemForm);
      toast.success('Inventory item cataloged');
      setShowItemModal(false);
      setItemForm({ name: '', category: 'Textbooks', description: '', totalQuantity: 1 });
      fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to add item');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenEditModal = (item: any) => {
    setEditingItem(item);
    setEditForm({
      name: item.name,
      category: item.category,
      description: item.description || '',
      totalQuantity: item.totalQuantity,
    });
    setShowEditModal(true);
  };

  const handleUpdateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !editingItem) return;
    try {
      setSubmitting(true);
      await apiClient.put(`/api/inventory/items/${editingItem.id}`, editForm);
      toast.success('Inventory item details updated');
      setShowEditModal(false);
      setEditingItem(null);
      fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to update item details');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!checkoutForm.itemId) {
      toast.error('Please select an inventory item');
      return;
    }
    if (!checkoutForm.recipientId) {
      toast.error('Please select a teacher');
      return;
    }
    try {
      setSubmitting(true);
      await apiClient.post('/api/inventory/checkouts', checkoutForm);
      toast.success('Asset checkout recorded');
      setShowCheckoutModal(false);
      setCheckoutForm({ itemId: '', recipientId: '', quantity: 1, expectedReturnDate: '', notes: '' });
      fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to checkout item');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReturnItem = async (checkoutId: string) => {
    if (returningCheckoutId) return;
    try {
      setReturningCheckoutId(checkoutId);
      await apiClient.put(`/api/inventory/checkouts/${checkoutId}/return`);
      toast.success('Asset marked as returned');
      await fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to process return');
    } finally {
      setReturningCheckoutId(null);
    }
  };

  const handleOpenCheckoutModal = async (preselectedItemId?: string) => {
    try {
      const [allRes, allocRes] = await Promise.all([
        apiClient.get('/api/inventory/items', { params: { all: 'true' } }),
        teachers.length === 0
          ? apiClient.get('/api/allocations').catch(() => ({ data: { data: { teachers: [] } } }))
          : Promise.resolve({ data: { data: { teachers } } }),
      ]);
      setAllItemsForCheckout(allRes.data.data || []);
      if (allocRes.data?.data?.teachers) {
        setTeachers(allocRes.data.data.teachers);
      }
    } catch {
      // Keep existing
    }
    setCheckoutForm({
      itemId: preselectedItemId || '',
      recipientId: '',
      quantity: 1,
      expectedReturnDate: '',
      notes: '',
    });
    setShowCheckoutModal(true);
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const next: InventoryTab = activeTab === 'catalog' ? 'checkouts' : 'catalog';
      setActiveTab(next);
      (next === 'catalog' ? catalogTabRef : checkoutsTabRef).current?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveTab('catalog');
      catalogTabRef.current?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveTab('checkouts');
      checkoutsTabRef.current?.focus();
    }
  };

  // KPI metrics derived from the full catalog snapshot (falling back to paginated items)
  const kpiSource = allItemsForCheckout.length > 0 ? allItemsForCheckout : items;

  const stats = useMemo(() => {
    const catalogedCount = activeSearch ? Math.max(pagination.total, allItemsForCheckout.length) : (allItemsForCheckout.length || pagination.total);
    const totalUnits = kpiSource.reduce((sum, item) => sum + Number(item.totalQuantity || 0), 0);
    const availableUnits = kpiSource.reduce((sum, item) => sum + Number(item.availableQuantity || 0), 0);
    const lowOrOutCount = kpiSource.filter((item) => Number(item.availableQuantity || 0) <= 3).length;
    const activeCheckoutsCount = checkouts.filter((row) => row.checkout.status !== 'RETURNED').length;
    const overdueCount = checkouts.filter((row) => row.checkout.status === 'OVERDUE').length;
    const returnedCount = checkouts.filter((row) => row.checkout.status === 'RETURNED').length;

    return {
      catalogedCount,
      totalUnits,
      availableUnits,
      lowOrOutCount,
      activeCheckoutsCount,
      overdueCount,
      returnedCount,
    };
  }, [activeSearch, allItemsForCheckout.length, checkouts, kpiSource, pagination.total]);

  const displayedCatalogItems = useMemo(() => {
    if (categoryFilter === 'ALL') return items;
    const query = activeSearch.trim().toLowerCase();
    return allItemsForCheckout.filter((item) => {
      if (item.category !== categoryFilter) return false;
      if (!query) return true;
      return (
        String(item.name || '').toLowerCase().includes(query) ||
        String(item.category || '').toLowerCase().includes(query) ||
        String(item.description || '').toLowerCase().includes(query)
      );
    });
  }, [activeSearch, allItemsForCheckout, categoryFilter, items]);

  const filteredCheckouts = useMemo(() => {
    const query = checkoutSearch.trim().toLowerCase();
    return checkouts.filter((row) => {
      const status = row.checkout.status;
      if (checkoutStatusFilter === 'ACTIVE' && status === 'RETURNED') return false;
      if (checkoutStatusFilter === 'OVERDUE' && status !== 'OVERDUE') return false;
      if (checkoutStatusFilter === 'RETURNED' && status !== 'RETURNED') return false;
      if (!query) return true;
      return (
        String(row.item?.name || '').toLowerCase().includes(query) ||
        String(row.item?.category || '').toLowerCase().includes(query) ||
        String(row.checkout?.checkedOutTo || '').toLowerCase().includes(query) ||
        String(row.checkout?.notes || '').toLowerCase().includes(query)
      );
    });
  }, [checkoutSearch, checkoutStatusFilter, checkouts]);

  const selectedCheckoutItem = useMemo(
    () => allItemsForCheckout.find((i) => i.id === checkoutForm.itemId) || null,
    [allItemsForCheckout, checkoutForm.itemId]
  );

  const hasCatalogFilters = Boolean(activeSearch || searchTerm.trim() || categoryFilter !== 'ALL');

  const statusCounterText =
    activeTab === 'catalog'
      ? categoryFilter === 'ALL'
        ? `Showing ${displayedCatalogItems.length} of ${pagination.total} assets`
        : `Showing ${displayedCatalogItems.length} in ${categoryFilter}`
      : `Showing ${filteredCheckouts.length} of ${checkouts.length} checkouts`;

  return (
    <PageLoadingWrapper
      isLoading={loading}
      title="Inventory & Asset Management"
      subtitle="Cataloging school textbooks, lab apparatus, and checkout tracking..."
      icon={Package}
    >
      <div className="workspace-page mx-auto max-w-7xl space-y-4">
        {/* Header */}
        <WorkspaceHeader
          icon={Package}
          title="School Inventory"
          description="Manage school stock, asset catalog, staff checkouts, and item returns."
        >
          <button
            type="button"
            onClick={() => setShowItemModal(true)}
            className="workspace-button-secondary"
          >
            <Plus className="size-4" aria-hidden="true" />
            Add Item
          </button>
          <button
            type="button"
            onClick={() => handleOpenCheckoutModal()}
            className="workspace-button-primary"
          >
            <BookOpen className="size-4" aria-hidden="true" />
            Checkout Item
          </button>
        </WorkspaceHeader>

        {/* KPI Strip */}
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="workspace-panel flex items-center gap-3 p-3.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300">
              <Layers className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <dt className="truncate text-xs font-semibold text-slate-500 dark:text-slate-400">
                Registered Assets
              </dt>
              <dd className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {stats.catalogedCount}
              </dd>
            </div>
          </div>

          <div className="workspace-panel flex items-center gap-3 p-3.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
              <PackageCheck className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <dt className="truncate text-xs font-semibold text-slate-500 dark:text-slate-400">
                Units Available
              </dt>
              <dd className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {stats.availableUnits}
                <span className="ml-1 text-xs font-medium text-slate-400 dark:text-slate-500">
                  / {stats.totalUnits}
                </span>
              </dd>
            </div>
          </div>

          <div className="workspace-panel flex items-center gap-3 p-3.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300">
              <ArrowUpRight className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <dt className="truncate text-xs font-semibold text-slate-500 dark:text-slate-400">
                Active Checkouts
              </dt>
              <dd className="flex flex-wrap items-baseline gap-1.5 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                <span>{stats.activeCheckoutsCount}</span>
                {stats.overdueCount > 0 && (
                  <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    · {stats.overdueCount} overdue
                  </span>
                )}
              </dd>
            </div>
          </div>

          <div className="workspace-panel flex items-center gap-3 p-3.5">
            <span
              className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${
                stats.lowOrOutCount > 0
                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              <AlertTriangle className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <dt className="truncate text-xs font-semibold text-slate-500 dark:text-slate-400">
                Stock Alerts
              </dt>
              <dd className="flex flex-wrap items-baseline gap-1.5 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                <span>{stats.lowOrOutCount}</span>
                <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                  Low or out of stock
                </span>
              </dd>
            </div>
          </div>
        </dl>

        {/* Tabs Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Inventory sections"
            className="workspace-tabs w-fit"
            onKeyDown={handleTabKeyDown}
          >
            <button
              ref={catalogTabRef}
              type="button"
              role="tab"
              id="inventory-tab-catalog"
              aria-selected={activeTab === 'catalog'}
              tabIndex={activeTab === 'catalog' ? 0 : -1}
              onClick={() => setActiveTab('catalog')}
              className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md border-b-2 px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'catalog'
                  ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Layers className="size-3.5" aria-hidden="true" />
              Asset Catalog
              <span className="rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {stats.catalogedCount}
              </span>
            </button>

            <button
              ref={checkoutsTabRef}
              type="button"
              role="tab"
              id="inventory-tab-checkouts"
              aria-selected={activeTab === 'checkouts'}
              tabIndex={activeTab === 'checkouts' ? 0 : -1}
              onClick={() => setActiveTab('checkouts')}
              className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md border-b-2 px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'checkouts'
                  ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
              Checkouts &amp; Returns
              <span className="rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {checkouts.length}
              </span>
              {stats.overdueCount > 0 && (
                <span
                  className="inline-flex items-center rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-rose-700 dark:bg-rose-950/70 dark:text-rose-300"
                  title={`${stats.overdueCount} overdue`}
                >
                  {stats.overdueCount} due
                </span>
              )}
            </button>
          </div>

          <p className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            {statusCounterText}
          </p>
        </div>

        {/* Panel 1: Asset Catalog */}
        <div
          role="tabpanel"
          id="inventory-panel-catalog"
          aria-labelledby="inventory-tab-catalog"
          hidden={activeTab !== 'catalog'}
        >
          <section className="workspace-panel overflow-hidden p-0 sm:p-0">
            {/* Catalog Toolbar */}
            <div className="flex flex-col gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
              <form onSubmit={handleSearch} className="flex min-w-0 flex-1 items-center gap-2">
                <div className="relative min-w-0 flex-1 sm:max-w-sm">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    placeholder="Search asset name, category, or notes…"
                    aria-label="Search inventory catalog"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="workspace-input w-full pl-8 pr-8"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={handleClearSearch}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={searching}
                  className="workspace-button-primary shrink-0"
                >
                  {searching ? (
                    <span className="size-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  ) : (
                    <Search className="size-3.5" aria-hidden="true" />
                  )}
                  Search
                </button>
              </form>

              <div className="flex items-center gap-2">
                <select
                  aria-label="Filter by category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="workspace-input"
                >
                  <option value="ALL">All Categories</option>
                  {INVENTORY_CATEGORIES.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {cat.value}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={handleClearSearch}
                  disabled={!hasCatalogFilters || searching}
                  className="workspace-button-secondary shrink-0"
                >
                  Reset
                </button>
              </div>
            </div>

            {/* Catalog Table */}
            <div
              className="workspace-table-scroll rounded-none"
              role="region"
              aria-label="Asset catalog"
              tabIndex={0}
            >
              <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                <caption className="sr-only">School inventory asset catalog</caption>
                <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">Asset &amp; Notes</th>
                    <th scope="col" className="px-4 py-2.5">Category</th>
                    <th scope="col" className="px-4 py-2.5">Stock</th>
                    <th scope="col" className="px-4 py-2.5">Status</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {displayedCatalogItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-12 text-center">
                        <Package
                          className="mx-auto mb-2 size-8 text-slate-300 dark:text-slate-600"
                          aria-hidden="true"
                        />
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                          {activeSearch
                            ? `No inventory assets matched "${activeSearch}"`
                            : categoryFilter !== 'ALL'
                              ? `No assets found under ${categoryFilter}`
                              : 'No inventory items cataloged yet.'}
                        </p>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {hasCatalogFilters ? (
                            <button
                              type="button"
                              onClick={handleClearSearch}
                              className="font-semibold text-sky-600 hover:underline dark:text-sky-400"
                            >
                              Clear filters
                            </button>
                          ) : (
                            'Click Add Item above to register textbooks, equipment, or classroom stock.'
                          )}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    displayedCatalogItems.map((row) => {
                      const totalQty = Math.max(0, Number(row.totalQuantity || 0));
                      const availQty = Math.max(0, Number(row.availableQuantity || 0));
                      const checkedOutCount = Math.max(0, totalQty - availQty);
                      const availPercent = totalQty > 0 ? Math.min(100, Math.round((availQty / totalQty) * 100)) : 0;
                      const isOutOfStock = availQty <= 0;
                      const isLowStock = availQty > 0 && availQty <= 3;

                      return (
                        <tr
                          key={row.id}
                          className="transition-colors hover:bg-sky-50/40 dark:hover:bg-slate-800/30"
                        >
                          <th scope="row" className="px-4 py-3 text-left font-normal">
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {row.name}
                            </p>
                            <p className="mt-0.5 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                              {row.description ? (
                                row.description
                              ) : (
                                <span className="italic text-slate-400 dark:text-slate-500">
                                  No notes cataloged
                                </span>
                              )}
                            </p>
                          </th>

                          <td className="whitespace-nowrap px-4 py-3">
                            <span className="inline-flex rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              {row.category}
                            </span>
                          </td>

                          <td className="whitespace-nowrap px-4 py-3">
                            <div className="w-32 space-y-1">
                              <div className="flex items-baseline justify-between gap-2 tabular-nums">
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {availQty} / {totalQty}
                                </span>
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {checkedOutCount} in use
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    isOutOfStock
                                      ? 'bg-rose-500'
                                      : isLowStock
                                        ? 'bg-amber-500'
                                        : 'bg-emerald-500'
                                  }`}
                                  style={{ width: `${availPercent}%` }}
                                />
                              </div>
                            </div>
                          </td>

                          <td className="whitespace-nowrap px-4 py-3">
                            {isOutOfStock ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/20 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                                <span className="size-1.5 rounded-full bg-rose-500" aria-hidden="true" />
                                Out of Stock
                              </span>
                            ) : isLowStock ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                                <span className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                                Low Stock
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                                In Stock
                              </span>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleOpenCheckoutModal(row.id)}
                                disabled={isOutOfStock}
                                className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] font-semibold text-sky-700 transition-colors hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-900/50"
                                title={isOutOfStock ? 'No stock available to check out' : `Check out ${row.name}`}
                              >
                                <BookOpen className="size-3" aria-hidden="true" />
                                Checkout
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenEditModal(row)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition-colors hover:border-sky-300 hover:text-sky-700 dark:border-slate-700 dark:bg-[#0c1830] dark:text-slate-300 dark:hover:border-sky-600 dark:hover:text-sky-300"
                                title={`Edit details for ${row.name}`}
                              >
                                <Pencil className="size-3" aria-hidden="true" />
                                Edit
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Catalog Footer */}
            {displayedCatalogItems.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-2.5 dark:border-slate-800">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                  {categoryFilter === 'ALL'
                    ? pagination.hasMore
                      ? `Showing ${items.length} of ${pagination.total} cataloged assets`
                      : `Showing all ${items.length} of ${pagination.total} cataloged assets`
                    : `Showing ${displayedCatalogItems.length} asset${displayedCatalogItems.length === 1 ? '' : 's'} in ${categoryFilter}`}
                </p>

                {categoryFilter === 'ALL' && pagination.hasMore && (
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                    className="workspace-button-secondary"
                  >
                    {loadingMore ? (
                      <span className="size-3.5 animate-spin rounded-full border-2 border-sky-500 border-t-transparent" />
                    ) : (
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                    )}
                    Load More ({pagination.total - items.length} remaining)
                  </button>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Panel 2: Checkouts & Returns */}
        <div
          role="tabpanel"
          id="inventory-panel-checkouts"
          aria-labelledby="inventory-tab-checkouts"
          hidden={activeTab !== 'checkouts'}
        >
          <section className="workspace-panel overflow-hidden p-0 sm:p-0">
            {/* Checkouts Toolbar */}
            <div className="flex flex-col gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter checkouts by status">
                {(
                  [
                    { key: 'ALL', label: 'All', count: checkouts.length },
                    { key: 'ACTIVE', label: 'Active', count: stats.activeCheckoutsCount },
                    { key: 'OVERDUE', label: 'Overdue', count: stats.overdueCount },
                    { key: 'RETURNED', label: 'Returned', count: stats.returnedCount },
                  ] as const
                ).map((pill) => {
                  const selected = checkoutStatusFilter === pill.key;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => setCheckoutStatusFilter(pill.key)}
                      aria-pressed={selected}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                        selected
                          ? pill.key === 'OVERDUE'
                            ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                            : 'border-sky-500/40 bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-sky-300 hover:text-sky-700 dark:border-slate-700 dark:bg-[#0c1830] dark:text-slate-300 dark:hover:border-sky-600'
                      }`}
                    >
                      {pill.label}
                      <span className="tabular-nums text-[10px] opacity-80">{pill.count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full md:max-w-xs">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  placeholder="Filter by item, teacher, or notes…"
                  aria-label="Filter checkouts"
                  value={checkoutSearch}
                  onChange={(e) => setCheckoutSearch(e.target.value)}
                  className="workspace-input w-full pl-8 pr-8"
                />
                {checkoutSearch && (
                  <button
                    type="button"
                    onClick={() => setCheckoutSearch('')}
                    aria-label="Clear checkout filter"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {/* Checkouts Table */}
            <div
              className="workspace-table-scroll rounded-none"
              role="region"
              aria-label="Asset checkouts and returns register"
              tabIndex={0}
            >
              <table className="w-full min-w-[740px] border-collapse text-left text-xs">
                <caption className="sr-only">Asset checkouts and returns register</caption>
                <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">Item</th>
                    <th scope="col" className="px-4 py-2.5">Checked Out To</th>
                    <th scope="col" className="px-4 py-2.5 text-center">Qty</th>
                    <th scope="col" className="px-4 py-2.5">Checkout Date</th>
                    <th scope="col" className="px-4 py-2.5">Expected Return</th>
                    <th scope="col" className="px-4 py-2.5">Status</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredCheckouts.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-12 text-center">
                        <Clock
                          className="mx-auto mb-2 size-8 text-slate-300 dark:text-slate-600"
                          aria-hidden="true"
                        />
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                          {checkouts.length === 0
                            ? 'No asset checkouts recorded yet.'
                            : 'No checkout records match the selected filters.'}
                        </p>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {checkouts.length === 0
                            ? 'Click Checkout Item above to issue textbooks or equipment to a staff member.'
                            : 'Try changing the status filter or clearing your search query.'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredCheckouts.map((row) => {
                      const status = row.checkout.status;
                      const isReturned = status === 'RETURNED';
                      const isOverdue = status === 'OVERDUE';

                      return (
                        <tr
                          key={row.checkout.id}
                          className="transition-colors hover:bg-sky-50/40 dark:hover:bg-slate-800/30"
                        >
                          <th scope="row" className="px-4 py-3 text-left font-normal">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">
                              {row.item.name}
                            </p>
                            {row.item.category && (
                              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                {row.item.category}
                              </p>
                            )}
                          </th>

                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-800 dark:text-slate-200">
                              {row.checkout.checkedOutTo}
                            </p>
                            {row.checkout.notes && (
                              <p className="mt-0.5 line-clamp-1 text-[11px] italic text-slate-500 dark:text-slate-400">
                                {row.checkout.notes}
                              </p>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-4 py-3 text-center font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {row.checkout.quantity}
                          </td>

                          <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-600 dark:text-slate-300">
                            {formatDate(row.checkout.checkoutDate)}
                          </td>

                          <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                            <p
                              className={
                                isOverdue
                                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                                  : 'text-slate-600 dark:text-slate-300'
                              }
                            >
                              {row.checkout.expectedReturnDate
                                ? formatDate(row.checkout.expectedReturnDate)
                                : '—'}
                            </p>
                            {isReturned && row.checkout.actualReturnDate && (
                              <p className="mt-0.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                                Returned {formatDate(row.checkout.actualReturnDate)}
                              </p>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-4 py-3">
                            {isReturned ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                                Returned
                              </span>
                            ) : isOverdue ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/20 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                                <span className="size-1.5 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
                                Overdue
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                                <span className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                                Checked Out
                              </span>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            {!isReturned ? (
                              <button
                                type="button"
                                onClick={() => handleReturnItem(row.checkout.id)}
                                disabled={returningCheckoutId === row.checkout.id}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600/30 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-emerald-950/30 dark:text-emerald-400 dark:hover:bg-emerald-900/40"
                              >
                                {returningCheckoutId === row.checkout.id ? (
                                  <span className="size-3 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
                                ) : (
                                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                                )}
                                {returningCheckoutId === row.checkout.id ? 'Returning…' : 'Mark Returned'}
                              </button>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Add Item Modal */}
        <Modal
          isOpen={showItemModal}
          onClose={() => setShowItemModal(false)}
          title="Catalog New Inventory Asset"
        >
          <form onSubmit={handleCreateItem} className="space-y-4 min-w-0">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Item / Asset Name *
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Grade 7 Mathematics Pupil's Book"
                value={itemForm.name}
                onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
                className="workspace-input w-full"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Category *
                </label>
                <SearchableSelect
                  required
                  value={itemForm.category}
                  onChange={(val) => setItemForm({ ...itemForm, category: val })}
                  placeholder="-- Select Category --"
                  searchPlaceholder="Search category..."
                  options={INVENTORY_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Total Initial Quantity *
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={itemForm.totalQuantity}
                  onChange={(e) =>
                    setItemForm({ ...itemForm, totalQuantity: parseInt(e.target.value, 10) || 1 })
                  }
                  className="workspace-input w-full tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Description / Asset Serial Info
              </label>
              <input
                type="text"
                placeholder="e.g. KLB Edition 2026 Batch #04"
                value={itemForm.description}
                onChange={(e) => setItemForm({ ...itemForm, description: e.target.value })}
                className="workspace-input w-full"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowItemModal(false)}
                className="workspace-button-secondary"
              >
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="workspace-button-primary">
                {submitting && (
                  <span className="size-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                )}
                {submitting ? 'Saving Item…' : 'Save Asset Item'}
              </button>
            </div>
          </form>
        </Modal>

        {/* Checkout Asset Modal */}
        <Modal
          isOpen={showCheckoutModal}
          onClose={() => setShowCheckoutModal(false)}
          title="Checkout Asset to Teacher/Class"
        >
          <form onSubmit={handleCreateCheckout} className="space-y-4 min-w-0">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Select Inventory Item *
              </label>
              <SearchableSelect
                required
                value={checkoutForm.itemId}
                onChange={(val) => setCheckoutForm({ ...checkoutForm, itemId: val, quantity: 1 })}
                placeholder="-- Select Item --"
                searchPlaceholder="Search catalog items..."
                options={allItemsForCheckout.map((i) => ({
                  value: i.id,
                  label: i.name,
                  badge: i.category,
                  sublabel: `${i.availableQuantity} available in stock (Total: ${i.totalQuantity})`,
                  disabled: i.availableQuantity <= 0,
                }))}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Checked Out To (Teacher Name) *
                </label>
                <SearchableSelect
                  required
                  value={checkoutForm.recipientId}
                  onChange={(val) => setCheckoutForm({ ...checkoutForm, recipientId: val })}
                  placeholder="-- Select Teacher --"
                  searchPlaceholder="Search teacher by name or phone..."
                  options={teachers.map((t) => ({
                    value: t.id,
                    label: `${t.firstName} ${t.lastName}`,
                    badge: 'Teacher',
                    sublabel: t.phoneNumber ? `Phone: ${t.phoneNumber}` : t.email || undefined,
                  }))}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Quantity *
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={selectedCheckoutItem ? Math.max(1, selectedCheckoutItem.availableQuantity) : undefined}
                  value={checkoutForm.quantity}
                  onChange={(e) =>
                    setCheckoutForm({
                      ...checkoutForm,
                      quantity: parseInt(e.target.value, 10) || 1,
                    })
                  }
                  className="workspace-input w-full tabular-nums"
                />
                {selectedCheckoutItem && (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Max available: {selectedCheckoutItem.availableQuantity}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Expected Return Date
                </label>
                <input
                  type="date"
                  value={checkoutForm.expectedReturnDate}
                  onChange={(e) =>
                    setCheckoutForm({ ...checkoutForm, expectedReturnDate: e.target.value })
                  }
                  className="workspace-input w-full"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. For Grade 6 Term 1"
                  value={checkoutForm.notes}
                  onChange={(e) => setCheckoutForm({ ...checkoutForm, notes: e.target.value })}
                  className="workspace-input w-full"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowCheckoutModal(false)}
                className="workspace-button-secondary"
              >
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="workspace-button-primary">
                {submitting && (
                  <span className="size-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                )}
                {submitting ? 'Checking Out…' : 'Complete Checkout'}
              </button>
            </div>
          </form>
        </Modal>

        {/* Edit Item Details Modal */}
        <Modal
          isOpen={showEditModal}
          onClose={() => {
            setShowEditModal(false);
            setEditingItem(null);
          }}
          title="Edit Inventory Asset Details"
        >
          <form onSubmit={handleUpdateItem} className="space-y-4 min-w-0">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Item / Asset Name *
              </label>
              <input
                type="text"
                required
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className="workspace-input w-full"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Category *
                </label>
                <SearchableSelect
                  required
                  value={editForm.category}
                  onChange={(val) => setEditForm({ ...editForm, category: val })}
                  placeholder="-- Select Category --"
                  searchPlaceholder="Search category..."
                  options={INVENTORY_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Total Quantity *
                </label>
                <input
                  type="number"
                  required
                  min={
                    editingItem
                      ? Math.max(1, editingItem.totalQuantity - editingItem.availableQuantity)
                      : 1
                  }
                  value={editForm.totalQuantity}
                  onChange={(e) =>
                    setEditForm({ ...editForm, totalQuantity: parseInt(e.target.value, 10) || 1 })
                  }
                  className="workspace-input w-full tabular-nums"
                />
                {editingItem && (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Currently in use by teachers:{' '}
                    {Math.max(0, editingItem.totalQuantity - editingItem.availableQuantity)}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Description / Notes
              </label>
              <input
                type="text"
                value={editForm.description}
                onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                className="workspace-input w-full"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setShowEditModal(false);
                  setEditingItem(null);
                }}
                className="workspace-button-secondary"
              >
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="workspace-button-primary">
                {submitting && (
                  <span className="size-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                )}
                {submitting ? 'Saving Changes…' : 'Save Changes'}
              </button>
            </div>
          </form>
        </Modal>
      </div>
    </PageLoadingWrapper>
  );
};
