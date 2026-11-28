import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Loader2, RotateCcw, X } from 'lucide-react';
import { ChatView } from './components/ChatView';
import { DemoPaymentScreen } from './components/DemoPaymentScreen';
import { CustomerEditableItem, OrderReviewScreen } from './components/OrderReviewScreen';
import { OwnerAuthGate } from './components/OwnerAuthGate';
import type { EditableOrderItem } from './components/OwnerView';
import { PriceListPanel } from './components/PriceListPanel';
import { CsvImportRowInput, OWNER_PROFILES, formatRsClient } from './constants/shopData';
import type {
  ApprovalLogEntry,
  AuditLogEntry,
  ChatMessage,
  CustomerOrderView,
  InventoryItem,
  OwnerTicket,
  PendingOrder,
  ShopCatalogItem,
  ShopFaq,
  StockLogEntry,
} from './types';

// Strictly lazy-load the Owner Desk so /shop never fetches owner components or code.
const LazyOwnerView = lazy(() =>
  import('./components/OwnerView').then((mod) => ({ default: mod.OwnerView }))
);

const CUSTOMER_SESSION_STORAGE_KEY = 'kiranatap_customer_session_id';

function formatTime(date: Date = new Date()): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function createId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 6)}`;
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function generateSecureCustomerSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `cust-${hex}`;
  }
  return `cust-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.slice(
    0,
    38
  );
}

function getOrCreateCustomerSessionId(): string {
  try {
    const existing = window.localStorage.getItem(CUSTOMER_SESSION_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{24,64}$/.test(existing)) {
      return existing;
    }
    const created = generateSecureCustomerSessionId();
    window.localStorage.setItem(CUSTOMER_SESSION_STORAGE_KEY, created);
    return created;
  } catch {
    return generateSecureCustomerSessionId();
  }
}

function resetCustomerSessionId(): string {
  const next = generateSecureCustomerSessionId();
  try {
    window.localStorage.setItem(CUSTOMER_SESSION_STORAGE_KEY, next);
  } catch {
    // Ignore storage errors in restricted environments
  }
  return next;
}

const INITIAL_MESSAGE: ChatMessage = {
  id: 'welcome-1',
  sender: 'ai',
  language: 'English',
  status: 'FOUND',
  timestamp: formatTime(),
  text: 'Namaste! Welcome to KiranaTap. Tap items from the in-stock list, or type or record a voice note in Hindi, Kannada, Tamil, or English to place your order.',
};

function normalizeRoutePath(rawPath: string): '/shop' | '/owner' {
  if (rawPath === '/owner' || rawPath === '/owner/') {
    return '/owner';
  }
  return '/shop';
}

interface OwnerDashboardPayload {
  inventory: InventoryItem[];
  orders: PendingOrder[];
  tickets: OwnerTicket[];
  faqs: ShopFaq[];
  approvalLog: ApprovalLogEntry[];
  stockLog: StockLogEntry[];
  auditLog: AuditLogEntry[];
}

