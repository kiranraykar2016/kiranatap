import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  Edit3,
  FileText,
  List,
  Loader2,
  Mic,
  Receipt,
  RotateCcw,
  Send,
  ShoppingBag,
  Trash2,
  XCircle,
} from 'lucide-react';
import { SAMPLE_PROMPTS, SHOP_NAME } from '../constants/shopData';
import type { ChatMessage, CustomerOrderView, OwnerTicket } from '../types';
import { ShopAvatar } from './ShopAvatar';
import { VoiceBubblePlayer } from './VoiceBubblePlayer';

const MAX_RECORDING_SECONDS = 15;

interface ChatViewProps {
  messages: ChatMessage[];
  tickets: OwnerTicket[];
  customerOrders: CustomerOrderView[];
  inputValue: string;
  onInputChange: (val: string) => void;
  onSendMessage: (text: string) => void;
  onSendVoiceNote: (
    audioBase64: string,
    mimeType: string,
    audioUrl: string,
    durationSec: number
  ) => void;
  isSending: boolean;
  demoLimitReached?: boolean;
  onReviewOrder: (orderId: string) => void;
  onPayOrder: (orderId: string) => void;
  onOpenPriceSheet: () => void;
  cartItemCount: number;
  cartTotalFormatted: string;
  cartItemsPreview: string;
  onSubmitCartOrder: () => Promise<void>;
  onClearCart: () => void;
  isSubmittingCart?: boolean;
}

function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Failed to encode recorded audio as base64.'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio blob.'));
    reader.readAsDataURL(blob);
  });
}

function formatTimer(seconds: number): string {
  const clamped = Math.min(MAX_RECORDING_SECONDS, Math.max(0, seconds));
  return `0:${clamped.toString().padStart(2, '0')}`;
}

