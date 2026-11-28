import { Loader2, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import {
  SAMPLE_PROMPTS,
  SHOP_NAME,
  formatMultilingualAliases,
  formatRsClient,
} from '../constants/shopData';
import type { ShopCatalogItem } from '../types';
import { ShopAvatar } from './ShopAvatar';

interface PriceListPanelProps {
  items: ShopCatalogItem[];
  cart: Record<string, number>;
  onIncrementCart: (itemId: string) => void;
  onDecrementCart: (itemId: string) => void;
  onClearCart: () => void;
  onSubmitCartOrder: () => Promise<void>;
  isSubmittingCart?: boolean;
  onSelectPrompt: (text: string) => void;
  disabled?: boolean;
  onCloseMobile?: () => void;
}

export function PriceListPanel({
  items,
  cart,
  onIncrementCart,
  onDecrementCart,
  onClearCart,
  onSubmitCartOrder,
  isSubmittingCart = false,
  onSelectPrompt,
  disabled = false,
  onCloseMobile,
}: PriceListPanelProps) {
  const cartEntries = items
    .map((item) => ({ item, qty: cart[item.id] || 0 }))
    .filter((entry) => entry.qty > 0);

  const totalUnits = cartEntries.reduce((sum, entry) => sum + entry.qty, 0);
  const totalRs =
    Math.round(
      cartEntries.reduce((sum, entry) => sum + entry.item.priceRs * entry.qty, 0) * 100
    ) / 100;

  return (
    <div className="flex flex-col h-full bg-white min-w-0">
      <div className="p-4 border-b border-black/8 flex items-center gap-3 shrink-0">
        <ShopAvatar sizeClass="w-11 h-11" />
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-[#111b21] truncate">{SHOP_NAME}</h2>
          <p className="text-xs text-[#667781] truncate">
            In-stock items · Hindi, ಕನ್ನಡ, தமிழ், English
          </p>
        </div>
      </div>

      {/* Scrollable In-Stock List + Quick Prompts */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="p-4 border-b border-black/8">
          <div className="flex items-baseline justify-between mb-2.5">
            <h3 className="text-xs font-semibold tracking-wide text-[#008069]">
              Available Now
            </h3>
            <span className="text-xs text-[#667781] tabular-nums">
              {items.length} {items.length === 1 ? 'item' : 'items'} in stock
            </span>
          </div>

          {items.length === 0 ? (
            <div className="border border-black/8 rounded-xl px-4 py-6 text-center text-xs text-[#667781] bg-[#FAFBFB]">
              No items currently available in stock. Please check with the shop counter or ask in chat.
            </div>
          ) : (
            <div className="border border-black/8 rounded-xl divide-y divide-black/6 bg-[#FAFBFB]">
              {items.map((item) => {
                const aliases = formatMultilingualAliases(item);
                const inCartQty = cart[item.id] || 0;

                return (
                  <div
                    key={item.id}
                    className={`px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors ${
                      inCartQty > 0 ? 'bg-[#F0FAF7]' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-[#111b21] flex flex-wrap items-baseline gap-1.5">
                        <span className="truncate">{item.name}</span>
                        <span className="text-xs font-normal text-[#667781] whitespace-nowrap">
                          {item.unit}
                        </span>
                      </div>
                      {aliases && (
                        <div className="text-xs text-[#667781] truncate">{aliases}</div>
                      )}
                      <div className="flex items-center gap-2 mt-0.5 tabular-nums">
                        <span className="text-xs font-semibold text-[#111b21] font-mono">
                          {formatRsClient(item.priceRs)}
                        </span>
                        {item.lowStock && (
                          <>
                            <span className="text-black/20" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-[11px] font-semibold text-amber-700">
                              Low stock
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* One-Tap Add to Order / - Qty + Stepper */}
                    <div className="shrink-0">
                      {inCartQty === 0 ? (
                        <button
                          type="button"
                          disabled={isSubmittingCart}
                          onClick={() => onIncrementCart(item.id)}
                          aria-label={`Add ${item.name} to order`}
                          className="inline-flex items-center justify-center gap-1 px-2.5 min-h-[36px] rounded-lg border border-[#008069] bg-white hover:bg-[#008069] text-[#008069] hover:text-white active:scale-[0.97] text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Add to order</span>
                        </button>
                      ) : (
                        <div
                          className="inline-flex items-center rounded-lg bg-[#008069] text-white overflow-hidden shadow-2xs"
                          aria-label={`${item.name} quantity in order`}
                        >
                          <button
                            type="button"
                            disabled={isSubmittingCart}
                            onClick={() => onDecrementCart(item.id)}
                            aria-label={`Remove one ${item.name}`}
                            className="min-w-[34px] min-h-[36px] flex items-center justify-center hover:bg-[#006B58] active:bg-[#005949] transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <span className="min-w-[24px] text-center text-xs font-bold font-mono tabular-nums select-none">
                            {inCartQty}
                          </span>
                          <button
                            type="button"
                            disabled={isSubmittingCart}
                            onClick={() => onIncrementCart(item.id)}
                            aria-label={`Add one more ${item.name}`}
                            className="min-w-[34px] min-h-[36px] flex items-center justify-center hover:bg-[#006B58] active:bg-[#005949] transition-colors disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="p-4">
          <h3 className="text-xs font-semibold tracking-wide text-[#54656f] mb-2.5">
            Or Try Voice / Chat Prompts
          </h3>
          <div className="space-y-2">
            {SAMPLE_PROMPTS.map((sample) => (
              <button
                key={sample.id}
                type="button"
                disabled={disabled}
                onClick={() => {
                  onSelectPrompt(sample.text);
                  onCloseMobile?.();
                }}
                className="w-full text-left px-3 py-2.5 rounded-lg border border-black/8 bg-white hover:bg-[#F5F6F6] active:bg-[#E9EDEF] transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <div className="text-[11px] font-medium text-[#008069] mb-0.5">
                  {sample.label}
                </div>
                <div className="text-sm text-[#111b21] leading-snug">{sample.text}</div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Sticky Quick Order Summary Bar */}
      {totalUnits > 0 && (
        <div className="p-3 border-t border-black/10 bg-[#F0FAF7] shrink-0 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#111b21] inline-flex items-center gap-1.5 tabular-nums">
              <ShoppingBag className="w-3.5 h-3.5 text-[#008069]" aria-hidden="true" />
              <span>
                {totalUnits} {totalUnits === 1 ? 'item' : 'items'} selected
              </span>
            </span>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-[#008069] font-mono tabular-nums">
                {formatRsClient(totalRs)}
              </span>
              <button
                type="button"
                onClick={onClearCart}
                disabled={isSubmittingCart}
                aria-label="Clear selected items"
                className="p-1.5 rounded-md text-[#54656f] hover:text-[#DC2626] hover:bg-white/80 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={isSubmittingCart}
            onClick={async () => {
              await onSubmitCartOrder();
              onCloseMobile?.();
            }}
            className="w-full min-h-[42px] px-4 rounded-xl bg-[#008069] hover:bg-[#006B58] active:scale-[0.98] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-60 cursor-pointer"
          >
            {isSubmittingCart ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Submitting Order...</span>
              </>
            ) : (
              <span>Submit Order · {formatRsClient(totalRs)}</span>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