export default function App() {
  // Strict URL routing: ONLY "/shop" (customer) and "/owner" (owner PIN protected) exist.
  // "/" and any unrecognized path normalize immediately to "/shop".
  const [pathname, setPathname] = useState<'/shop' | '/owner'>(() => {
    if (typeof window === 'undefined') return '/shop';
    const raw = window.location.pathname || '/shop';
    const normalized = normalizeRoutePath(raw);
    if (raw !== normalized) {
      window.history.replaceState({}, '', normalized);
    }
    return normalized;
  });
  const isOwnerRoute = pathname === '/owner';

  useEffect(() => {
    const handlePopState = () => {
      const raw = window.location.pathname || '/shop';
      const normalized = normalizeRoutePath(raw);
      if (raw !== normalized) {
        window.history.replaceState({}, '', normalized);
      }
      setPathname(normalized);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateTo = useCallback((targetPath: '/shop' | '/owner', replace = false) => {
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      if (replace) {
        window.history.replaceState({}, '', targetPath);
      } else {
        window.history.pushState({}, '', targetPath);
      }
    }
    setPathname(targetPath);
    if (targetPath === '/shop') {
      setActiveOrderScreen(null);
    }
  }, []);

  // =========================================================================
  // OWNER ROUTE STATE (Strictly in-memory Bearer token — NEVER localStorage)
  // =========================================================================
  const [ownerToken, setOwnerToken] = useState<string | null>(null);
  const ownerTokenRef = useRef<string | null>(null);
  ownerTokenRef.current = ownerToken;

  const [ownerAuthLoading, setOwnerAuthLoading] = useState(true);
  const [ownerNeedsSetup, setOwnerNeedsSetup] = useState(false);
  const [ownerPinSource, setOwnerPinSource] = useState<'env' | 'setup' | 'unset'>('env');
  const [ownerAuthNotice, setOwnerAuthNotice] = useState<string | null>(null);

  const [ownerInventory, setOwnerInventory] = useState<InventoryItem[]>([]);
  const [ownerOrders, setOwnerOrders] = useState<PendingOrder[]>([]);
  const [ownerTickets, setOwnerTickets] = useState<OwnerTicket[]>([]);
  const [ownerFaqs, setOwnerFaqs] = useState<ShopFaq[]>([]);
  const [approvalLog, setApprovalLog] = useState<ApprovalLogEntry[]>([]);
  const [stockLog, setStockLog] = useState<StockLogEntry[]>([]);
  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>([]);

  const [activeOwnerName, setActiveOwnerName] = useState<string>(OWNER_PROFILES[0]);
  const [processingOrderId, setProcessingOrderId] = useState<string | null>(null);
  const [orderErrors, setOrderErrors] = useState<Record<string, string>>({});
  const [translatingTicketId, setTranslatingTicketId] = useState<string | null>(null);
  const [ticketErrors, setTicketErrors] = useState<Record<string, string>>({});

  // =========================================================================
  // CUSTOMER /shop ROUTE STATE (In-stock catalog only, own session only)
  // =========================================================================
  const [sessionId, setSessionId] = useState<string>(() => getOrCreateCustomerSessionId());
  const [shopCatalog, setShopCatalog] = useState<ShopCatalogItem[]>([]);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [isSubmittingCart, setIsSubmittingCart] = useState(false);

  const [serverMessages, setServerMessages] = useState<ChatMessage[]>([]);
  const [transientMessages, setTransientMessages] = useState<ChatMessage[]>([]);
  const [customerOrders, setCustomerOrders] = useState<CustomerOrderView[]>([]);
  const [sessionTickets, setSessionTickets] = useState<OwnerTicket[]>([]);

  const [inputValue, setInputValue] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isMobilePriceOpen, setIsMobilePriceOpen] = useState(false);
  const [demoLimitMessage, setDemoLimitMessage] = useState<string | null>(null);
  const [activeOrderScreen, setActiveOrderScreen] = useState<{
    mode: 'review' | 'pay';
    orderId: string;
  } | null>(null);
  const [isConfirmingPayment, setIsConfirmingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const isDemoLimitReached = Boolean(demoLimitMessage);

  // =========================================================================
  // OWNER AUTH STATUS & SERVER-VERIFIED SESSION HELPERS
  // =========================================================================
  const fetchOwnerAuthStatus = useCallback(async () => {
    setOwnerAuthLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (ownerTokenRef.current) {
        headers.Authorization = `Bearer ${ownerTokenRef.current}`;
      }
      const res = await fetch('/api/owner/auth/status', { headers });
      const data = await res.json().catch(() => null);
      if (data) {
        setOwnerNeedsSetup(Boolean(data.needsSetup));
        setOwnerPinSource(
          data.pinSource === 'env' || data.pinSource === 'setup' ? data.pinSource : 'unset'
        );
        if (!data.authenticated && ownerTokenRef.current) {
          setOwnerToken(null);
        }
      }
    } catch {
      // Keep current gate state if server is temporarily unreachable
    } finally {
      setOwnerAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOwnerRoute) return;
    fetchOwnerAuthStatus();
  }, [isOwnerRoute, fetchOwnerAuthStatus]);

  const clearOwnerSessionState = useCallback((notice?: string) => {
    setOwnerToken(null);
    setOwnerInventory([]);
    setOwnerOrders([]);
    setOwnerTickets([]);
    setOwnerFaqs([]);
    setApprovalLog([]);
    setStockLog([]);
    setAuditLog([]);
    if (notice) {
      setOwnerAuthNotice(notice);
    }
  }, []);

  const ownerFetch = useCallback(
    async (url: string, init: RequestInit = {}): Promise<Response> => {
      const token = ownerTokenRef.current;
      const headers = new Headers(init.headers);
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const response = await fetch(url, { ...init, headers });
      if (response.status === 401) {
        clearOwnerSessionState('Your owner session expired or is not authorized. Please sign in again.');
        fetchOwnerAuthStatus();
      }
      return response;
    },
    [clearOwnerSessionState, fetchOwnerAuthStatus]
  );

  const loadOwnerDashboard = useCallback(async () => {
    if (!ownerTokenRef.current) return;
    try {
      const res = await ownerFetch('/api/owner/dashboard');
      if (!res.ok) return;
      const data = (await res.json()) as OwnerDashboardPayload;
      setOwnerInventory(Array.isArray(data.inventory) ? data.inventory : []);
      setOwnerOrders(Array.isArray(data.orders) ? data.orders : []);
      setOwnerTickets(Array.isArray(data.tickets) ? data.tickets : []);
      setOwnerFaqs(Array.isArray(data.faqs) ? data.faqs : []);
      setApprovalLog(Array.isArray(data.approvalLog) ? data.approvalLog : []);
      setStockLog(Array.isArray(data.stockLog) ? data.stockLog : []);
      setAuditLog(Array.isArray(data.auditLog) ? data.auditLog : []);
    } catch {
      // Non-fatal network blip; next SSE event or poll will refresh
    }
  }, [ownerFetch]);

  // Authenticated Owner Real-Time Sync (Bearer header fetch-SSE stream + fallback poll)
  useEffect(() => {
    if (!isOwnerRoute || !ownerToken) return;

    let cancelled = false;
    const controller = new AbortController();

    loadOwnerDashboard();

    const startStream = async () => {
      try {
        const res = await fetch('/api/owner/stream', {
          headers: { Authorization: `Bearer ${ownerToken}` },
          signal: controller.signal,
        });
        if (res.status === 401) {
          if (!cancelled) {
            clearOwnerSessionState('Your owner session expired. Please sign in again.');
          }
          return;
        }
        if (!res.ok || !res.body) return;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (frame.includes('event: owner_sync')) {
              loadOwnerDashboard();
            }
          }
        }
      } catch {
        // Fallback polling below handles reconnects silently
      }
    };

    startStream();
    const pollTimer = window.setInterval(() => {
      if (!cancelled) {
        loadOwnerDashboard();
      }
    }, 5000);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(pollTimer);
    };
  }, [isOwnerRoute, ownerToken, loadOwnerDashboard, clearOwnerSessionState]);

  // =========================================================================
  // CUSTOMER /shop REAL-TIME SYNC (In-stock catalog + own session SSE)
  // =========================================================================
  const refreshCustomerState = useCallback(async (sid: string) => {
    try {
      const [catRes, sessRes] = await Promise.all([
        fetch('/api/shop/catalog'),
        fetch(`/api/shop/session/${encodeURIComponent(sid)}`),
      ]);
      if (catRes.ok) {
        const catData = await catRes.json();
        if (Array.isArray(catData.items)) {
          setShopCatalog(catData.items);
        }
      }
      if (sessRes.ok) {
        const sessData = await sessRes.json();
        if (Array.isArray(sessData.messages)) setServerMessages(sessData.messages);
        if (Array.isArray(sessData.orders)) setCustomerOrders(sessData.orders);
        if (Array.isArray(sessData.tickets)) setSessionTickets(sessData.tickets);
      }
    } catch {
      // Retry via SSE / next action
    }
  }, []);

  useEffect(() => {
    if (isOwnerRoute) return;

    refreshCustomerState(sessionId);

    const es = new EventSource(`/api/shop/stream?sessionId=${encodeURIComponent(sessionId)}`);

    es.addEventListener('catalog', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (Array.isArray(data.items)) {
          setShopCatalog(data.items);
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });

    es.addEventListener('session', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (Array.isArray(data.messages)) setServerMessages(data.messages);
        if (Array.isArray(data.orders)) setCustomerOrders(data.orders);
        if (Array.isArray(data.tickets)) setSessionTickets(data.tickets);
      } catch {
        // Ignore malformed SSE payload
      }
    });

    return () => {
      es.close();
    };
  }, [isOwnerRoute, sessionId, refreshCustomerState]);

  // Clean cart entries if an item goes out of stock and leaves the in-stock catalog
  useEffect(() => {
    const inStockIds = new Set(shopCatalog.map((item) => item.id));
    setCart((prev) => {
      let changed = false;
      const next: Record<string, number> = {};
      for (const [id, qty] of Object.entries(prev)) {
        if (inStockIds.has(id) && qty > 0) {
          next[id] = qty;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [shopCatalog]);

  // =========================================================================
  // CUSTOMER DERIVED STATE & HANDLERS
  // =========================================================================
  const messages: ChatMessage[] = useMemo(() => {
    const serverIds = new Set(serverMessages.map((m) => m.id));
    const pendingTransient = transientMessages.filter((m) => !serverIds.has(m.id));
    return [INITIAL_MESSAGE, ...serverMessages, ...pendingTransient];
  }, [serverMessages, transientMessages]);

  const classifyApiError = (
    payload: { error?: string; code?: string } | null,
    status: number,
    fallbackTitle: string
  ): string => {
    const code = payload?.code;
    const msg = typeof payload?.error === 'string' ? payload.error.trim() : '';
    if (code === 'DEMO_LIMIT_REACHED' || /demo limit reached/i.test(msg)) {
      setDemoLimitMessage(
        msg || 'Demo limit reached (300 total AI requests). All further AI calls are stopped.'
      );
      return 'Demo Limit Reached';
    }
    if (code === 'RATE_LIMIT_MINUTE' || code === 'RATE_LIMIT_DAY' || status === 429) {
      return 'Rate Limit Reached';
    }
    return fallbackTitle;
  };

  const cartSummary = useMemo(() => {
    const entries = shopCatalog
      .map((item) => ({ item, qty: cart[item.id] || 0 }))
      .filter((e) => e.qty > 0);
    const itemCount = entries.reduce((sum, e) => sum + e.qty, 0);
    const totalRs =
      Math.round(entries.reduce((sum, e) => sum + e.item.priceRs * e.qty, 0) * 100) / 100;
    const preview = entries.map((e) => `${e.qty} × ${e.item.name} (${e.item.unit})`).join(', ');
    return {
      entries,
      itemCount,
      totalRs,
      totalFormatted: formatRsClient(totalRs),
      preview,
    };
  }, [shopCatalog, cart]);

  const handleIncrementCart = (itemId: string) => {
    if (!shopCatalog.some((i) => i.id === itemId)) return;
    setCart((prev) => ({
      ...prev,
      [itemId]: Math.min(50, (prev[itemId] || 0) + 1),
    }));
  };

  const handleDecrementCart = (itemId: string) => {
    setCart((prev) => {
      const current = prev[itemId] || 0;
      if (current <= 1) {
        const next = { ...prev };
        delete next[itemId];
        return next;
      }
      return { ...prev, [itemId]: current - 1 };
    });
  };

  const handleClearCart = () => {
    setCart({});
  };

  const handleSubmitCartOrder = async () => {
    if (cartSummary.entries.length === 0 || isSubmittingCart) return;
    setIsSubmittingCart(true);
    try {
      const response = await fetch('/api/shop/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          items: cartSummary.entries.map(({ item, qty }) => ({
            itemId: item.id,
            quantity: qty,
          })),
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const realError =
          payload && typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : 'Could not submit order. Please check quantities and try again.';
        setTransientMessages((prev) => [
          ...prev,
          {
            id: createId('err'),
            sender: 'error',
            errorTitle: 'Order Submission Error',
            text: realError,
            timestamp: formatTime(),
          },
        ]);
        return;
      }

      setCart({});
      setActiveOrderScreen(null);
      await refreshCustomerState(sessionId);
    } catch (err) {
      setTransientMessages((prev) => [
        ...prev,
        {
          id: createId('err'),
          sender: 'error',
          errorTitle: 'Order Submission Error',
          text:
            err instanceof Error && err.message
              ? err.message
              : 'Network error while submitting your order.',
          timestamp: formatTime(),
        },
      ]);
    } finally {
      setIsSubmittingCart(false);
    }
  };

  const handleUpdatePendingOrder = async (
    orderId: string,
    items: CustomerEditableItem[]
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const response = await fetch(`/api/shop/orders/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          items,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        return {
          ok: false,
          error:
            payload && typeof payload.error === 'string'
              ? payload.error
              : 'Could not update pending order.',
        };
      }
      await refreshCustomerState(sessionId);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Network error updating order.',
      };
    }
  };

  const handleSendMessage = async (rawText: string) => {
    const trimmedText = rawText.trim();
    if (!trimmedText || isSending || isDemoLimitReached) return;

    const tempMsgId = createId('temp-cust');
    const customerMsg: ChatMessage = {
      id: tempMsgId,
      sender: 'customer',
      text: trimmedText,
      timestamp: formatTime(),
    };

    const nextHistory = messages
      .filter((m) => m.sender === 'customer' || m.sender === 'ai' || m.sender === 'owner')
      .slice(-6)
      .map((m) => ({
        sender: m.sender,
        text: m.heard || m.text,
      }));

    setTransientMessages((prev) => [...prev, customerMsg]);
    setInputValue('');
    setIsSending(true);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          message: trimmedText,
          history: nextHistory,
        }),
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        const realError =
          payload && typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : `HTTP ${response.status} ${response.statusText || 'Request failed'}`;
        const errorTitle = classifyApiError(
          payload,
          response.status,
          'AI Service Error — Request Failed'
        );

        setTransientMessages((prev) => [
          ...prev,
          {
            id: createId('err'),
            sender: 'error',
            errorTitle,
            text: realError,
            timestamp: formatTime(),
            failedPrompt: payload?.code === 'DEMO_LIMIT_REACHED' ? undefined : trimmedText,
          },
        ]);
        return;
      }

      setTransientMessages((prev) => prev.filter((m) => m.id !== tempMsgId));
      await refreshCustomerState(sessionId);
    } catch (err) {
      setTransientMessages((prev) => [
        ...prev,
        {
          id: createId('err'),
          sender: 'error',
          errorTitle: 'AI Service Error — Connection Failed',
          text:
            err instanceof Error && err.message
              ? err.message
              : 'Network error while connecting to the server.',
          timestamp: formatTime(),
          failedPrompt: trimmedText,
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleSendVoiceNote = async (
    audioBase64: string,
    mimeType: string,
    audioUrl: string,
    durationSec: number
  ) => {
    if (!audioBase64 || isSending || isDemoLimitReached) return;

    const voiceMsgId = createId('temp-voice');
    const customerVoiceMsg: ChatMessage = {
      id: voiceMsgId,
      sender: 'customer',
      text: '[Voice note]',
      timestamp: formatTime(),
      audioUrl,
      audioDurationSec: durationSec,
      isTranscribing: true,
    };

    const nextHistory = messages
      .filter((m) => m.sender === 'customer' || m.sender === 'ai' || m.sender === 'owner')
      .slice(-6)
      .map((m) => ({
        sender: m.sender,
        text: m.heard || m.text,
      }));

    setTransientMessages((prev) => [...prev, customerVoiceMsg]);
    setIsSending(true);

    try {
      const response = await fetch('/api/voice-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          audioBase64,
          mimeType,
          durationSec,
          history: nextHistory,
        }),
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        const realError =
          payload && typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : `HTTP ${response.status} ${response.statusText || 'Voice request failed'}`;
        const errorTitle = classifyApiError(
          payload,
          response.status,
          'AI Voice Error — Request Failed'
        );

        setTransientMessages((prev) =>
          prev
            .map((m) => (m.id === voiceMsgId ? { ...m, isTranscribing: false } : m))
            .concat({
              id: createId('err'),
              sender: 'error',
              errorTitle,
              text: realError,
              timestamp: formatTime(),
            })
        );
        return;
      }

      URL.revokeObjectURL(audioUrl);
      setTransientMessages((prev) => prev.filter((m) => m.id !== voiceMsgId));
      await refreshCustomerState(sessionId);
    } catch (err) {
      setTransientMessages((prev) =>
        prev
          .map((m) => (m.id === voiceMsgId ? { ...m, isTranscribing: false } : m))
          .concat({
            id: createId('err'),
            sender: 'error',
            errorTitle: 'AI Voice Error — Connection Failed',
            text:
              err instanceof Error && err.message
                ? err.message
                : 'Network error while sending voice note.',
            timestamp: formatTime(),
          })
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleConfirmDemoPayment = async (orderId: string) => {
    const order = customerOrders.find((o) => o.id === orderId);
    if (!order || order.paymentStatus === 'paid' || isConfirmingPayment || isDemoLimitReached) {
      return;
    }

    setIsConfirmingPayment(true);
    setPaymentError(null);

    try {
      const response = await fetch('/api/orders/receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          orderId: order.id,
          items: order.items.map((item) => ({
            name: item.name,
            quantity: item.quantity,
            unit: item.unit,
          })),
          targetLanguage: order.language,
        }),
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        const realError =
          payload && typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : `HTTP ${response.status} ${response.statusText || 'Payment receipt failed'}`;
        classifyApiError(payload, response.status, 'Receipt Error');
        setPaymentError(realError);
        return;
      }

      setActiveOrderScreen(null);
      await refreshCustomerState(sessionId);
    } catch (err) {
      setPaymentError(
        err instanceof Error && err.message
          ? err.message
          : 'Network error while generating payment receipt.'
      );
    } finally {
      setIsConfirmingPayment(false);
    }
  };

  const handleResetCustomerSession = () => {
    transientMessages.forEach((m) => {
      if (m.audioUrl) {
        URL.revokeObjectURL(m.audioUrl);
      }
    });
    const nextSessionId = resetCustomerSessionId();
    setSessionId(nextSessionId);
    setServerMessages([]);
    setTransientMessages([]);
    setCustomerOrders([]);
    setSessionTickets([]);
    setCart({});
    setActiveOrderScreen(null);
    setPaymentError(null);
    setInputValue('');
  };

  // =========================================================================
  // OWNER PROTECTED MUTATION HANDLERS (ALL SENT WITH OWNER BEARER TOKEN)
  // =========================================================================
  const handleOrderDecision = async ({
    orderId,
    action,
    items,
    ownerNote,
  }: {
    orderId: string;
    action: 'approve' | 'edit_approve' | 'reject';
    items: EditableOrderItem[];
    ownerNote: string;
  }): Promise<boolean> => {
    const order = ownerOrders.find((o) => o.id === orderId);
    if (!order || !ownerTokenRef.current) return false;

    setProcessingOrderId(orderId);
    setOrderErrors((prev) => {
      const next = { ...prev };
      delete next[orderId];
      return next;
    });

    try {
      const response = await ownerFetch('/api/orders/decision', {
        method: 'POST',
        body: JSON.stringify({
          orderId,
          action,
          items,
          unknownItems: order.unknownItems,
          ownerNote,
          targetLanguage: order.language,
          customerTranscript: order.transcript,
          approvedBy: activeOwnerName,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const realError =
          payload && typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : `HTTP ${response.status} Order action failed`;
        classifyApiError(payload, response.status, 'Order Action Failed');
        setOrderErrors((prev) => ({ ...prev, [orderId]: realError }));
        return false;
      }

      await loadOwnerDashboard();
      return true;
    } catch (err) {
      setOrderErrors((prev) => ({
        ...prev,
        [orderId]:
          err instanceof Error && err.message
            ? err.message
            : 'Network error while processing order decision.',
      }));
      return false;
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handleSubmitOwnerReply = async (ticketId: string, replyText: string) => {
    const ticket = ownerTickets.find((t) => t.id === ticketId);
    if (!ticket || !ownerTokenRef.current) return;

    setTranslatingTicketId(ticketId);
    setTicketErrors((prev) => {
      const next = { ...prev };
      delete next[ticketId];
      return next;
    });

    try {
      const response = await ownerFetch('/api/owner-reply', {
        method: 'POST',
        body: JSON.stringify({
          ticketId: ticket.id,
          ownerReply: replyText,
          targetLanguage: ticket.language,
          customerMessage: ticket.customerMessage,
          staffMember: activeOwnerName,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const realError =
          payload && typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : `HTTP ${response.status} Translation failed`;
        classifyApiError(payload, response.status, 'AI Translation Error');
        setTicketErrors((prev) => ({ ...prev, [ticketId]: realError }));
        return;
      }

      await loadOwnerDashboard();
    } catch (err) {
      setTicketErrors((prev) => ({
        ...prev,
        [ticketId]:
          err instanceof Error && err.message
            ? err.message
            : 'Network error while sending reply.',
      }));
    } finally {
      setTranslatingTicketId(null);
    }
  };

  const handleAddProduct = async (input: {
    name: string;
    hindi: string;
    kannada: string;
    tamil: string;
    unit: string;
    price: number;
    quantity: number;
  }): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await ownerFetch('/api/inventory/items', {
        method: 'POST',
        body: JSON.stringify({ ...input, staffMember: activeOwnerName }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Not authorized' };
      }
      await loadOwnerDashboard();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to add product.' };
    }
  };

  const handleEditProduct = async (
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
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await ownerFetch(`/api/inventory/items/${encodeURIComponent(itemId)}`, {
        method: 'PUT',
        body: JSON.stringify({ ...input, staffMember: activeOwnerName }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Not authorized' };
      }
      await loadOwnerDashboard();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to edit product.' };
    }
  };

  const handleDeleteProduct = async (
    itemId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await ownerFetch(`/api/inventory/items/${encodeURIComponent(itemId)}`, {
        method: 'DELETE',
        body: JSON.stringify({ staffMember: activeOwnerName }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Not authorized' };
      }
      await loadOwnerDashboard();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to delete product.' };
    }
  };

  const handleUpdatePrice = async (
    itemId: string,
    newPrice: number
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await ownerFetch(`/api/inventory/items/${encodeURIComponent(itemId)}/price`, {
        method: 'PATCH',
        body: JSON.stringify({ price: newPrice, staffMember: activeOwnerName }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Not authorized' };
      }
      await loadOwnerDashboard();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to update price.' };
    }
  };

  const handleReceiveStock = async (
    itemId: string,
    quantityAdded: number,
    note?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await ownerFetch(`/api/inventory/items/${encodeURIComponent(itemId)}/receive`, {
        method: 'POST',
        body: JSON.stringify({ quantityAdded, note, staffMember: activeOwnerName }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Not authorized' };
      }
      await loadOwnerDashboard();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to receive stock.' };
    }
  };

  const handleImportCsv = async (
    rows: CsvImportRowInput[]
  ): Promise<{ ok: boolean; addedCount?: number; updatedCount?: number; error?: string }> => {
    try {
      const res = await ownerFetch('/api/inventory/import', {
        method: 'POST',
        body: JSON.stringify({ rows, staffMember: activeOwnerName }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Not authorized' };
      }
      await loadOwnerDashboard();
      return {
        ok: true,
        addedCount: data?.addedCount,
        updatedCount: data?.updatedCount,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to import CSV.' };
    }
  };

  const handleAddFaq = async (input: {
    question: string;
    answer: string;
    category: string;
    active: boolean;
  }): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await ownerFetch('/api/owner/faqs', {
        method: 'POST',
        body: JSON.stringify({ ...input, staffMember: activeOwnerName }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Not authorized' };
      }
      await loadOwnerDashboard();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to add FAQ.' };
    }
  };

  const handleUpdateFaq = async (
    id: string,
    input: {
      question?: string;
      answer?: string;
      category?: string;
      active?: boolean;
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await ownerFetch(`/api/owner/faqs/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({ ...input, staffMember: activeOwnerName }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Not authorized' };
      }
      await loadOwnerDashboard();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to update FAQ.' };
    }
  };

  const handleDeleteFaq = async (id: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await ownerFetch(`/api/owner/faqs/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        body: JSON.stringify({ staffMember: activeOwnerName }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Not authorized' };
      }
      await loadOwnerDashboard();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to delete FAQ.' };
    }
  };

  const handleSignOutOwner = async () => {
    const token = ownerTokenRef.current;
    if (token) {
      fetch('/api/owner/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {
        // Ignore network errors on logout
      });
    }
    clearOwnerSessionState();
    setOwnerAuthNotice(null);
    fetchOwnerAuthStatus();
  };

  // =========================================================================
  // RENDER: OWNER ROUTE (/owner) — PIN GATE BEFORE ANY OWNER UI OR DATA
  // =========================================================================
  if (isOwnerRoute && !ownerToken) {
    return (
      <OwnerAuthGate
        loadingStatus={ownerAuthLoading}
        needsSetup={ownerNeedsSetup}
        pinSource={ownerPinSource}
        initialError={ownerAuthNotice}
        onAuthenticated={(token) => {
          setOwnerAuthNotice(null);
          setOwnerToken(token);
        }}
      />
    );
  }

  if (isOwnerRoute && ownerToken) {
    return (
      <div className="h-dvh w-full max-w-full flex flex-col bg-[#F0F2F5] text-[#111b21] overflow-hidden">
        <header className="no-print h-13 w-full min-w-0 bg-white border-b border-black/8 px-3 sm:px-6 flex items-center justify-between gap-4 shrink-0 overflow-hidden">
          <span className="text-base sm:text-lg font-bold tracking-tight text-[#008069] whitespace-nowrap shrink-0">
            KiranaTap · Owner
          </span>

          <a
            href="/shop"
            onClick={(e) => {
              if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                navigateTo('/shop');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-black/12 bg-white hover:bg-[#F5F6F6] text-xs font-medium text-[#111b21] transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#008069]" aria-hidden="true" />
            <span>Customer /shop</span>
          </a>
        </header>

        {demoLimitMessage && (
          <div
            role="alert"
            className="no-print bg-[#FEF2F2] border-b border-[#FECACA] px-4 sm:px-6 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm font-medium text-[#991B1B] shrink-0"
          >
            <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" aria-hidden="true" />
            <span>{demoLimitMessage}</span>
          </div>
        )}

        <main className="flex-1 min-h-0 min-w-0 overflow-hidden">
          <Suspense
            fallback={
              <div className="h-full w-full flex items-center justify-center bg-[#F7F8FA]">
                <div className="flex items-center gap-2 text-sm text-[#54656f]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#008069]" aria-hidden="true" />
                  <span>Loading owner workspace...</span>
                </div>
              </div>
            }
          >
            <LazyOwnerView
              orders={ownerOrders}
              tickets={ownerTickets}
              faqs={ownerFaqs}
              approvalLog={approvalLog}
              auditLog={auditLog}
              inventory={ownerInventory}
              stockLog={stockLog}
              activeOwnerName={activeOwnerName}
              onActiveOwnerNameChange={setActiveOwnerName}
              onOrderDecision={handleOrderDecision}
              processingOrderId={processingOrderId}
              orderErrors={orderErrors}
              onSubmitOwnerReply={handleSubmitOwnerReply}
              translatingTicketId={translatingTicketId}
              ticketErrors={ticketErrors}
              onAddProduct={handleAddProduct}
              onEditProduct={handleEditProduct}
              onDeleteProduct={handleDeleteProduct}
              onUpdatePrice={handleUpdatePrice}
              onReceiveStock={handleReceiveStock}
              onImportCsv={handleImportCsv}
              onAddFaq={handleAddFaq}
              onUpdateFaq={handleUpdateFaq}
              onDeleteFaq={handleDeleteFaq}
              onRefreshLogs={loadOwnerDashboard}
              onSignOut={handleSignOutOwner}
              demoLimitReached={isDemoLimitReached}
              onGoToShop={() => navigateTo('/shop')}
            />
          </Suspense>
        </main>
      </div>
    );
  }

  // =========================================================================
  // RENDER: CUSTOMER-ONLY /shop VIEW (ZERO OWNER TABS, LINKS, OR CONTROLS)
  // =========================================================================
  const activeOrderForScreen: CustomerOrderView | null = activeOrderScreen
    ? customerOrders.find((o) => o.id === activeOrderScreen.orderId) ?? null
    : null;

  return (
    <div className="h-dvh w-full max-w-full flex flex-col bg-[#F0F2F5] text-[#111b21] overflow-hidden">
      {/* Clean Customer-Only Header (Zero Owner tabs or links) */}
      <header className="h-13 w-full min-w-0 bg-white border-b border-black/8 px-3 sm:px-6 flex items-center justify-between gap-4 shrink-0 overflow-hidden">
        <span className="text-base sm:text-lg font-bold tracking-tight text-[#008069] whitespace-nowrap shrink-0">
          KiranaTap
        </span>

        <button
          type="button"
          onClick={handleResetCustomerSession}
          title="Start a fresh order session"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-black/10 bg-white hover:bg-[#F5F6F6] text-xs font-medium text-[#54656f] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>New Order</span>
        </button>
      </header>

      {demoLimitMessage && (
        <div
          role="alert"
          className="bg-[#FEF2F2] border-b border-[#FECACA] px-4 sm:px-6 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm font-medium text-[#991B1B] shrink-0"
        >
          <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" aria-hidden="true" />
          <span>{demoLimitMessage}</span>
        </div>
      )}

      <main className="flex-1 min-h-0 min-w-0 overflow-hidden">
        <div className="h-full w-full min-w-0 flex overflow-hidden">
          {/* Desktop In-Stock Items Sidebar */}
          <aside className="hidden lg:block w-88 xl:w-96 border-r border-black/8 shrink-0 h-full overflow-hidden">
            <PriceListPanel
              items={shopCatalog}
              cart={cart}
              onIncrementCart={handleIncrementCart}
              onDecrementCart={handleDecrementCart}
              onClearCart={handleClearCart}
              onSubmitCartOrder={handleSubmitCartOrder}
              isSubmittingCart={isSubmittingCart}
              onSelectPrompt={(text) => handleSendMessage(text)}
              disabled={isSending || isDemoLimitReached}
            />
          </aside>

          {/* Main Customer Panel: Chat OR Pending Edit / Approved Review OR Demo Pay */}
          <section className="flex-1 min-w-0 h-full overflow-hidden">
            {activeOrderScreen?.mode === 'review' && activeOrderForScreen ? (
              <OrderReviewScreen
                order={activeOrderForScreen}
                catalog={shopCatalog}
                onBack={() => setActiveOrderScreen(null)}
                onUpdatePendingOrder={
                  activeOrderForScreen.status === 'pending' ? handleUpdatePendingOrder : undefined
                }
                onProceedToPay={
                  (activeOrderForScreen.status === 'approved' ||
                    activeOrderForScreen.status === 'edited_approved') &&
                  activeOrderForScreen.paymentStatus !== 'paid'
                    ? () => {
                        setPaymentError(null);
                        setActiveOrderScreen({ mode: 'pay', orderId: activeOrderForScreen.id });
                      }
                    : undefined
                }
              />
            ) : activeOrderScreen?.mode === 'pay' && activeOrderForScreen ? (
              <DemoPaymentScreen
                order={activeOrderForScreen}
                isConfirming={isConfirmingPayment}
                paymentError={paymentError}
                demoLimitReached={isDemoLimitReached}
                onBack={() => {
                  setPaymentError(null);
                  setActiveOrderScreen(null);
                }}
                onConfirmDemoPayment={() => handleConfirmDemoPayment(activeOrderForScreen.id)}
              />
            ) : (
              <ChatView
                messages={messages}
                tickets={sessionTickets}
                customerOrders={customerOrders}
                inputValue={inputValue}
                onInputChange={setInputValue}
                onSendMessage={handleSendMessage}
                onSendVoiceNote={handleSendVoiceNote}
                isSending={isSending}
                demoLimitReached={isDemoLimitReached}
                onReviewOrder={(orderId) => setActiveOrderScreen({ mode: 'review', orderId })}
                onPayOrder={(orderId) => {
                  setPaymentError(null);
                  setActiveOrderScreen({ mode: 'pay', orderId });
                }}
                onOpenPriceSheet={() => setIsMobilePriceOpen(true)}
                cartItemCount={cartSummary.itemCount}
                cartTotalFormatted={cartSummary.totalFormatted}
                cartItemsPreview={cartSummary.preview}
                onSubmitCartOrder={handleSubmitCartOrder}
                onClearCart={handleClearCart}
                isSubmittingCart={isSubmittingCart}
              />
            )}
          </section>
        </div>
      </main>

      {/* Mobile In-Stock Items Drawer */}
      {isMobilePriceOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setIsMobilePriceOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-[88%] max-w-sm h-full bg-white shadow-xl flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-black/8 shrink-0">
              <span className="text-sm font-semibold text-[#111b21]">Available Items</span>
              <button
                type="button"
                onClick={() => setIsMobilePriceOpen(false)}
                aria-label="Close items list"
                className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-black/5 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5 text-[#54656f]" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              <PriceListPanel
                items={shopCatalog}
                cart={cart}
                onIncrementCart={handleIncrementCart}
                onDecrementCart={handleDecrementCart}
                onClearCart={handleClearCart}
                onSubmitCartOrder={handleSubmitCartOrder}
                isSubmittingCart={isSubmittingCart}
                onSelectPrompt={(text) => handleSendMessage(text)}
                disabled={isSending || isDemoLimitReached}
                onCloseMobile={() => setIsMobilePriceOpen(false)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
