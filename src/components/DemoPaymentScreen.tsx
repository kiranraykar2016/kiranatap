import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { SHOP_NAME } from '../constants/shopData';
import type { CustomerOrderView } from '../types';

interface DemoPaymentScreenProps {
  order: CustomerOrderView;
  isConfirming: boolean;
  paymentError: string | null;
  demoLimitReached?: boolean;
  onConfirmDemoPayment: () => void;
  onBack: () => void;
}

function DemoUpiQrPlaceholder() {
  // Deterministic decorative UPI-style QR matrix (placeholder only, encodes no real payment URI)
  const cells: Array<{ x: number; y: number }> = [
    { x: 9, y: 2 }, { x: 11, y: 2 }, { x: 13, y: 2 },
    { x: 10, y: 4 }, { x: 12, y: 4 }, { x: 9, y: 5 }, { x: 13, y: 5 },
    { x: 10, y: 6 }, { x: 12, y: 6 },
    { x: 2, y: 9 }, { x: 4, y: 9 }, { x: 6, y: 9 }, { x: 9, y: 9 }, { x: 14, y: 9 }, { x: 16, y: 9 }, { x: 19, y: 9 },
    { x: 3, y: 10 }, { x: 5, y: 10 }, { x: 15, y: 10 }, { x: 18, y: 10 }, { x: 20, y: 10 },
    { x: 2, y: 11 }, { x: 6, y: 11 }, { x: 16, y: 11 }, { x: 19, y: 11 },
    { x: 4, y: 12 }, { x: 6, y: 12 }, { x: 15, y: 12 }, { x: 17, y: 12 }, { x: 20, y: 12 },
    { x: 2, y: 13 }, { x: 3, y: 13 }, { x: 5, y: 13 }, { x: 14, y: 13 }, { x: 18, y: 13 }, { x: 19, y: 13 },
    { x: 9, y: 15 }, { x: 11, y: 15 }, { x: 13, y: 15 }, { x: 15, y: 15 }, { x: 17, y: 15 }, { x: 20, y: 15 },
    { x: 10, y: 16 }, { x: 12, y: 16 }, { x: 16, y: 16 }, { x: 18, y: 16 },
    { x: 9, y: 17 }, { x: 11, y: 17 }, { x: 14, y: 17 }, { x: 17, y: 17 }, { x: 19, y: 17 },
    { x: 10, y: 18 }, { x: 13, y: 18 }, { x: 15, y: 18 }, { x: 18, y: 18 }, { x: 20, y: 18 },
    { x: 9, y: 19 }, { x: 12, y: 19 }, { x: 14, y: 19 }, { x: 16, y: 19 }, { x: 19, y: 19 },
    { x: 11, y: 20 }, { x: 13, y: 20 }, { x: 15, y: 20 }, { x: 18, y: 20 }, { x: 20, y: 20 },
  ];

  return (
    <div className="inline-flex flex-col items-center p-4 bg-white border border-black/12 rounded-2xl">
      <svg
        viewBox="0 0 230 230"
        className="w-44 h-44 sm:w-48 sm:h-48 text-[#111b21]"
        role="img"
        aria-label="Simulated UPI QR code placeholder for demo payment"
      >
        <rect x="0" y="0" width="230" height="230" fill="#ffffff" />
        {/* Top-left finder */}
        <rect x="10" y="10" width="70" height="70" rx="6" fill="none" stroke="currentColor" strokeWidth="10" />
        <rect x="30" y="30" width="30" height="30" rx="3" fill="currentColor" />
        {/* Top-right finder */}
        <rect x="150" y="10" width="70" height="70" rx="6" fill="none" stroke="currentColor" strokeWidth="10" />
        <rect x="170" y="30" width="30" height="30" rx="3" fill="currentColor" />
        {/* Bottom-left finder */}
        <rect x="10" y="150" width="70" height="70" rx="6" fill="none" stroke="currentColor" strokeWidth="10" />
        <rect x="30" y="170" width="30" height="30" rx="3" fill="currentColor" />

        {/* Matrix dots */}
        {cells.map((cell, idx) => (
          <rect
            key={idx}
            x={cell.x * 10}
            y={cell.y * 10}
            width="8"
            height="8"
            rx="1.5"
            fill="currentColor"
          />
        ))}

        {/* Center DEMO label */}
        <rect x="83" y="96" width="64" height="38" rx="6" fill="#008069" />
        <text
          x="115"
          y="113"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="11"
          fontWeight="700"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          DEMO
        </text>
        <text
          x="115"
          y="126"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="9"
          fontWeight="600"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          UPI QR
        </text>
      </svg>
      <div className="mt-2.5 text-xs font-medium text-[#54656f]">
        UPI-style QR placeholder · Non-scannable demo
      </div>
    </div>
  );
}