export function ChatView({
  messages,
  tickets,
  customerOrders,
  inputValue,
  onInputChange,
  onSendMessage,
  onSendVoiceNote,
  isSending,
  demoLimitReached = false,
  onReviewOrder,
  onPayOrder,
  onOpenPriceSheet,
  cartItemCount,
  cartTotalFormatted,
  cartItemsPreview,
  onSubmitCartOrder,
  onClearCart,
  isSubmittingCart = false,
}: ChatViewProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const cancelledRef = useRef<boolean>(false);

  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        cancelledRef.current = true;
        recorderRef.current.stop();
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const stopTracksAndTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setIsRecording(false);
  };

  const stopAndSendRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    cancelledRef.current = false;
    recorder.stop();
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      stopTracksAndTimer();
    }
  };

  const startRecording = async () => {
    if (isSending || isRecording) return;
    setMicError(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setMicError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;

      const preferredMime = pickSupportedAudioMimeType();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        const wasCancelled = cancelledRef.current;
        const durationSec = Math.max(
          1,
          Math.min(MAX_RECORDING_SECONDS, Math.round((Date.now() - startedAtRef.current) / 1000))
        );
        const recordedMime = recorder.mimeType || preferredMime || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: recordedMime });

        stopTracksAndTimer();
        recorderRef.current = null;
        chunksRef.current = [];

        if (wasCancelled || blob.size === 0) {
          return;
        }

        try {
          const base64Audio = await blobToBase64(blob);
          const audioUrl = URL.createObjectURL(blob);
          onSendVoiceNote(base64Audio, recordedMime, audioUrl, durationSec);
        } catch (err) {
          setMicError(
            err instanceof Error ? err.message : 'Unable to process recorded audio.'
          );
        }
      };

      startedAtRef.current = Date.now();
      setElapsedSeconds(0);
      setIsRecording(true);
      recorder.start(250);

      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setElapsedSeconds(secs);
        if (secs >= MAX_RECORDING_SECONDS) {
          stopAndSendRecording();
        }
      }, 200);
    } catch (err) {
      stopTracksAndTimer();
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Microphone access was denied or unavailable.';
      setMicError(message);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!inputValue.trim() || isSending) return;
    onSendMessage(inputValue.trim());
  };

  const getTicketForMessage = (ticketId?: string) => {
    if (!ticketId) return undefined;
    return tickets.find((t) => t.id === ticketId);
  };

  const getOrderForMessage = (orderId?: string) => {
    if (!orderId) return undefined;
    return customerOrders.find((o) => o.id === orderId);
  };

  const latestOrder = customerOrders[0] ?? null;

  return (
    <div className="flex flex-col h-full min-h-0 w-full min-w-0 overflow-hidden">
      {/* Compact Shop Header */}
      <div className="w-full min-w-0 bg-[#008069] text-white px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          <ShopAvatar sizeClass="w-10 h-10" />
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-semibold leading-tight truncate">
              {SHOP_NAME}
            </div>
            <div className="text-xs text-white/85 truncate">
              Tap items or chat in Hindi, ಕನ್ನಡ, தமிழ், English
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenPriceSheet}
          className="lg:hidden inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors tabular-nums cursor-pointer"
        >
          {cartItemCount > 0 ? (
            <ShoppingBag className="w-4 h-4" aria-hidden="true" />
          ) : (
            <List className="w-4 h-4" aria-hidden="true" />
          )}
          <span>{cartItemCount > 0 ? `Items (${cartItemCount})` : 'Price List'}</span>
        </button>
      </div>

      {/* Big Pickup Token Display (highlighted as soon as an order is submitted or approved) */}
      {latestOrder && (
        <div
          aria-live="polite"
          className={`w-full min-w-0 px-3 sm:px-5 py-3 border-b shrink-0 ${
            latestOrder.status === 'rejected'
              ? 'bg-[#FEF2F2] border-[#FECACA]'
              : latestOrder.status === 'pending'
                ? 'bg-[#FFFBEB] border-[#FDE68A]'
                : 'bg-[#E7F8F0] border-[#008069]/25'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`px-3 py-1.5 rounded-xl border-2 shrink-0 ${
                  latestOrder.status === 'rejected'
                    ? 'bg-white border-[#DC2626] text-[#991B1B]'
                    : latestOrder.status === 'pending'
                      ? 'bg-white border-[#D97706] text-[#92400E]'
                      : 'bg-[#008069] border-[#008069] text-white'
                }`}
              >
                <div className="text-[10px] font-semibold leading-none opacity-85 mb-0.5">
                  Pickup Token
                </div>
                <div className="text-xl sm:text-2xl font-extrabold font-mono tracking-tight tabular-nums leading-tight">
                  {latestOrder.id}
                </div>
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#111b21]">
                  {latestOrder.status === 'rejected' ? (
                    <>
                      <XCircle className="w-4 h-4 text-[#DC2626] shrink-0" aria-hidden="true" />
                      <span className="truncate">Order declined by shop</span>
                    </>
                  ) : latestOrder.status === 'pending' ? (
                    <>
                      <Clock className="w-4 h-4 text-[#B45309] shrink-0" aria-hidden="true" />
                      <span className="truncate">Waiting for counter approval</span>
                    </>
                  ) : latestOrder.paymentStatus === 'paid' ? (
                    <>
                      <Receipt className="w-4 h-4 text-[#008069] shrink-0" aria-hidden="true" />
                      <span className="truncate">Paid · Ready for pickup</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[#008069] shrink-0" aria-hidden="true" />
                      <span className="truncate">Order confirmed by shop</span>
                    </>
                  )}
                </div>
                <div className="text-xs text-[#54656f] tabular-nums mt-0.5 truncate">
                  <span className="font-mono font-semibold text-[#111b21]">
                    {latestOrder.formattedTotal}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span>Show this number at counter</span>
                  {customerOrders.length > 1 && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>Latest of {customerOrders.length}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {latestOrder.status === 'pending' && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onReviewOrder(latestOrder.id)}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-amber-600/35 bg-white hover:bg-amber-50 text-xs font-semibold text-amber-900 whitespace-nowrap transition-colors cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Edit quantities</span>
                </button>
              </div>
            )}

            {(latestOrder.status === 'approved' || latestOrder.status === 'edited_approved') &&
              latestOrder.paymentStatus !== 'paid' && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onReviewOrder(latestOrder.id)}
                    className="px-3 min-h-[38px] rounded-lg border border-[#008069]/35 bg-white hover:bg-[#F5FBF8] text-xs font-semibold text-[#008069] whitespace-nowrap transition-colors cursor-pointer"
                  >
                    Review
                  </button>
                  <button
                    type="button"
                    onClick={() => onPayOrder(latestOrder.id)}
                    className="px-3.5 min-h-[38px] rounded-lg bg-[#008069] hover:bg-[#006B58] text-xs font-semibold text-white whitespace-nowrap transition-colors cursor-pointer"
                  >
                    Pay now
                  </button>
                </div>
              )}
          </div>
        </div>
      )}

      {/* Scrollable Chat Feed */}
      <div className="flex-1 min-w-0 w-full overflow-y-auto overflow-x-hidden chat-wallpaper px-3 sm:px-6 py-4 space-y-3">
        <div className="flex justify-center mb-2 w-full min-w-0">
          <div className="bg-white/90 border border-black/6 rounded-lg px-3.5 py-1.5 text-xs text-[#54656f] text-center max-w-full sm:max-w-md shadow-2xs break-words">
            Tap items from the Price List, or type/record a voice note (max 15s) to place your order. All orders are confirmed at the shop counter.
          </div>
        </div>

        {messages.map((msg) => {
          if (msg.sender === 'customer') {
            if (msg.audioUrl) {
              return (
                <div key={msg.id} className="flex flex-col items-end w-full min-w-0">
                  <div className="max-w-[90%] sm:max-w-[72%] min-w-0 bg-[#D9FDD3] text-[#111b21] rounded-xl rounded-tr-xs px-3.5 py-2.5 shadow-xs border border-black/5">
                    <VoiceBubblePlayer
                      src={msg.audioUrl}
                      durationSec={msg.audioDurationSec}
                    />
                    <div className="flex items-center justify-end gap-1 mt-1.5 text-[11px] text-[#54656f] tabular-nums">
                      <span>{msg.timestamp}</span>
                      <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb]" aria-hidden="true" />
                    </div>
                  </div>

                  {(msg.isTranscribing || msg.heard) && (
                    <div className="mt-1 px-2.5 py-1.5 bg-white/95 border border-black/8 rounded-lg text-xs text-[#111b21] max-w-[85%] sm:max-w-[72%] shadow-2xs">
                      <span className="font-semibold text-[#008069]">Heard:</span>{' '}
                      <span className={msg.isTranscribing ? 'text-[#54656f]' : 'text-[#111b21]'}>
                        {msg.isTranscribing ? 'Listening to voice note...' : msg.heard}
                      </span>
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex justify-end w-full min-w-0">
                <div className="max-w-[88%] sm:max-w-[72%] min-w-0 bg-[#D9FDD3] text-[#111b21] rounded-xl rounded-tr-xs px-3.5 py-2 shadow-xs border border-black/5">
                  <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                    {msg.text}
                  </p>
                  <div className="flex items-center justify-end gap-1 mt-1 text-[11px] text-[#54656f] tabular-nums">
                    <span>{msg.timestamp}</span>
                    <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb]" aria-hidden="true" />
                  </div>
                </div>
              </div>
            );
          }

          if (msg.sender === 'error') {
            return (
              <div key={msg.id} className="flex justify-start w-full min-w-0">
                <div className="w-full max-w-full sm:max-w-[78%] min-w-0 bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-xl rounded-tl-xs px-3.5 sm:px-4 py-3 shadow-xs">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="text-xs font-semibold text-[#991B1B]">
                        {msg.errorTitle || 'AI Service Error — Request Failed'}
                      </div>
                      <p className="text-sm text-[#7F1D1D] font-mono break-words whitespace-pre-wrap">
                        {msg.text}
                      </p>
                      <div className="flex items-center justify-between gap-3 pt-1">
                        <span className="text-[11px] text-[#991B1B]/80 tabular-nums">
                          API Error · {msg.timestamp}
                        </span>
                        {msg.failedPrompt && (
                          <button
                            type="button"
                            disabled={isSending}
                            onClick={() => onSendMessage(msg.failedPrompt!)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-[#FCA5A5] text-xs font-medium text-[#991B1B] hover:bg-[#FEE2E2] transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Retry</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          }

          if (msg.sender === 'owner' || msg.sender === 'receipt') {
            // Paid Receipt Bubble (translated into customer's language)
            if (msg.paidReceipt) {
              const rcpt = msg.paidReceipt;
              return (
                <div key={msg.id} className="flex justify-start w-full min-w-0">
                  <div className="w-full max-w-full sm:max-w-[78%] min-w-0 bg-white border border-[#008069]/35 text-[#111b21] rounded-xl rounded-tl-xs overflow-hidden shadow-xs">
                    <div className="bg-[#E7F8F0] px-3 sm:px-4 py-2.5 border-b border-[#008069]/15 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#008069]">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <Receipt className="w-4 h-4 shrink-0" />
                        <span className="truncate">Paid Receipt · {rcpt.orderId}</span>
                      </span>
                      <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
                        {rcpt.formattedTotal}
                      </span>
                    </div>

                    <div className="px-3 sm:px-4 py-3 space-y-2">
                      <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                        {msg.text}
                      </p>
                      <div className="pt-2 border-t border-black/6 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#667781] tabular-nums">
                        <span className="min-w-0 break-all">
                          Receipt {rcpt.receiptId} · Demo Paid · {rcpt.language}
                        </span>
                        <span className="shrink-0">{msg.timestamp}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            }

            // WhatsApp-Style Approved Order Template Card with "Review order" & "Pay now"
            if (msg.approvedOrder) {
              const summary = msg.approvedOrder;
              const liveOrder = getOrderForMessage(summary.orderId);
              const isPaid = liveOrder?.paymentStatus === 'paid';

              return (
                <div key={msg.id} className="flex justify-start w-full min-w-0">
                  <div className="w-full max-w-full sm:max-w-[78%] min-w-0 bg-white border border-black/10 text-[#111b21] rounded-xl rounded-tl-xs overflow-hidden shadow-xs">
                    {/* Template Header */}
                    <div className="px-3 sm:px-4 py-2.5 bg-[#FAFBFB] border-b border-black/6 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#008069] min-w-0">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span className="break-words">
                          Order {summary.orderId}{' '}
                          {msg.orderDecision === 'edited_approved'
                            ? 'Updated & Approved'
                            : 'Approved'}
                        </span>
                      </span>
                      <span className="text-[#54656f] font-medium whitespace-nowrap shrink-0">
                        {isPaid ? 'Paid' : 'Confirmed by shop'}
                      </span>
                    </div>

                    {/* Translated Confirmation Body + Order Summary */}
                    <div className="px-3 sm:px-4 py-3 space-y-3 min-w-0">
                      <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                        {msg.text}
                      </p>

                      <div className="bg-[#F7F8FA] border border-black/6 rounded-lg px-3 py-2.5 space-y-1.5 min-w-0">
                        <div className="text-[11px] font-semibold text-[#54656f]">
                          Order Summary · {summary.orderId}
                        </div>
                        <div className="divide-y divide-black/6">
                          {summary.items.map((item, idx) => (
                            <div
                              key={`${summary.orderId}-tpl-${idx}`}
                              className="py-1 flex items-baseline justify-between gap-2 text-xs sm:text-sm min-w-0"
                            >
                              <span className="text-[#111b21] min-w-0 flex-1 break-words">
                                {item.localizedName}{' '}
                                <span className="text-[#54656f] whitespace-nowrap">
                                  × {item.quantity}
                                  {item.unit.startsWith('pack') ? ` ${item.unit}` : item.unit}
                                </span>
                              </span>
                              <span className="font-mono font-semibold text-[#111b21] tabular-nums whitespace-nowrap shrink-0">
                                {item.formattedLineTotal}
                              </span>
                            </div>
                          ))}
                        </div>
                        <div className="pt-1.5 border-t border-black/10 flex items-center justify-between gap-2 text-sm font-bold min-w-0">
                          <span className="text-[#111b21]">Total</span>
                          <span className="font-mono text-[#008069] tabular-nums whitespace-nowrap shrink-0">
                            {summary.formattedTotal}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#667781] tabular-nums">
                        <span className="min-w-0 truncate">
                          {SHOP_NAME} · {summary.language}
                        </span>
                        <span className="shrink-0">{msg.timestamp}</span>
                      </div>
                    </div>

                    {/* WhatsApp-Style Interactive Template Buttons (Zero AI Calls) */}
                    <div className="border-t border-black/10 grid grid-cols-2 divide-x divide-black/10 bg-white">
                      <button
                        type="button"
                        onClick={() => onReviewOrder(summary.orderId)}
                        className="min-w-0 min-h-[46px] px-2 sm:px-3 py-2.5 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-semibold text-[#008069] hover:bg-[#F5F6F6] active:bg-[#E9EDEF] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <FileText className="w-4 h-4 shrink-0" />
                        <span className="truncate">Review order</span>
                      </button>

                      {isPaid ? (
                        <div className="min-w-0 min-h-[46px] px-2 sm:px-3 py-2.5 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-semibold text-[#008069] bg-[#E7F8F0]/60 whitespace-nowrap">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>Paid</span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onPayOrder(summary.orderId)}
                          className="min-w-0 min-h-[46px] px-2 sm:px-3 py-2.5 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-semibold text-[#008069] hover:bg-[#F5F6F6] active:bg-[#E9EDEF] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <CreditCard className="w-4 h-4 shrink-0" />
                          <span className="truncate">Pay now</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            }

            const isRejected = msg.orderDecision === 'rejected';

            return (
              <div key={msg.id} className="flex justify-start w-full min-w-0">
                <div
                  className={`w-full max-w-full sm:max-w-[78%] min-w-0 bg-white text-[#111b21] rounded-xl rounded-tl-xs px-3.5 sm:px-4 py-3 shadow-xs border ${
                    isRejected ? 'border-[#FCA5A5]' : 'border-[#008069]/30'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold mb-1.5 min-w-0">
                    {isRejected ? (
                      <>
                        <XCircle className="w-4 h-4 text-[#DC2626] shrink-0" />
                        <span className="text-[#991B1B] break-words">
                          Order {msg.orderId} Rejected · {SHOP_NAME}
                        </span>
                      </>
                    ) : (
                      <span className="text-[#008069] break-words">
                        {SHOP_NAME} · Translated to {msg.language || 'English'}
                      </span>
                    )}
                  </div>

                  <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                    {msg.text}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5 text-[11px] text-[#667781] tabular-nums">
                    <span>Translated to {msg.language || 'English'}</span>
                    <span className="shrink-0">{msg.timestamp}</span>
                  </div>
                </div>
              </div>
            );
          }

          // AI assistant message: either structured Order Quote OR plain text/unlisted notice
          if (msg.quote) {
            const quote = msg.quote;
            const liveOrder = getOrderForMessage(quote.orderId);
            const orderStatus = liveOrder?.status || 'pending';
            const displayItems = liveOrder?.items?.length ? liveOrder.items : quote.items;
            const displayFormattedTotal = liveOrder?.formattedTotal || quote.formattedTotal;

            return (
              <div key={msg.id} className="flex justify-start w-full min-w-0">
                <div className="w-full max-w-full sm:max-w-[78%] min-w-0 bg-white text-[#111b21] rounded-xl rounded-tl-xs px-3 sm:px-4 py-3 shadow-xs border border-black/8 space-y-2.5 overflow-hidden">
                  {/* Quote Header */}
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-black/6 pb-2 min-w-0">
                    <div className="text-sm font-semibold text-[#111b21] min-w-0 break-words">
                      {quote.quoteHeading}
                    </div>
                    <div className="text-xs font-mono text-[#54656f] tabular-nums whitespace-nowrap shrink-0">
                      {quote.orderId}
                    </div>
                  </div>

                  {/* Server-Calculated Line Items */}
                  <div className="divide-y divide-black/6 min-w-0">
                    {displayItems.map((item, idx) => (
                      <div
                        key={`${quote.orderId}-item-${idx}`}
                        className="py-1.5 flex items-start justify-between gap-2 sm:gap-3 text-sm min-w-0"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-[#111b21] break-words">
                            {item.localizedName}{' '}
                            <span className="font-normal text-[#54656f] whitespace-nowrap">
                              · {item.quantity}
                              {item.unit.startsWith('pack') ? ` ${item.unit}` : item.unit}
                            </span>
                          </div>
                          {item.unitConversionNote && (
                            <div className="text-[11px] text-[#667781] font-mono tabular-nums break-words">
                              {item.unitConversionNote}
                            </div>
                          )}
                        </div>
                        <div className="font-mono font-semibold text-[#111b21] tabular-nums whitespace-nowrap shrink-0">
                          {item.formattedLineTotal}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Server-Calculated Total */}
                  <div className="pt-2 border-t border-black/10 flex items-center justify-between gap-2 min-w-0">
                    <span className="text-sm font-semibold text-[#111b21] min-w-0 break-words">
                      {quote.totalLabel}
                    </span>
                    <span className="text-base font-bold font-mono text-[#008069] tabular-nums whitespace-nowrap shrink-0">
                      {displayFormattedTotal}
                    </span>
                  </div>

                  {/* Out-of-stock Items (if mixed order) */}
                  {quote.outOfStockItems && quote.outOfStockItems.length > 0 && (
                    <div className="pt-2 border-t border-black/6 text-xs text-[#991B1B] space-y-0.5 min-w-0">
                      <div className="inline-flex items-start gap-1.5 font-medium">
                        <AlertCircle className="w-3.5 h-3.5 text-[#DC2626] shrink-0 mt-0.5" />
                        <span className="break-words">{quote.outOfStockNoticeLocalized}</span>
                      </div>
                    </div>
                  )}

                  {/* Unknown Items (if mixed order) */}
                  {quote.unknownItems.length > 0 && (
                    <div className="pt-2 border-t border-black/6 text-xs text-amber-800 space-y-0.5 min-w-0">
                      <div className="inline-flex items-start gap-1.5 font-medium">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                        <span className="break-words">{quote.unknownNoticeLocalized}</span>
                      </div>
                      <div className="text-[11px] text-amber-800/80 pl-5">
                        Not in price list · Shop notified
                      </div>
                    </div>
                  )}

                  {/* Waiting for shop confirmation banner (never auto-confirmed) */}
                  <div className="pt-2 border-t border-black/8 flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="inline-flex items-start gap-1.5 text-xs font-semibold text-amber-800">
                        <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                        <span className="break-words">{quote.waitingLocalized}</span>
                      </div>
                      {quote.language !== 'English' && (
                        <div className="text-[11px] font-medium text-[#54656f] pl-5 break-words">
                          {quote.waitingEnglish}
                        </div>
                      )}
                    </div>

                    {orderStatus === 'pending' ? (
                      <button
                        type="button"
                        onClick={() => onReviewOrder(quote.orderId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-[#008069]/35 bg-[#F0FAF7] hover:bg-[#E7F8F0] text-xs font-semibold text-[#008069] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Edit quantities</span>
                      </button>
                    ) : (
                      <span className="text-xs font-medium text-[#54656f] whitespace-nowrap shrink-0">
                        {orderStatus === 'rejected' ? 'Rejected by shop' : 'Confirmed by shop'}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#667781] tabular-nums">
                    <span>Quote · {quote.language}</span>
                    <span className="shrink-0">{msg.timestamp}</span>
                  </div>
                </div>
              </div>
            );
          }

          const linkedTicket = getTicketForMessage(msg.ticketId);
          const isNotFound = msg.status === 'NOT_FOUND';

          return (
            <div key={msg.id} className="flex justify-start w-full min-w-0">
              <div className="max-w-[90%] sm:max-w-[72%] min-w-0 bg-white text-[#111b21] rounded-xl rounded-tl-xs px-3.5 py-2.5 shadow-xs border border-black/6">
                <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                  {msg.text}
                </p>

                {isNotFound && (
                  <div className="mt-2 pt-2 border-t border-black/8 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-amber-800">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span>
                        {linkedTicket?.status === 'replied'
                          ? 'Not in price list · Shop replied'
                          : 'Not in price list · Shopkeeper notified'}
                      </span>
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 mt-1.5 text-[11px] text-[#667781] tabular-nums">
                  <span>
                    Shop Assistant{msg.language ? ` · ${msg.language}` : ''}
                  </span>
                  <span>{msg.timestamp}</span>
                </div>
              </div>
            </div>
          );
        })}

        {isSending && (
          <div className="flex justify-start">
            <div className="bg-white border border-black/6 rounded-xl rounded-tl-xs px-4 py-2.5 shadow-xs text-sm text-[#54656f] flex items-center gap-2">
              <span className="inline-flex gap-1" aria-hidden="true">
                <span className="w-1.5 h-1.5 rounded-full bg-[#008069] animate-bounce [animation-delay:-0.2s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#008069] animate-bounce [animation-delay:-0.1s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#008069] animate-bounce" />
              </span>
              <span>Calculating quote from price list...</span>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Quick Cart Checkout Bar + Mobile Sample Prompts + Composer / Voice Recorder */}
      <div className="bg-[#F0F2F5] border-t border-black/8 shrink-0 w-full min-w-0 overflow-hidden">
        {cartItemCount > 0 && (
          <div className="bg-[#F0FAF7] border-b border-[#008069]/20 px-3 py-2 flex items-center justify-between gap-2.5 min-w-0">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111b21] tabular-nums">
                <ShoppingBag className="w-3.5 h-3.5 text-[#008069] shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">
                  {cartItemCount} {cartItemCount === 1 ? 'item' : 'items'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[#008069] whitespace-nowrap">
                  {cartTotalFormatted}
                </span>
              </div>
              {cartItemsPreview && (
                <div className="text-[11px] text-[#54656f] truncate mt-0.5">
                  {cartItemsPreview}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isSubmittingCart}
                onClick={onClearCart}
                aria-label="Clear cart"
                className="min-w-[36px] min-h-[36px] rounded-lg text-[#54656f] hover:text-[#DC2626] hover:bg-white/80 flex items-center justify-center transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={isSubmittingCart}
                onClick={onSubmitCartOrder}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[38px] rounded-lg bg-[#008069] hover:bg-[#006B58] active:scale-[0.98] text-white text-xs font-semibold whitespace-nowrap transition-all disabled:opacity-60 cursor-pointer"
              >
                {isSubmittingCart ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Sending...</span>
                  </>
                ) : (
                  <span>Submit Order</span>
                )}
              </button>
            </div>
          </div>
        )}

        {micError && (
          <div className="mx-3 mt-2 px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] flex items-center justify-between gap-2 min-w-0">
            <span className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
              <span className="truncate">{micError}</span>
            </span>
            <button
              type="button"
              onClick={() => setMicError(null)}
              className="text-xs font-semibold hover:underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="lg:hidden w-full max-w-full min-w-0 px-3 pt-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
          {SAMPLE_PROMPTS.map((sample) => (
            <button
              key={sample.id}
              type="button"
              disabled={isSending || isRecording || demoLimitReached}
              onClick={() => onSendMessage(sample.text)}
              className="px-2.5 py-1.5 min-h-[36px] rounded-lg bg-white border border-black/10 text-xs font-medium text-[#111b21] hover:bg-[#F5F6F6] whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
            >
              {sample.label}
            </button>
          ))}
        </div>

        {isRecording ? (
          <div className="w-full min-w-0 px-3 py-2.5 flex items-center gap-2.5">
            <button
              type="button"
              onClick={cancelRecording}
              aria-label="Cancel voice recording"
              className="min-h-[44px] px-3 rounded-xl bg-white border border-black/10 text-[#991B1B] hover:bg-[#FEF2F2] inline-flex items-center gap-1.5 text-xs font-medium shrink-0 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>Cancel</span>
            </button>

            <div className="flex-1 min-w-0 bg-white border border-black/10 rounded-xl px-3.5 py-2 min-h-[44px] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] animate-pulse shrink-0" />
                <span className="text-sm font-medium text-[#111b21] truncate">
                  Recording voice note
                </span>
              </div>
              <span className="text-xs font-mono font-semibold text-[#54656f] tabular-nums shrink-0">
                {formatTimer(elapsedSeconds)} / 0:15
              </span>
            </div>

            <button
              type="button"
              onClick={stopAndSendRecording}
              aria-label="Stop and send voice note"
              className="min-h-[44px] min-w-[44px] rounded-full bg-[#008069] hover:bg-[#006c58] active:scale-[0.97] text-white flex items-center justify-center transition-all shrink-0 cursor-pointer"
            >
              <Send className="w-5 h-5" />
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="w-full min-w-0 px-3 py-2.5 flex items-center gap-2">
            <input
              type="text"
              value={inputValue}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder={
                demoLimitReached
                  ? 'Demo limit reached — AI calls paused'
                  : 'Message KiranaTap in Hindi, Kannada, Tamil, or English...'
              }
              aria-label="Customer message"
              disabled={isSending || demoLimitReached}
              className="flex-1 min-w-0 bg-white border border-black/10 rounded-xl px-4 py-2.5 min-h-[44px] text-[15px] text-[#111b21] placeholder:text-[#667781] focus:outline-none focus:ring-2 focus:ring-[#008069]/30 focus:border-[#008069] disabled:opacity-60"
            />
            <button
              type="button"
              onClick={startRecording}
              disabled={isSending || demoLimitReached}
              aria-label="Record voice note"
              title="Record voice note (up to 15 seconds)"
              className="min-h-[44px] min-w-[44px] rounded-full bg-white border border-black/10 hover:bg-[#F5F6F6] text-[#008069] flex items-center justify-center transition-colors disabled:opacity-45 disabled:cursor-not-allowed shrink-0 cursor-pointer"
            >
              <Mic className="w-5 h-5" />
            </button>
            <button
              type="submit"
              disabled={isSending || demoLimitReached || !inputValue.trim()}
              aria-label="Send message"
              className="min-h-[44px] min-w-[44px] rounded-full bg-[#008069] hover:bg-[#006c58] active:scale-[0.97] text-white flex items-center justify-center transition-all disabled:opacity-45 disabled:cursor-not-allowed shrink-0 cursor-pointer"
            >
              <Send className="w-5 h-5" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
