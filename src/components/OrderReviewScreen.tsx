import { FormEvent, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Loader2,
  Minus,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import {
  SHOP_NAME,
  formatRsClient,
  previewLineTotalClient,
} from '../constants/shopData';
import type { CustomerOrderView, ShopCatalogItem } from '../types';

export interface CustomerEditableItem {
  name: string;
  quantity: number;
  unit: string;
}

interface OrderReviewScreenProps {
  order: CustomerOrderView;
  catalog: ShopCatalogItem[];
  onBack: () => void;
  onProceedToPay?: () => void;
  onUpdatePendingOrder?: (
    orderId: string,
    items: CustomerEditableItem[]
  ) => Promise<{ ok: boolean; error?: string }>;
}

function normalizeEditableUnit(catalog: ShopCatalogItem[], name: string, unit: string): string {
  const cleaned = unit.trim();
  if (cleaned.startsWith('pack')) return 'pack';
  const item = catalog.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
  if (!item) return cleaned || 'pack';
  if (item.kind === 'volume') {
    return ['ml', 'L', 'pack'].includes(cleaned) ? cleaned : 'pack';
  }
  if (item.kind === 'weight') {
    return ['g', 'kg', 'pack'].includes(cleaned) ? cleaned : 'pack';
  }
  return 'pack';
}

function getAllowedUnits(catalog: ShopCatalogItem[], name: string): string[] {
  const item = catalog.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
  if (!item) return ['pack', 'kg', 'g'];
  if (item.kind === 'volume') return ['pack', 'L', 'ml'];
  if (item.kind === 'weight') return ['pack', 'kg', 'g'];
  return ['pack'];
}

function getStepForUnit(unit: string): number {
  if (unit === 'g' || unit === 'ml') return 100;
  if (unit === 'kg' || unit === 'L') return 0.5;
  return 1;
}

export function OrderReviewScreen({
  order,
  catalog,
  onBack,
  onProceedToPay,
  onUpdatePendingOrder,
}: OrderReviewScreenProps) {
  const isPaid = order.paymentStatus === 'paid';
  const isPending = order.status === 'pending';

  const [draftItems, setDraftItems] = useState<CustomerEditableItem[]>(() =>
    order.items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unit: normalizeEditableUnit(catalog, item.name, item.unit),
    }))
  );
  const [selectedAddItemId, setSelectedAddItemId] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  useEffect(() => {
    setDraftItems(
      order.items.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unit: normalizeEditableUnit(catalog, item.name, item.unit),
      }))
    );
    setSaveError(null);
    setSaveSuccess(null);
  }, [order.id, order.status]);

  const livePreviewTotal = draftItems.reduce(
    (sum, item) => sum + previewLineTotalClient(catalog, item.name, item.quantity, item.unit),
    0
  );

  const handleStepQty = (idx: number, deltaSign: 1 | -1) => {
    setSaveError(null);
    setSaveSuccess(null);
    setDraftItems((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const step = getStepForUnit(row.unit);
        const minQty = row.unit === 'g' || row.unit === 'ml' ? 50 : row.unit === 'kg' || row.unit === 'L' ? 0.25 : 1;
        const next = Math.max(minQty, Math.round((row.quantity + deltaSign * step) * 100) / 100);
        return { ...row, quantity: next };
      })
    );
  };

  const handleAddCatalogItem = () => {
    const found = catalog.find((c) => c.id === selectedAddItemId);
    if (!found) return;
    setSaveError(null);
    setSaveSuccess(null);
    setDraftItems((prev) => [
      ...prev,
      {
        name: found.name,
        quantity: 1,
        unit: 'pack',
      },
    ]);
    setSelectedAddItemId('');
  };

  const handleSavePending = async (e: FormEvent) => {
    e.preventDefault();
    if (!isPending || !onUpdatePendingOrder || draftItems.length === 0 || isSaving) return;
    setSaveError(null);
    setSaveSuccess(null);

    const invalid = draftItems.some((i) => !Number.isFinite(i.quantity) || i.quantity <= 0);
    if (invalid) {
      setSaveError('Every item must have a quantity greater than 0.');
      return;
    }

    setIsSaving(true);
    try {
      const res = await onUpdatePendingOrder(order.id, draftItems);
      if (!res.ok) {
        setSaveError(res.error || 'Could not update your pending order.');
        return;
      }
      setSaveSuccess('Pending order updated.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 w-full min-w-0 overflow-hidden bg-[#F7F8FA]">
      {/* Top Header */}
      <div className="bg-[#008069] text-white px-4 py-3 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to chat"
            className="min-h-[40px] min-w-[40px] -ml-1 rounded-full hover:bg-white/15 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold leading-tight truncate">
              {isPending ? `Edit Pending Order · ${order.id}` : `Review Order · ${order.id}`}
            </h2>
            <p className="text-xs text-white/85 truncate">{SHOP_NAME}</p>
          </div>
        </div>

        <span className="text-xs font-medium text-white/95 whitespace-nowrap shrink-0">
          {isPaid ? 'Paid' : isPending ? 'Pending' : 'Approved'}
        </span>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        {isPending && onUpdatePendingOrder ? (
          <form
            id="pending-order-edit-form"
            onSubmit={handleSavePending}
            className="max-w-xl mx-auto bg-white border border-black/10 rounded-xl overflow-hidden"
          >
            <div className="px-4 sm:px-5 py-3.5 border-b border-black/8 flex flex-wrap items-center justify-between gap-2 text-xs text-[#54656f]">
              <span className="font-medium text-amber-800">
                Waiting for shop confirmation — you can adjust quantities now
              </span>
              <span className="tabular-nums">
                {order.language} · {order.createdAt}
              </span>
            </div>

            {/* Editable Line Items */}
            <div className="divide-y divide-black/8">
              {draftItems.map((item, idx) => {
                const allowedUnits = getAllowedUnits(catalog, item.name);
                const catItem = catalog.find(
                  (c) => c.name.toLowerCase() === item.name.toLowerCase()
                );
                const previewLine = previewLineTotalClient(
                  catalog,
                  item.name,
                  item.quantity,
                  item.unit
                );

                return (
                  <div
                    key={`${order.id}-edit-${idx}`}
                    className="px-4 sm:px-5 py-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#111b21] flex flex-wrap items-baseline gap-1.5">
                          <span>{item.name}</span>
                          {catItem && (
                            <span className="text-xs font-normal text-[#667781] font-mono tabular-nums">
                              ({formatRsClient(catItem.priceRs)} / {catItem.unit})
                            </span>
                          )}
                          {catItem?.lowStock && (
                            <span className="text-[11px] font-semibold text-amber-700">
                              · Low stock
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-bold font-mono text-[#111b21] tabular-nums">
                          {formatRsClient(previewLine)}
                        </span>
                        {draftItems.length > 1 && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() =>
                              setDraftItems((prev) => prev.filter((_, rIdx) => rIdx !== idx))
                            }
                            aria-label={`Remove ${item.name}`}
                            className="min-w-[34px] min-h-[34px] rounded-lg text-[#991B1B] hover:bg-[#FEF2F2] flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center rounded-lg border border-black/15 bg-white overflow-hidden">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => handleStepQty(idx, -1)}
                          aria-label={`Decrease quantity for ${item.name}`}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center text-[#111b21] hover:bg-[#F5F6F6] cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min="0.05"
                          step="any"
                          disabled={isSaving}
                          value={item.quantity}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setSaveError(null);
                            setSaveSuccess(null);
                            setDraftItems((prev) =>
                              prev.map((row, rIdx) =>
                                rIdx === idx
                                  ? { ...row, quantity: Number.isFinite(val) ? val : 0 }
                                  : row
                              )
                            );
                          }}
                          aria-label={`Quantity for ${item.name}`}
                          className="w-20 text-center text-sm font-mono font-semibold text-[#111b21] border-x border-black/10 py-1.5 tabular-nums focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => handleStepQty(idx, 1)}
                          aria-label={`Increase quantity for ${item.name}`}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center text-[#111b21] hover:bg-[#F5F6F6] cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <select
                        value={item.unit}
                        disabled={isSaving}
                        onChange={(e) => {
                          const nextUnit = e.target.value;
                          setSaveError(null);
                          setSaveSuccess(null);
                          setDraftItems((prev) =>
                            prev.map((row, rIdx) =>
                              rIdx === idx ? { ...row, unit: nextUnit } : row
                            )
                          );
                        }}
                        aria-label={`Unit for ${item.name}`}
                        className="rounded-lg border border-black/15 bg-white px-2.5 min-h-[38px] text-xs font-medium text-[#111b21]"
                      >
                        {allowedUnits.map((u) => (
                          <option key={u} value={u}>
                            {u === 'pack' && catItem ? `pack (${catItem.unit})` : u}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Add another in-stock item */}
            {catalog.length > 0 && (
              <div className="px-4 sm:px-5 py-3 bg-[#FAFBFB] border-t border-black/8 flex flex-wrap items-center gap-2">
                <select
                  value={selectedAddItemId}
                  onChange={(e) => setSelectedAddItemId(e.target.value)}
                  aria-label="Add another in-stock item"
                  className="flex-1 min-w-[180px] rounded-lg border border-black/15 bg-white px-3 min-h-[38px] text-xs text-[#111b21]"
                >
                  <option value="">+ Add another in-stock item...</option>
                  {catalog.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.unit} · {formatRsClient(c.priceRs)}
                      {c.lowStock ? ' · Low stock' : ''})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedAddItemId || isSaving}
                  onClick={handleAddCatalogItem}
                  className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-lg border border-[#008069] bg-white hover:bg-[#008069] text-[#008069] hover:text-white text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            )}

            {/* Inline Status / Error */}
            {saveError && (
              <div className="mx-4 sm:mx-5 my-3 bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3 flex items-start gap-2 text-xs text-[#991B1B]">
                <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                <span>{saveError}</span>
              </div>
            )}

            {saveSuccess && (
              <div className="mx-4 sm:mx-5 my-3 bg-[#E7F8F0] border border-[#008069]/25 rounded-lg p-3 flex items-center gap-2 text-xs font-medium text-[#008069]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{saveSuccess}</span>
              </div>
            )}

            {/* Total Footer */}
            <div className="px-4 sm:px-5 py-4 bg-[#FAFBFB] border-t border-black/10 flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-[#111b21]">Estimated Total</div>
                <div className="text-xs text-[#667781]">Recalculated from live shop prices</div>
              </div>
              <div className="text-xl font-bold font-mono text-[#008069] tabular-nums">
                {formatRsClient(livePreviewTotal)}
              </div>
            </div>
          </form>
        ) : (
          <div className="max-w-xl mx-auto bg-white border border-black/10 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-black/8 flex flex-wrap items-center justify-between gap-2 text-xs text-[#54656f]">
              <span className="font-medium text-[#111b21]">Confirmed by the shop</span>
              <span className="tabular-nums">
                {order.language} · {order.decidedAt || order.createdAt}
              </span>
            </div>

            {/* Confirmed Read-Only Line Items */}
            <div className="divide-y divide-black/8">
              {order.items.map((item, idx) => {
                const unitLabel = item.unit.startsWith('pack')
                  ? `${item.quantity} ${item.unit}`
                  : `${item.quantity}${item.unit}`;
                const formula =
                  item.unitConversionNote ||
                  `${unitLabel} × Rs ${item.catalogPriceRs} / ${item.catalogPack}`;

                return (
                  <div
                    key={`${order.id}-rev-${idx}`}
                    className="px-4 sm:px-5 py-3.5 flex items-start justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-semibold text-[#111b21]">
                        {item.localizedName}
                      </div>
                      <div className="text-xs text-[#54656f]">
                        Quantity: <span className="font-medium text-[#111b21]">{unitLabel}</span> ·
                        List rate:{' '}
                        <span className="font-mono tabular-nums">
                          Rs {item.catalogPriceRs} / {item.catalogPack}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-[#667781] tabular-nums">
                        Calculation: {formula} = {item.formattedLineTotal}
                      </div>
                    </div>
                    <div className="text-sm font-bold font-mono text-[#111b21] tabular-nums whitespace-nowrap shrink-0">
                      {item.formattedLineTotal}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Total Footer */}
            <div className="px-4 sm:px-5 py-4 bg-[#FAFBFB] border-t border-black/10 flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-[#111b21]">Total Amount</div>
                <div className="text-xs text-[#667781]">Calculated from shop price list</div>
              </div>
              <div className="text-xl font-bold font-mono text-[#008069] tabular-nums">
                {order.formattedTotal}
              </div>
            </div>

            {isPaid && (
              <div className="px-4 sm:px-5 py-3 bg-[#E7F8F0] border-t border-[#008069]/15 flex items-center gap-2 text-xs font-semibold text-[#008069]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Paid (Demo) · Receipt {order.receiptId} · {order.paidAt}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Action Bar */}
      <div className="bg-white border-t border-black/8 px-4 sm:px-6 py-3 shrink-0">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg border border-black/15 bg-white hover:bg-[#F5F6F6] text-sm font-medium text-[#111b21] transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>

          {isPending && onUpdatePendingOrder ? (
            <button
              type="submit"
              form="pending-order-edit-form"
              disabled={isSaving || draftItems.length === 0}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-sm font-semibold transition-colors disabled:opacity-55 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>Save Changes</span>
                </>
              )}
            </button>
          ) : (
            !isPaid &&
            onProceedToPay && (
              <button
                type="button"
                onClick={onProceedToPay}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                <CreditCard className="w-4 h-4" />
                <span>Pay now</span>
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}