export function DemoPaymentScreen({
  order,
  isConfirming,
  paymentError,
  demoLimitReached = false,
  onConfirmDemoPayment,
  onBack,
}: DemoPaymentScreenProps) {
  const isPaid = order.paymentStatus === 'paid';

  return (
    <div className="flex flex-col h-full min-h-0 w-full min-w-0 overflow-hidden bg-[#F7F8FA]">
      {/* Top Header */}
      <div className="bg-[#008069] text-white px-4 py-3 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            disabled={isConfirming}
            aria-label="Back to chat"
            className="min-h-[40px] min-w-[40px] -ml-1 rounded-full hover:bg-white/15 flex items-center justify-center transition-colors shrink-0 disabled:opacity-50 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold leading-tight truncate">
              Pay Order · {order.id}
            </h2>
            <p className="text-xs text-white/85 truncate">{SHOP_NAME}</p>
          </div>
        </div>
      </div>

      {/* Prominent Demo Banner */}
      <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 flex items-center justify-center gap-2 text-xs sm:text-sm font-semibold text-amber-900 shrink-0">
        <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
        <span>DEMO PAYMENT - no real money</span>
      </div>

      {/* Scrollable Simulated Payment Card */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-md mx-auto bg-white border border-black/10 rounded-2xl p-5 sm:p-6 text-center space-y-5">
          <div className="space-y-1">
            <div className="text-xs font-semibold tracking-wide text-amber-800">
              DEMO PAYMENT - no real money
            </div>
            <div className="text-sm text-[#54656f]">
              {SHOP_NAME} · {order.id}
            </div>
            <div className="text-3xl font-bold font-mono text-[#111b21] tabular-nums pt-1">
              {order.formattedTotal}
            </div>
            <div className="text-xs text-[#667781] tabular-nums">
              {order.items.length} {order.items.length === 1 ? 'item' : 'items'} · Customer
              language: {order.language}
            </div>
          </div>

          <div className="flex justify-center">
            <DemoUpiQrPlaceholder />
          </div>

          <p className="text-xs text-[#54656f] leading-relaxed">
            This is a simulated payment screen for demonstration only. No card, bank, or UPI
            details are collected or charged.
          </p>

          {paymentError && (
            <div className="text-left bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3 flex items-start gap-2 text-xs text-[#991B1B]">
              <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-semibold mb-0.5">Receipt Translation Error</div>
                <div className="font-mono break-words">{paymentError}</div>
              </div>
            </div>
          )}

          {isPaid ? (
            <div className="bg-[#E7F8F0] border border-[#008069]/20 rounded-xl p-3.5 text-sm font-semibold text-[#008069] flex items-center justify-center gap-2">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>Order already marked as Paid ({order.paidAt})</span>
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={isConfirming || demoLimitReached}
                onClick={onConfirmDemoPayment}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#008069] hover:bg-[#006c58] active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {isConfirming ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Confirming &amp; Translating Receipt...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Confirm demo payment</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={isConfirming}
                onClick={onBack}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-black/12 bg-white hover:bg-[#F5F6F6] text-sm font-medium text-[#54656f] transition-colors disabled:opacity-50 cursor-pointer"
              >
                Back to chat
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
