import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  Loader2,
  Package,
  PackagePlus,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  CsvImportRowInput,
  CsvParseResult,
  SAMPLE_INVENTORY_CSV,
  formatMultilingualAliases,
  formatRsClient,
  formatStockQuantity,
  getStockStatus,
  parseAndValidateInventoryCsv,
} from '../constants/shopData';
import type { InventoryItem, StockLogEntry } from '../types';

interface InventoryManagerProps {
  inventory: InventoryItem[];
  stockLog: StockLogEntry[];
  activeStaffName: string;
  onAddProduct: (input: {
    name: string;
    hindi: string;
    kannada: string;
    tamil: string;
    unit: string;
    price: number;
    quantity: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  onEditProduct: (
    itemId: string,
    input: {
      name: string;
      hindi: string;
      kannada: string;
      tamil: string;
      unit: string;
      price: number;
      quantity: number;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteProduct: (itemId: string) => Promise<{ ok: boolean; error?: string }>;
  onUpdatePrice: (
    itemId: string,
    newPrice: number
  ) => Promise<{ ok: boolean; error?: string }>;
  onReceiveStock: (
    itemId: string,
    quantityAdded: number,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onImportCsv: (
    rows: CsvImportRowInput[]
  ) => Promise<{ ok: boolean; addedCount?: number; updatedCount?: number; error?: string }>;
}

export function InventoryManager({
  inventory,
  stockLog,
  activeStaffName,
  onAddProduct,
  onEditProduct,
  onDeleteProduct,
  onUpdatePrice,
  onReceiveStock,
  onImportCsv,
}: InventoryManagerProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [showCsvPanel, setShowCsvPanel] = useState(false);

  // Add Product form state
  const [newName, setNewName] = useState('');
  const [newHindi, setNewHindi] = useState('');
  const [newKannada, setNewKannada] = useState('');
  const [newTamil, setNewTamil] = useState('');
  const [newUnit, setNewUnit] = useState('1kg');
  const [newPrice, setNewPrice] = useState('');
  const [newQty, setNewQty] = useState('10');
  const [isAdding, setIsAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Inline Edit Full Product state
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editHindi, setEditHindi] = useState('');
  const [editKannada, setEditKannada] = useState('');
  const [editTamil, setEditTamil] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editQty, setEditQty] = useState('');
  const [savingProductId, setSavingProductId] = useState<string | null>(null);

  // Inline Delete Product confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);

  // Inline Edit Price state
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState('');
  const [savingPriceId, setSavingPriceId] = useState<string | null>(null);

  // Inline Receive Stock state
  const [receivingId, setReceivingId] = useState<string | null>(null);
  const [receiveDraft, setReceiveDraft] = useState('');
  const [receiveNote, setReceiveNote] = useState('');
  const [savingReceiveId, setSavingReceiveId] = useState<string | null>(null);

  // Row-level feedback
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // CSV Upload & Preview state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvParseResult | null>(null);
  const [isImportingCsv, setIsImportingCsv] = useState(false);
  const [csvImportError, setCsvImportError] = useState<string | null>(null);

  const lowStockCount = inventory.filter((i) => getStockStatus(i.quantity) === 'low').length;
  const outOfStockCount = inventory.filter((i) => getStockStatus(i.quantity) === 'out').length;

  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAddError(null);
    setBannerSuccess(null);

    const priceNum = Number(newPrice);
    const qtyNum = Number(newQty);
    if (!newName.trim()) {
      setAddError('Product name is required.');
      return;
    }
    if (!newUnit.trim()) {
      setAddError('Unit is required (e.g. 1kg, 250g, 1L, 1 pack).');
      return;
    }
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setAddError('Enter a valid price greater than 0.');
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum < 0) {
      setAddError('Enter a starting quantity of 0 or greater.');
      return;
    }

    setIsAdding(true);
    try {
      const result = await onAddProduct({
        name: newName.trim(),
        hindi: newHindi.trim(),
        kannada: newKannada.trim(),
        tamil: newTamil.trim(),
        unit: newUnit.trim(),
        price: priceNum,
        quantity: qtyNum,
      });
      if (!result.ok) {
        setAddError(result.error || 'Failed to add product.');
        return;
      }
      setBannerSuccess(`Added ${newName.trim()} (${newUnit.trim()}) to inventory.`);
      setNewName('');
      setNewHindi('');
      setNewKannada('');
      setNewTamil('');
      setNewUnit('1kg');
      setNewPrice('');
      setNewQty('10');
      setShowAddForm(false);
    } finally {
      setIsAdding(false);
    }
  };

  const beginEditProduct = (item: InventoryItem) => {
    setEditingPriceId(null);
    setReceivingId(null);
    setConfirmDeleteId(null);
    setEditingProductId(item.id);
    setEditName(item.name);
    setEditHindi(item.hindi);
    setEditKannada(item.kannada);
    setEditTamil(item.tamil);
    setEditUnit(item.unit);
    setEditPrice(String(item.priceRs));
    setEditQty(String(item.quantity));
    setRowError((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
  };

  const handleSaveProductEdit = async (e: FormEvent, item: InventoryItem) => {
    e.preventDefault();
    const parsedPrice = Number(editPrice);
    const parsedQty = Number(editQty);
    if (!editName.trim() || !editUnit.trim()) {
      setRowError((prev) => ({ ...prev, [item.id]: 'Product name and unit are required.' }));
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setRowError((prev) => ({ ...prev, [item.id]: 'Price must be greater than 0.' }));
      return;
    }
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      setRowError((prev) => ({ ...prev, [item.id]: 'Quantity must be 0 or greater.' }));
      return;
    }

    setSavingProductId(item.id);
    setRowError((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setBannerSuccess(null);
    try {
      const res = await onEditProduct(item.id, {
        name: editName.trim(),
        hindi: editHindi.trim(),
        kannada: editKannada.trim(),
        tamil: editTamil.trim(),
        unit: editUnit.trim(),
        price: parsedPrice,
        quantity: parsedQty,
      });
      if (!res.ok) {
        setRowError((prev) => ({ ...prev, [item.id]: res.error || 'Failed to update product.' }));
        return;
      }
      setEditingProductId(null);
      setBannerSuccess(`Updated ${editName.trim()} (${editUnit.trim()}).`);
    } finally {
      setSavingProductId(null);
    }
  };

  const handleConfirmDeleteProduct = async (item: InventoryItem) => {
    setDeletingProductId(item.id);
    setBannerSuccess(null);
    setRowError((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    try {
      const res = await onDeleteProduct(item.id);
      if (!res.ok) {
        setRowError((prev) => ({ ...prev, [item.id]: res.error || 'Failed to delete product.' }));
        return;
      }
      setConfirmDeleteId(null);
      setBannerSuccess(`Deleted ${item.name} from inventory.`);
    } finally {
      setDeletingProductId(null);
    }
  };

  const handleSavePrice = async (e: FormEvent, item: InventoryItem) => {
    e.preventDefault();
    const parsed = Number(priceDraft);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setRowError((prev) => ({ ...prev, [item.id]: 'Price must be greater than 0.' }));
      return;
    }
    setSavingPriceId(item.id);
    setRowError((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setBannerSuccess(null);
    try {
      const res = await onUpdatePrice(item.id, parsed);
      if (!res.ok) {
        setRowError((prev) => ({ ...prev, [item.id]: res.error || 'Failed to update price.' }));
        return;
      }
      setEditingPriceId(null);
      setBannerSuccess(`Updated ${item.name} price to ${formatRsClient(parsed)}.`);
    } finally {
      setSavingPriceId(null);
    }
  };

  const handleConfirmReceive = async (e: FormEvent, item: InventoryItem) => {
    e.preventDefault();
    const parsed = Number(receiveDraft);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setRowError((prev) => ({ ...prev, [item.id]: 'Received quantity must be greater than 0.' }));
      return;
    }
    setSavingReceiveId(item.id);
    setRowError((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setBannerSuccess(null);
    try {
      const res = await onReceiveStock(item.id, parsed, receiveNote.trim() || undefined);
      if (!res.ok) {
        setRowError((prev) => ({
          ...prev,
          [item.id]: res.error || 'Failed to receive stock.',
        }));
        return;
      }
      setReceivingId(null);
      setReceiveDraft('');
      setReceiveNote('');
      setBannerSuccess(`Received +${formatStockQuantity(parsed)} ${item.unit} of ${item.name}.`);
    } finally {
      setSavingReceiveId(null);
    }
  };

  const handleCsvFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setCsvImportError(null);
    setBannerSuccess(null);
    if (!file) return;

    if (file.size > 1024 * 1024) {
      setCsvFileName(file.name);
      setCsvPreview({
        headerError: 'CSV file is larger than 1MB. Please upload a smaller file (max 200 rows).',
        rows: [],
        validRows: [],
        errorCount: 1,
      });
      return;
    }

    try {
      const text = await file.text();
      setCsvFileName(file.name);
      const parsed = parseAndValidateInventoryCsv(text, inventory);
      setCsvPreview(parsed);
    } catch {
      setCsvFileName(file.name);
      setCsvPreview({
        headerError: 'Could not read CSV file. Please check file encoding (UTF-8) and try again.',
        rows: [],
        validRows: [],
        errorCount: 1,
      });
    }
  };

  const handleConfirmCsvImport = async () => {
    if (!csvPreview || csvPreview.headerError || csvPreview.errorCount > 0 || csvPreview.validRows.length === 0) {
      return;
    }
    setIsImportingCsv(true);
    setCsvImportError(null);
    setBannerSuccess(null);
    try {
      const res = await onImportCsv(csvPreview.validRows);
      if (!res.ok) {
        setCsvImportError(res.error || 'CSV import failed.');
        return;
      }
      const parts: string[] = [];
      if (res.addedCount) parts.push(`${res.addedCount} added`);
      if (res.updatedCount) parts.push(`${res.updatedCount} updated`);
      setBannerSuccess(`CSV imported successfully (${parts.join(', ') || 'saved'}).`);
      setCsvPreview(null);
      setCsvFileName(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setShowCsvPanel(false);
    } finally {
      setIsImportingCsv(false);
    }
  };

  const handleDownloadSampleCsv = () => {
    const blob = new Blob([SAMPLE_INVENTORY_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'kiranatap_inventory_sample.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Compact Inventory KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-black/8 rounded-xl px-4 py-3">
          <div className="text-[11px] font-medium text-[#667781]">Products</div>
          <div className="text-xl font-bold font-mono text-[#111b21] tabular-nums mt-0.5">
            {inventory.length}
          </div>
        </div>
        <div className="bg-white border border-black/8 rounded-xl px-4 py-3">
          <div className="text-[11px] font-medium text-amber-800">Low Stock (&lt;5)</div>
          <div className="text-xl font-bold font-mono text-amber-700 tabular-nums mt-0.5">
            {lowStockCount}
          </div>
        </div>
        <div className="bg-white border border-black/8 rounded-xl px-4 py-3">
          <div className="text-[11px] font-medium text-[#991B1B]">Out of Stock (0)</div>
          <div className="text-xl font-bold font-mono text-[#DC2626] tabular-nums mt-0.5">
            {outOfStockCount}
          </div>
        </div>
        <div className="bg-white border border-black/8 rounded-xl px-4 py-3">
          <div className="text-[11px] font-medium text-[#667781]">Stock Log Entries</div>
          <div className="text-xl font-bold font-mono text-[#008069] tabular-nums mt-0.5">
            {stockLog.length}
          </div>
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Package className="w-4 h-4 text-[#008069]" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[#111b21]">
            Live Shop Inventory ({inventory.length})
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setShowAddForm((prev) => !prev);
              setShowCsvPanel(false);
              setAddError(null);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Product</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowCsvPanel((prev) => !prev);
              setShowAddForm(false);
              setCsvImportError(null);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-black/15 bg-white hover:bg-[#F5F6F6] text-[#111b21] text-xs font-semibold transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#008069]" />
            <span>Upload CSV</span>
          </button>
        </div>
      </div>

      {bannerSuccess && (
        <div className="bg-[#E7F8F0] border border-[#008069]/25 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-[#008069]">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{bannerSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            aria-label="Dismiss message"
            className="p-1 hover:bg-black/5 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Add New Product Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddSubmit}
          className="bg-white border border-[#008069]/30 rounded-xl p-4 sm:p-5 space-y-4 shadow-xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-black/6 pb-2.5">
            <div>
              <h4 className="text-sm font-semibold text-[#111b21]">Add New Inventory Product</h4>
              <p className="text-xs text-[#667781]">
                Immediately available to the AI assistant across Hindi, Kannada, Tamil &amp; English. Logged under {activeStaffName}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              aria-label="Close add product form"
              className="p-1.5 text-[#54656f] hover:bg-black/5 rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#54656f] mb-1">
                Product Name (English) *
              </label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Paneer"
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#111b21]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#54656f] mb-1">
                Hindi Name (हिन्दी)
              </label>
              <input
                type="text"
                value={newHindi}
                onChange={(e) => setNewHindi(e.target.value)}
                placeholder="e.g. पनीर"
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#111b21]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#54656f] mb-1">
                Kannada Name (ಕನ್ನಡ)
              </label>
              <input
                type="text"
                value={newKannada}
                onChange={(e) => setNewKannada(e.target.value)}
                placeholder="e.g. ಪನೀರ್"
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#111b21]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#54656f] mb-1">
                Tamil Name (தமிழ்)
              </label>
              <input
                type="text"
                value={newTamil}
                onChange={(e) => setNewTamil(e.target.value)}
                placeholder="e.g. பனீர்"
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#111b21]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#54656f] mb-1">
                Unit *
              </label>
              <input
                type="text"
                required
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
                placeholder="e.g. 1kg, 250g, 1L, 1 pack"
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#111b21]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#54656f] mb-1">
                Price (Rs) *
              </label>
              <input
                type="number"
                required
                min="0.5"
                step="any"
                value={newPrice}
                onChange={(e) => setNewPrice(e.target.value)}
                placeholder="e.g. 90"
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm font-mono tabular-nums text-[#111b21]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#54656f] mb-1">
                Starting Quantity *
              </label>
              <input
                type="number"
                required
                min="0"
                step="any"
                value={newQty}
                onChange={(e) => setNewQty(e.target.value)}
                placeholder="e.g. 10"
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm font-mono tabular-nums text-[#111b21]"
              />
            </div>
          </div>

          {addError && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2 text-xs text-[#991B1B] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
              <span>{addError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3.5 py-2 min-h-[40px] rounded-lg border border-black/12 bg-white text-xs font-medium text-[#54656f] hover:bg-[#F5F6F6] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isAdding}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {isAdding ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Save Product</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* CSV Upload, Preview & Validation Panel */}
      {showCsvPanel && (
        <div className="bg-white border border-[#008069]/30 rounded-xl p-4 sm:p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-black/6 pb-2.5">
            <div>
              <h4 className="text-sm font-semibold text-[#111b21]">
                Bulk Upload Inventory CSV
              </h4>
              <p className="text-xs text-[#667781] mt-0.5">
                Required columns:{' '}
                <span className="font-mono text-[#111b21]">
                  name, hindi, kannada, tamil, unit, price, quantity
                </span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadSampleCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-black/12 bg-[#FAFBFB] hover:bg-[#F0F2F5] text-xs font-medium text-[#111b21] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#008069]" />
                <span>Sample CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCsvPanel(false)}
                aria-label="Close CSV uploader"
                className="p-1.5 text-[#54656f] hover:bg-black/5 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFileSelected}
              className="block text-xs text-[#54656f] file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border file:border-black/15 file:text-xs file:font-semibold file:bg-white file:text-[#111b21] hover:file:bg-[#F5F6F6] cursor-pointer"
            />
            {csvFileName && (
              <span className="text-xs font-mono text-[#54656f]">Selected: {csvFileName}</span>
            )}
          </div>

          {csvPreview && (
            <div className="space-y-3">
              {csvPreview.headerError ? (
                <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3 flex items-start gap-2 text-xs text-[#991B1B]">
                  <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                  <span>{csvPreview.headerError}</span>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#111b21]">
                      Preview: {csvPreview.rows.length} rows ({csvPreview.validRows.length} valid,{' '}
                      {csvPreview.errorCount} with errors)
                    </span>
                    {csvPreview.errorCount > 0 ? (
                      <span className="text-[#991B1B] font-medium">
                        Fix all row errors in the CSV before saving.
                      </span>
                    ) : (
                      <span className="text-[#008069] font-medium">
                        All rows passed validation — ready to save.
                      </span>
                    )}
                  </div>

                  <div className="border border-black/10 rounded-lg overflow-hidden">
                    <div className="overflow-x-auto max-h-72 overflow-y-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#FAFBFB] border-b border-black/8 text-[#54656f]">
                            <th className="py-2 px-3 font-semibold">Row</th>
                            <th className="py-2 px-3 font-semibold">Action</th>
                            <th className="py-2 px-3 font-semibold">Product &amp; Regional Names</th>
                            <th className="py-2 px-3 font-semibold">Unit</th>
                            <th className="py-2 px-3 font-semibold text-right">Price</th>
                            <th className="py-2 px-3 font-semibold text-right">Qty</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/6">
                          {csvPreview.rows.map((row) => {
                            const hasErr = row.errors.length > 0;
                            const regional = [row.raw.hindi, row.raw.kannada, row.raw.tamil]
                              .filter(Boolean)
                              .join(' · ');
                            return (
                              <tr
                                key={`csv-row-${row.rowNumber}`}
                                className={hasErr ? 'bg-[#FEF2F2]/70' : 'bg-white'}
                              >
                                <td className="py-2 px-3 font-mono text-[#54656f]">
                                  #{row.rowNumber}
                                </td>
                                <td className="py-2 px-3 whitespace-nowrap font-semibold">
                                  {hasErr ? (
                                    <span className="text-[#991B1B]">Error</span>
                                  ) : row.action === 'update' ? (
                                    <span className="text-amber-800">Update</span>
                                  ) : (
                                    <span className="text-[#008069]">Add new</span>
                                  )}
                                </td>
                                <td className="py-2 px-3 min-w-[180px]">
                                  <div className="font-medium text-[#111b21]">
                                    {row.raw.name || '(missing name)'}
                                  </div>
                                  {regional && (
                                    <div className="text-[11px] text-[#667781]">{regional}</div>
                                  )}
                                  {hasErr && (
                                    <div className="text-[11px] text-[#991B1B] mt-0.5 font-medium">
                                      {row.errors.join(' ')}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-3 font-mono text-[#111b21] whitespace-nowrap">
                                  {row.raw.unit || '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                  {row.parsed ? (
                                    row.existingItem && row.existingItem.priceRs !== row.parsed.price ? (
                                      <span>
                                        <span className="text-[#667781] line-through mr-1">
                                          Rs {row.existingItem.priceRs}
                                        </span>
                                        <span className="font-semibold text-[#111b21]">
                                          Rs {row.parsed.price}
                                        </span>
                                      </span>
                                    ) : (
                                      `Rs ${row.parsed.price}`
                                    )
                                  ) : (
                                    row.raw.price || '—'
                                  )}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                  {row.parsed ? (
                                    row.existingItem ? (
                                      <span>
                                        <span className="text-[#667781]">
                                          {formatStockQuantity(row.existingItem.quantity)} →{' '}
                                        </span>
                                        <span className="font-semibold text-[#111b21]">
                                          {formatStockQuantity(row.parsed.quantity)}
                                        </span>
                                      </span>
                                    ) : (
                                      formatStockQuantity(row.parsed.quantity)
                                    )
                                  ) : (
                                    row.raw.quantity || '—'
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {csvImportError && (
                    <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3 flex items-start gap-2 text-xs text-[#991B1B]">
                      <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                      <span>{csvImportError}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCsvPreview(null);
                        setCsvFileName(null);
                        setCsvImportError(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="px-3.5 py-2 min-h-[40px] rounded-lg border border-black/12 bg-white text-xs font-medium text-[#54656f] hover:bg-[#F5F6F6] cursor-pointer"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      disabled={
                        isImportingCsv ||
                        csvPreview.errorCount > 0 ||
                        csvPreview.validRows.length === 0
                      }
                      onClick={handleConfirmCsvImport}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {isImportingCsv ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Saving CSV...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Save {csvPreview.validRows.length} items to inventory</span>
                        </>
                      )}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Inventory Items List */}
      <div className="space-y-3">
        {inventory.map((item) => {
          const stockStatus = getStockStatus(item.quantity);
          const isEditingProduct = editingProductId === item.id;
          const isEditingPrice = editingPriceId === item.id;
          const isReceiving = receivingId === item.id;
          const isConfirmingDelete = confirmDeleteId === item.id;
          const aliases = formatMultilingualAliases(item);
          const err = rowError[item.id];

          return (
            <article
              key={item.id}
              className={`bg-white border rounded-xl p-4 shadow-2xs space-y-3 ${
                stockStatus === 'out'
                  ? 'border-[#FCA5A5]'
                  : stockStatus === 'low'
                    ? 'border-amber-300'
                    : 'border-black/10'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h4 className="text-[15px] font-semibold text-[#111b21]">{item.name}</h4>
                    <span className="text-xs font-mono text-[#54656f]">{item.unit}</span>
                    {stockStatus === 'out' && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#991B1B]">
                        <AlertCircle className="w-3.5 h-3.5 text-[#DC2626]" />
                        Out of stock
                      </span>
                    )}
                    {stockStatus === 'low' && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                        Low stock
                      </span>
                    )}
                  </div>
                  {aliases && <div className="text-xs text-[#667781]">{aliases}</div>}
                </div>

                <div className="flex items-center gap-5 shrink-0">
                  <div className="text-right">
                    <div className="text-[11px] text-[#667781]">Price</div>
                    <div className="text-sm font-bold font-mono text-[#111b21] tabular-nums">
                      {formatRsClient(item.priceRs)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-[#667781]">In Stock</div>
                    <div
                      className={`text-sm font-bold font-mono tabular-nums ${
                        stockStatus === 'out'
                          ? 'text-[#DC2626]'
                          : stockStatus === 'low'
                            ? 'text-amber-700'
                            : 'text-[#008069]'
                      }`}
                    >
                      {formatStockQuantity(item.quantity)}
                    </div>
                  </div>
                </div>
              </div>

              {err && (
                <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2 text-xs text-[#991B1B]">
                  {err}
                </div>
              )}

              {/* Inline Edit Price Panel */}
              {isEditingPrice && (
                <form
                  onSubmit={(e) => handleSavePrice(e, item)}
                  className="bg-[#F7F8FA] border border-black/8 rounded-lg p-3 flex flex-wrap items-end gap-2.5"
                >
                  <div className="flex-1 min-w-[140px]">
                    <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                      New Price (Rs per {item.unit})
                    </label>
                    <input
                      type="number"
                      min="0.5"
                      step="any"
                      value={priceDraft}
                      onChange={(e) => setPriceDraft(e.target.value)}
                      className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-sm font-mono tabular-nums text-[#111b21]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingPriceId(null)}
                    className="px-3 py-2 min-h-[38px] rounded-lg border border-black/12 bg-white text-xs font-medium text-[#54656f] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingPriceId === item.id}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {savingPriceId === item.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>Save Price</span>
                  </button>
                </form>
              )}

              {/* Inline Receive Stock Panel */}
              {isReceiving && (
                <form
                  onSubmit={(e) => handleConfirmReceive(e, item)}
                  className="bg-[#F7F8FA] border border-black/8 rounded-lg p-3 flex flex-wrap items-end gap-2.5"
                >
                  <div className="w-36">
                    <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                      Quantity Received
                    </label>
                    <input
                      type="number"
                      min="0.1"
                      step="any"
                      value={receiveDraft}
                      onChange={(e) => setReceiveDraft(e.target.value)}
                      placeholder="e.g. 10"
                      className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-sm font-mono tabular-nums text-[#111b21]"
                    />
                  </div>
                  <div className="flex-1 min-w-[160px]">
                    <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                      Optional note (admin log only)
                    </label>
                    <input
                      type="text"
                      value={receiveNote}
                      onChange={(e) => setReceiveNote(e.target.value)}
                      placeholder="e.g. Morning wholesale delivery"
                      className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-sm text-[#111b21]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setReceivingId(null)}
                    className="px-3 py-2 min-h-[38px] rounded-lg border border-black/12 bg-white text-xs font-medium text-[#54656f] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingReceiveId === item.id}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {savingReceiveId === item.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <PackagePlus className="w-3.5 h-3.5" />
                    )}
                    <span>Add Received Stock</span>
                  </button>
                </form>
              )}

              {/* Inline Edit Full Product Panel */}
              {isEditingProduct && (
                <form
                  onSubmit={(e) => handleSaveProductEdit(e, item)}
                  className="bg-[#F7F8FA] border border-black/8 rounded-lg p-3.5 space-y-3"
                >
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                        Name (English) *
                      </label>
                      <input
                        type="text"
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-sm text-[#111b21]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                        Hindi (हिन्दी)
                      </label>
                      <input
                        type="text"
                        value={editHindi}
                        onChange={(e) => setEditHindi(e.target.value)}
                        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-sm text-[#111b21]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                        Kannada (ಕನ್ನಡ)
                      </label>
                      <input
                        type="text"
                        value={editKannada}
                        onChange={(e) => setEditKannada(e.target.value)}
                        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-sm text-[#111b21]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                        Tamil (தமிழ்)
                      </label>
                      <input
                        type="text"
                        value={editTamil}
                        onChange={(e) => setEditTamil(e.target.value)}
                        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-sm text-[#111b21]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                        Unit *
                      </label>
                      <input
                        type="text"
                        required
                        value={editUnit}
                        onChange={(e) => setEditUnit(e.target.value)}
                        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-sm text-[#111b21]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                        Price (Rs) *
                      </label>
                      <input
                        type="number"
                        required
                        min="0.5"
                        step="any"
                        value={editPrice}
                        onChange={(e) => setEditPrice(e.target.value)}
                        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-sm font-mono tabular-nums text-[#111b21]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                        Stock Quantity *
                      </label>
                      <input
                        type="number"
                        required
                        min="0"
                        step="any"
                        value={editQty}
                        onChange={(e) => setEditQty(e.target.value)}
                        className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-sm font-mono tabular-nums text-[#111b21]"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingProductId(null)}
                      className="px-3 py-1.5 min-h-[36px] rounded-lg border border-black/12 bg-white text-xs font-medium text-[#54656f] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingProductId === item.id}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {savingProductId === item.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      <span>Save Product</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Row Actions */}
              {!isEditingProduct && !isEditingPrice && !isReceiving && (
                <div className="pt-2 border-t border-black/6 flex flex-wrap items-center justify-end gap-2">
                  {isConfirmingDelete ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-[#991B1B]">
                        Delete {item.name}?
                      </span>
                      <button
                        type="button"
                        disabled={deletingProductId === item.id}
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-3 py-1.5 min-h-[34px] rounded-lg border border-black/12 bg-white text-xs font-medium text-[#54656f] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={deletingProductId === item.id}
                        onClick={() => handleConfirmDeleteProduct(item)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                      >
                        {deletingProductId === item.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>Confirm Delete</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => beginEditProduct(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-black/12 bg-white hover:bg-[#F5F6F6] text-xs font-semibold text-[#111b21] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-[#54656f]" />
                        <span>Edit product</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingProductId(null);
                          setReceivingId(null);
                          setConfirmDeleteId(null);
                          setEditingPriceId(item.id);
                          setPriceDraft(String(item.priceRs));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-black/12 bg-white hover:bg-[#F5F6F6] text-xs font-semibold text-[#111b21] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-[#54656f]" />
                        <span>Edit price</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingProductId(null);
                          setEditingPriceId(null);
                          setConfirmDeleteId(null);
                          setReceivingId(item.id);
                          setReceiveDraft('10');
                          setReceiveNote('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-[#008069]/30 bg-[#E7F8F0]/60 hover:bg-[#E7F8F0] text-xs font-semibold text-[#008069] cursor-pointer"
                      >
                        <PackagePlus className="w-3.5 h-3.5" />
                        <span>Receive stock</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingProductId(null);
                          setEditingPriceId(null);
                          setReceivingId(null);
                          setConfirmDeleteId(item.id);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-[#FCA5A5] bg-white hover:bg-[#FEF2F2] text-xs font-semibold text-[#991B1B] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {/* Admin-Only Stock Audit Log */}
      <section className="pt-3 border-t border-black/10 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-[#008069]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[#111b21]">
                Admin-Only Stock Log
              </h3>
            </div>
            <p className="text-[11px] text-[#667781] mt-0.5">
              Records every stock and price change with old/new quantities, time, and staff member. Never shown to customers.
            </p>
          </div>
          <span className="text-xs text-[#667781] tabular-nums">
            {stockLog.length} {stockLog.length === 1 ? 'change' : 'changes'}
          </span>
        </div>

        {stockLog.length === 0 ? (
          <div className="bg-white border border-black/8 rounded-xl px-4 py-5 text-xs text-[#667781] text-center">
            No stock changes logged yet. Add a product, edit a price, receive stock, upload a CSV, or approve an order to see entries here.
          </div>
        ) : (
          <div className="bg-white border border-black/10 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-black/8 bg-[#FAFBFB] text-[#54656f]">
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Time</th>
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Item</th>
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Change</th>
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                      Old → New Qty
                    </th>
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                      Staff Member (Internal)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/6">
                  {stockLog.map((entry) => (
                    <tr key={entry.id} className="hover:bg-[#FAFBFB]">
                      <td className="py-2.5 px-3.5 font-mono text-[#54656f] tabular-nums whitespace-nowrap">
                        {entry.timestamp}
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <div className="font-semibold text-[#111b21]">{entry.itemName}</div>
                        <div className="text-[11px] text-[#667781] font-mono">{entry.unit}</div>
                      </td>
                      <td className="py-2.5 px-3.5 min-w-[160px]">
                        <div className="font-medium text-[#111b21]">{entry.action}</div>
                        {entry.note && (
                          <div className="text-[11px] text-[#667781]">{entry.note}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono tabular-nums whitespace-nowrap">
                        <span className="text-[#667781]">
                          {formatStockQuantity(entry.oldQuantity)}
                        </span>
                        <span className="mx-1 text-[#667781]">→</span>
                        <span className="font-semibold text-[#111b21]">
                          {formatStockQuantity(entry.newQuantity)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 font-medium text-[#111b21] whitespace-nowrap">
                        {entry.staffMember}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
