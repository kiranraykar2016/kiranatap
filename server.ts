import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  checkLoginRateLimit,
  claimFirstRunOwnerPin,
  clearFailedLogins,
  createOwnerSession,
  getClientIp,
  getPinAuthState,
  getValidOwnerSession,
  recordFailedLogin,
  requireOwnerSession,
  revokeOwnerSession,
  verifyOwnerPin,
} from './server/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ---------------------------------------------------------------------------
// Optional One-Time Startup Bootstrap from Firestore /inventory (Read-Only)
// ---------------------------------------------------------------------------
interface FirebaseWebConfig {
  projectId?: string;
  apiKey?: string;
  appId?: string;
  authDomain?: string;
  firestoreDatabaseId?: string;
}

type ClientFirestore = import('firebase/firestore').Firestore;
type ClientFirebaseApp = import('firebase/app').FirebaseApp;

async function createEphemeralServerFirestore(): Promise<{
  app: ClientFirebaseApp;
  db: ClientFirestore;
} | null> {
  try {
    const candidateConfigPaths = [
      path.resolve(__dirname, 'firebase-applet-config.json'),
      path.resolve(process.cwd(), 'firebase-applet-config.json'),
    ];
    const configPath = candidateConfigPaths.find((p) => fs.existsSync(p));
    if (!configPath) {
      return null;
    }
    const raw = fs.readFileSync(configPath, 'utf-8');
    const cfg = JSON.parse(raw) as FirebaseWebConfig;
    if (!cfg.projectId || !cfg.apiKey || !cfg.appId) {
      return null;
    }
    const [
      { getApps, initializeApp: initializeFirebaseClientApp },
      { getFirestore: getClientFirestore },
    ] = await Promise.all([import('firebase/app'), import('firebase/firestore')]);
    const appName = 'kiranatap-server-bootstrap';
    const existing = getApps().find((a) => a.name === appName);
    const fbApp = existing ?? initializeFirebaseClientApp(cfg, appName);
    const db = cfg.firestoreDatabaseId
      ? getClientFirestore(fbApp, cfg.firestoreDatabaseId)
      : getClientFirestore(fbApp);
    return { app: fbApp, db };
  } catch (err) {
    console.warn('[KiranaTap] Optional Firestore client initialization skipped:', err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Domain Types (Strict Customer vs. Internal Owner Separation)
// ---------------------------------------------------------------------------
type LanguageName = 'Hindi' | 'Kannada' | 'Tamil' | 'English';
type InventoryUnitKind = 'weight' | 'volume' | 'count';

interface InventoryItem {
  id: string;
  name: string;
  hindi: string;
  kannada: string;
  tamil: string;
  unit: string;
  packQuantity: number;
  packUnit: 'g' | 'ml' | 'unit';
  kind: InventoryUnitKind;
  priceRs: number;
  quantity: number;
}

/**
 * Customer-facing in-stock catalog projection.
 * Excludes out-of-stock items AND omits exact stock quantities.
 */
interface ShopCatalogItem {
  id: string;
  name: string;
  hindi: string;
  kannada: string;
  tamil: string;
  unit: string;
  packQuantity: number;
  packUnit: 'g' | 'ml' | 'unit';
  kind: InventoryUnitKind;
  priceRs: number;
  lowStock: boolean;
}

interface ShopFaq {
  id: string;
  question: string;
  answer: string;
  category: string;
  active: boolean;
  updatedAt: string;
}

type StockLogAction =
  | 'Product Added'
  | 'Product Edited'
  | 'Product Deleted'
  | 'Price Updated'
  | 'Stock Received'
  | 'CSV Import (Added)'
  | 'CSV Import (Updated)'
  | 'Order Approved';

interface StockLogEntry {
  id: string;
  itemId: string;
  itemName: string;
  unit: string;
  action: StockLogAction;
  oldQuantity: number;
  newQuantity: number;
  oldPriceRs?: number;
  newPriceRs?: number;
  timestamp: string;
  staffMember: string;
  note?: string;
}

interface ApprovalLogEntry {
  id: string;
  orderId: string;
  action: 'Approved' | 'Edited & Approved' | 'Rejected';
  approvedBy: string;
  timestamp: string;
  language: LanguageName;
  itemsSummary: string;
  totalFormatted: string;
  unknownItems: string[];
  paymentStatus?: 'unpaid' | 'paid';
  paidAt?: string;
  note?: string;
}

type AuditLogCategory = 'order' | 'inventory' | 'faq' | 'staff';

interface AuditLogEntry {
  id: string;
  category: AuditLogCategory;
  action: string;
  targetId: string;
  summary: string;
  staffMember: string;
  timestamp: string;
}

interface PublicLineItem {
  name: string;
  localizedName: string;
  quantity: number;
  unit: string;
  catalogPack: string;
  catalogPriceRs: number;
  unitConversionNote?: string;
  lineTotalRs: number;
  formattedLineTotal: string;
}

interface CalculatedLineItem extends PublicLineItem {
  itemId: string;
  stockUnitsNeeded: number;
}

interface ServerOrderQuote {
  orderId: string;
  language: LanguageName;
  quoteHeading: string;
  items: PublicLineItem[];
  unknownItems: string[];
  outOfStockItems?: string[];
  totalRs: number;
  formattedTotal: string;
  totalLabel: string;
  waitingLocalized: string;
  waitingEnglish: string;
  unknownNoticeLocalized?: string;
  outOfStockNoticeLocalized?: string;
}

interface ServerChatMessage {
  id: string;
  sender: 'customer' | 'ai' | 'owner' | 'receipt' | 'error';
  text: string;
  timestamp: string;
  language?: LanguageName;
  status?: 'FOUND' | 'NOT_FOUND' | 'ORDER_QUOTE' | 'PARTIAL_ORDER';
  ticketId?: string;
  orderId?: string;
  quote?: ServerOrderQuote;
  orderDecision?: 'approved' | 'edited_approved' | 'rejected';
  approvedOrder?: {
    orderId: string;
    items: PublicLineItem[];
    totalRs: number;
    formattedTotal: string;
    language: LanguageName;
  };
  paidReceipt?: {
    orderId: string;
    receiptId: string;
    formattedTotal: string;
    paidAt: string;
    language: LanguageName;
  };
  heard?: string;
  audioDurationSec?: number;
}

interface ServerOrderRecord {
  id: string;
  sessionId: string;
  source: 'text' | 'voice';
  transcript: string;
  language: LanguageName;
  items: PublicLineItem[];
  unknownItems: string[];
  totalRs: number;
  formattedTotal: string;
  createdAt: string;
  createdAtMs: number;
  status: 'pending' | 'approved' | 'edited_approved' | 'rejected';
  paymentStatus: 'unpaid' | 'paid';
  paidAt?: string;
  receiptId?: string;
  receiptTranslated?: string;
  decidedAt?: string;
  confirmationTranslated?: string;
  // Internal owner-only metadata (NEVER included in customer projections)
  adminMeta?: {
    decidedBy: string;
    confirmationOriginal: string;
    ownerNote?: string;
  };
}

interface ServerTicketRecord {
  id: string;
  sessionId: string;
  customerMessage: string;
  requestedItem: string;
  language: LanguageName;
  aiNotifiedMessageId: string;
  createdAt: string;
  createdAtMs: number;
  status: 'pending' | 'replied';
  ownerReplyOriginal?: string;
  ownerReplyTranslated?: string;
  repliedAt?: string;
}

// ---------------------------------------------------------------------------
// Formatting & Unit Normalization Utilities
// ---------------------------------------------------------------------------
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatServerTime(date = new Date()): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatChatTime(date = new Date()): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatRs(amount: number): string {
  const rounded = round2(amount);
  return Number.isInteger(rounded) ? `Rs ${rounded}` : `Rs ${rounded.toFixed(2)}`;
}

function formatQuantity(qty: number): string {
  const rounded = Math.round(qty * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function isValidSessionId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{16,80}$/.test(value);
}

function makeServerId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeInventoryId(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || `item-${Date.now().toString(36)}`;
}

function parseUnitSpec(rawUnit: string): {
  unit: string;
  packQuantity: number;
  packUnit: 'g' | 'ml' | 'unit';
  kind: InventoryUnitKind;
} {
  const trimmed = rawUnit.trim().slice(0, 30) || '1 pack';
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+)?$/);

  if (match) {
    const num = Number(match[1]);
    const suffix = (match[2] || '').toLowerCase();
    const safeNum = Number.isFinite(num) && num > 0 ? num : 1;

    if (
      suffix === 'kg' ||
      suffix === 'kgs' ||
      suffix === 'kilo' ||
      suffix === 'kilos' ||
      suffix === 'kilogram' ||
      suffix === 'kilograms'
    ) {
      return {
        unit: `${formatQuantity(safeNum)}kg`,
        packQuantity: round2(safeNum * 1000),
        packUnit: 'g',
        kind: 'weight',
      };
    }
    if (suffix === 'g' || suffix === 'gm' || suffix === 'gms' || suffix === 'gram' || suffix === 'grams') {
      return {
        unit: `${formatQuantity(safeNum)}g`,
        packQuantity: round2(safeNum),
        packUnit: 'g',
        kind: 'weight',
      };
    }
    if (
      suffix === 'l' ||
      suffix === 'lt' ||
      suffix === 'ltr' ||
      suffix === 'ltrs' ||
      suffix === 'liter' ||
      suffix === 'liters' ||
      suffix === 'litre' ||
      suffix === 'litres'
    ) {
      return {
        unit: `${formatQuantity(safeNum)}L`,
        packQuantity: round2(safeNum * 1000),
        packUnit: 'ml',
        kind: 'volume',
      };
    }
    if (suffix === 'ml' || suffix === 'mls' || suffix === 'milliliter' || suffix === 'millilitre') {
      return {
        unit: `${formatQuantity(safeNum)}ml`,
        packQuantity: round2(safeNum),
        packUnit: 'ml',
        kind: 'volume',
      };
    }
    return {
      unit: trimmed,
      packQuantity: safeNum,
      packUnit: 'unit',
      kind: 'count',
    };
  }

  const lower = trimmed.toLowerCase();
  if (lower === 'kg' || lower === 'kilo' || lower === 'kilogram') {
    return { unit: '1kg', packQuantity: 1000, packUnit: 'g', kind: 'weight' };
  }
  if (lower === 'g' || lower === 'gm' || lower === 'gram') {
    return { unit: '1g', packQuantity: 1, packUnit: 'g', kind: 'weight' };
  }
  if (lower === 'l' || lower === 'ltr' || lower === 'litre' || lower === 'liter') {
    return { unit: '1L', packQuantity: 1000, packUnit: 'ml', kind: 'volume' };
  }
  if (lower === 'ml') {
    return { unit: '1ml', packQuantity: 1, packUnit: 'ml', kind: 'volume' };
  }

  return {
    unit: trimmed,
    packQuantity: 1,
    packUnit: 'unit',
    kind: 'count',
  };
}

// ---------------------------------------------------------------------------
// Authoritative Server Stores
// ---------------------------------------------------------------------------
const inventoryStore: InventoryItem[] = [
  {
    id: 'sugar',
    name: 'Sugar',
    hindi: 'चीनी',
    kannada: 'ಸಕ್ಕರೆ',
    tamil: 'சர்க்கரை',
    unit: '1kg',
    packQuantity: 1000,
    packUnit: 'g',
    kind: 'weight',
    priceRs: 45,
    quantity: 20,
  },
  {
    id: 'rice',
    name: 'Rice',
    hindi: 'चावल',
    kannada: 'ಅಕ್ಕಿ',
    tamil: 'அரிசி',
    unit: '1kg',
    packQuantity: 1000,
    packUnit: 'g',
    kind: 'weight',
    priceRs: 60,
    quantity: 15,
  },
  {
    id: 'tea',
    name: 'Tea',
    hindi: 'चाय पत्ती',
    kannada: 'ಚಹಾ',
    tamil: 'தேயிலை',
    unit: '250g',
    packQuantity: 250,
    packUnit: 'g',
    kind: 'weight',
    priceRs: 80,
    quantity: 4,
  },
  {
    id: 'milk',
    name: 'Milk',
    hindi: 'दूध',
    kannada: 'ಹಾಲು',
    tamil: 'பால்',
    unit: '1L',
    packQuantity: 1000,
    packUnit: 'ml',
    kind: 'volume',
    priceRs: 30,
    quantity: 10,
  },
];

const faqStore: ShopFaq[] = [
  {
    id: 'faq-hours',
    question: 'What are KiranaTap shop timings?',
    answer: 'KiranaTap is open daily from 7:00 AM to 10:00 PM for walk-in pickup orders.',
    category: 'Timings',
    active: true,
    updatedAt: formatServerTime(),
  },
  {
    id: 'faq-pickup',
    question: 'How does pickup token ordering work?',
    answer:
      'Add items or send a message/voice note to get your Pickup Token ID. Once confirmed by the shop, show your Pickup Token at the counter to collect your order.',
    category: 'Orders',
    active: true,
    updatedAt: formatServerTime(),
  },
  {
    id: 'faq-languages',
    question: 'Which languages can I order in?',
    answer: 'You can type or speak your grocery list in Hindi, Kannada, Tamil, or English.',
    category: 'General',
    active: true,
    updatedAt: formatServerTime(),
  },
  {
    id: 'faq-payment',
    question: 'When can I pay for my order?',
    answer:
      'You can edit item quantities while your order is pending. Once the shop confirms your order, you can review the bill and pay.',
    category: 'Payment',
    active: true,
    updatedAt: formatServerTime(),
  },
];

const orderStore = new Map<string, ServerOrderRecord>();
const sessionMessagesStore = new Map<string, ServerChatMessage[]>();
const ticketStore = new Map<string, ServerTicketRecord>();
const approvalLogStore: ApprovalLogEntry[] = [];
const stockLogStore: StockLogEntry[] = [];
const auditLogStore: AuditLogEntry[] = [];

let stockLogCounter = 0;
let approvalLogCounter = 0;
let auditLogCounter = 0;
let orderCounter = 100;
let hasBootstrappedFromFirestore = false;

function nextOrderId(): string {
  orderCounter += 1;
  const suffix = Date.now().toString(36).slice(-3).toUpperCase();
  return `ORD-${orderCounter}-${suffix}`;
}

function recordStockLog(entry: Omit<StockLogEntry, 'id' | 'timestamp'>): StockLogEntry {
  stockLogCounter += 1;
  const full: StockLogEntry = {
    ...entry,
    id: `stk-${stockLogCounter}-${Date.now().toString(36)}`,
    timestamp: formatServerTime(),
  };
  stockLogStore.unshift(full);
  if (stockLogStore.length > 500) {
    stockLogStore.length = 500;
  }
  return full;
}

function recordApprovalLog(entry: Omit<ApprovalLogEntry, 'id' | 'timestamp'>): ApprovalLogEntry {
  approvalLogCounter += 1;
  const full: ApprovalLogEntry = {
    ...entry,
    id: `apr-${approvalLogCounter}-${Date.now().toString(36)}`,
    timestamp: formatServerTime(),
  };
  approvalLogStore.unshift(full);
  if (approvalLogStore.length > 500) {
    approvalLogStore.length = 500;
  }
  return full;
}

function recordAuditLog(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
  auditLogCounter += 1;
  const full: AuditLogEntry = {
    ...entry,
    id: `aud-${auditLogCounter}-${Date.now().toString(36)}`,
    timestamp: formatServerTime(),
  };
  auditLogStore.unshift(full);
  if (auditLogStore.length > 500) {
    auditLogStore.length = 500;
  }
  return full;
}

function appendSessionMessage(sessionId: string, msg: ServerChatMessage): void {
  const existing = sessionMessagesStore.get(sessionId) ?? [];
  existing.push(msg);
  if (existing.length > 200) {
    existing.splice(0, existing.length - 200);
  }
  sessionMessagesStore.set(sessionId, existing);
}

function getInventorySnapshot(): InventoryItem[] {
  return inventoryStore.map((item) => ({ ...item }));
}

/**
 * Customer-only in-stock catalog projection:
 * - Strictly excludes out-of-stock items (quantity <= 0)
 * - Strictly omits exact stock quantities; exposes only lowStock (< 5)
 */
function getShopCatalogSnapshot(): ShopCatalogItem[] {
  return inventoryStore
    .filter((item) => item.quantity > 0)
    .map((item) => ({
      id: item.id,
      name: item.name,
      hindi: item.hindi,
      kannada: item.kannada,
      tamil: item.tamil,
      unit: item.unit,
      packQuantity: item.packQuantity,
      packUnit: item.packUnit,
      kind: item.kind,
      priceRs: item.priceRs,
      lowStock: item.quantity < 5,
    }));
}

function getActiveFaqsSnapshot(): ShopFaq[] {
  return faqStore
    .filter((f) => f.active)
    .map((f) => ({
      ...f,
      question: stripStaffIdentifiers(f.question),
      answer: stripStaffIdentifiers(f.answer),
    }));
}

function getAllFaqsSnapshot(): ShopFaq[] {
  return faqStore.map((f) => ({ ...f }));
}

function toCustomerOrderView(order: ServerOrderRecord) {
  return {
    id: order.id,
    language: order.language,
    items: order.items,
    totalRs: order.totalRs,
    formattedTotal: order.formattedTotal,
    createdAt: order.createdAt,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paidAt: order.paidAt,
    receiptId: order.receiptId,
    decidedAt: order.decidedAt,
  };
}

function toOwnerOrderView(order: ServerOrderRecord) {
  return {
    id: order.id,
    sessionId: order.sessionId,
    source: order.source,
    transcript: order.transcript,
    language: order.language,
    items: order.items,
    unknownItems: order.unknownItems,
    totalRs: order.totalRs,
    formattedTotal: order.formattedTotal,
    createdAt: order.createdAt,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paidAt: order.paidAt,
    receiptId: order.receiptId,
    receiptTranslated: order.receiptTranslated,
    decidedAt: order.decidedAt,
    confirmationTranslated: order.confirmationTranslated,
    decidedBy: order.adminMeta?.decidedBy,
    confirmationOriginal: order.adminMeta?.confirmationOriginal,
    ownerNote: order.adminMeta?.ownerNote,
  };
}

function toCustomerTicketView(ticket: ServerTicketRecord) {
  return {
    id: ticket.id,
    sessionId: ticket.sessionId,
    customerMessage: ticket.customerMessage,
    requestedItem: ticket.requestedItem,
    language: ticket.language,
    aiNotifiedMessageId: ticket.aiNotifiedMessageId,
    createdAt: ticket.createdAt,
    status: ticket.status,
    ownerReplyTranslated: ticket.ownerReplyTranslated,
    repliedAt: ticket.repliedAt,
  };
}

function getCustomerSessionSnapshot(sessionId: string) {
  const messages = (sessionMessagesStore.get(sessionId) ?? []).map((m) => ({ ...m }));
  const orders = Array.from(orderStore.values())
    .filter((o) => o.sessionId === sessionId)
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .map(toCustomerOrderView);
  const tickets = Array.from(ticketStore.values())
    .filter((t) => t.sessionId === sessionId)
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .map(toCustomerTicketView);
  return { messages, orders, tickets };
}

function getOwnerDashboardSnapshot() {
  const orders = Array.from(orderStore.values())
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .map(toOwnerOrderView);
  const tickets = Array.from(ticketStore.values())
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .map((t) => ({ ...t }));
  return {
    inventory: getInventorySnapshot(),
    orders,
    tickets,
    faqs: getAllFaqsSnapshot(),
    approvalLog: approvalLogStore.map((a) => ({ ...a })),
    stockLog: stockLogStore.map((s) => ({ ...s })),
    auditLog: auditLogStore.map((a) => ({ ...a })),
  };
}

// ---------------------------------------------------------------------------
// Real-Time Server-Sent Events (SSE) Broadcasters
// ---------------------------------------------------------------------------
const shopSseClients = new Map<string, Set<express.Response>>();
const ownerSseClients = new Set<express.Response>();

function writeSseEvent(res: express.Response, eventName: string, payload: unknown): void {
  try {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
  } catch {
    // Ignore broken pipe; close handler cleans up
  }
}

function broadcastCatalogAndFaqsToShop(): void {
  const catalogPayload = { items: getShopCatalogSnapshot() };
  const faqsPayload = { faqs: getActiveFaqsSnapshot() };
  for (const clients of shopSseClients.values()) {
    for (const res of clients) {
      writeSseEvent(res, 'catalog', catalogPayload);
      writeSseEvent(res, 'faqs', faqsPayload);
    }
  }
}

function broadcastSessionUpdate(sessionId: string): void {
  const clients = shopSseClients.get(sessionId);
  if (!clients || clients.size === 0) return;
  const snap = getCustomerSessionSnapshot(sessionId);
  for (const res of clients) {
    writeSseEvent(res, 'session', snap);
  }
}

function broadcastOwnerUpdate(): void {
  if (ownerSseClients.size === 0) return;
  const payload = { updatedAt: Date.now() };
  for (const res of ownerSseClients) {
    writeSseEvent(res, 'owner_sync', payload);
  }
}

setInterval(() => {
  for (const clients of shopSseClients.values()) {
    for (const res of clients) {
      try {
        res.write(': ping\n\n');
      } catch {
        // Ignore
      }
    }
  }
  for (const res of ownerSseClients) {
    try {
      res.write(': ping\n\n');
    } catch {
      // Ignore
    }
  }
}, 25000).unref();

/**
 * Bootstraps initial inventory from public Firestore /inventory ONCE at startup
 * (if available), without overwriting subsequent server-authoritative edits.
 */
async function bootstrapInventoryFromFirestoreOnce(): Promise<void> {
  if (hasBootstrappedFromFirestore) return;
  hasBootstrappedFromFirestore = true;
  const handle = await createEphemeralServerFirestore();
  if (!handle) return;

  try {
    const {
      collection: firestoreCollection,
      getDocs: firestoreGetDocs,
      terminate: terminateFirestore,
    } = await import('firebase/firestore');
    const { deleteApp } = await import('firebase/app');

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      const snapshot = await Promise.race([
        firestoreGetDocs(firestoreCollection(handle.db, 'inventory')),
        new Promise<null>((resolve) => {
          timeoutHandle = setTimeout(() => resolve(null), 5000);
        }),
      ]);
      if (!snapshot || snapshot.empty) return;

      const synced: InventoryItem[] = [];
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data();
        const id = typeof data.id === 'string' && data.id.trim() ? data.id.trim() : docSnap.id;
        const name = typeof data.name === 'string' ? data.name.trim() : '';
        const unitRaw = typeof data.unit === 'string' && data.unit.trim() ? data.unit.trim() : '1kg';
        const priceRs = round2(Number(data.priceRs ?? 0));
        const quantity = Math.max(0, round2(Number(data.quantity ?? 0)));
        if (!id || !name || !Number.isFinite(priceRs) || priceRs <= 0) continue;

        const parsedSpec = parseUnitSpec(unitRaw);
        const packQuantity = Number(data.packQuantity ?? parsedSpec.packQuantity);
        const packUnitRaw = data.packUnit;
        const kindRaw = data.kind;

        synced.push({
          id,
          name,
          hindi: typeof data.hindi === 'string' ? data.hindi : '',
          kannada: typeof data.kannada === 'string' ? data.kannada : '',
          tamil: typeof data.tamil === 'string' ? data.tamil : '',
          unit: unitRaw,
          packQuantity:
            Number.isFinite(packQuantity) && packQuantity > 0 ? packQuantity : parsedSpec.packQuantity,
          packUnit:
            packUnitRaw === 'g' || packUnitRaw === 'ml' || packUnitRaw === 'unit'
              ? packUnitRaw
              : parsedSpec.packUnit,
          kind:
            kindRaw === 'weight' || kindRaw === 'volume' || kindRaw === 'count'
              ? kindRaw
              : parsedSpec.kind,
          priceRs,
          quantity,
        });
      }

      if (synced.length > 0) {
        synced.sort((a, b) => a.name.localeCompare(b.name));
        inventoryStore.splice(0, inventoryStore.length, ...synced);
      }
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      await terminateFirestore(handle.db).catch(() => {});
      await deleteApp(handle.app).catch(() => {});
    }
  } catch {
    // Keep default starter inventory if Firestore is unreachable
  }
}

// ---------------------------------------------------------------------------
// Strict Staff Privacy Guard (Never Leak Staff Names/Roles to Customers)
// ---------------------------------------------------------------------------
const INTERNAL_STAFF_REDACTION_PATTERNS: RegExp[] = [
  /\bRamesh\s+Kumar\b/gi,
  /\bLakshmi\s+Devi\b/gi,
  /\bKarthik\s+R\.?(?=\s|$|[),.;:-])/gi,
  /\bCounter\s+Staff\b/gi,
  /\bCo-?owner\b/gi,
  /\bShop\s+Staff\b/gi,
  /\bStaff\s+Member\b/gi,
];

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripStaffIdentifiers(text: string, actorName?: string): string {
  let cleaned = text;
  const dynamicTokens: string[] = [];

  if (actorName && actorName.trim()) {
    const trimmed = actorName.trim();
    dynamicTokens.push(trimmed);
    const parts = trimmed
      .split(/[()\-–—]+/)
      .map((part) => part.trim())
      .filter((part) => part.length >= 3);
    for (const part of parts) {
      dynamicTokens.push(part);
    }
  }

  for (const token of dynamicTokens) {
    const pattern = new RegExp(escapeRegexLiteral(token), 'gi');
    cleaned = cleaned.replace(pattern, 'the shop');
  }

  for (const pattern of INTERNAL_STAFF_REDACTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, 'the shop');
  }

  cleaned = cleaned
    .replace(/\(\s*the shop\s*\)/gi, '')
    .replace(/\bthe shop(\s*[-–—·,]\s*the shop)+\b/gi, 'the shop')
    .replace(/\bby\s+the shop\s+the shop\b/gi, 'by the shop')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();

  return cleaned;
}

// ---------------------------------------------------------------------------
// Multilingual Catalog & Deterministic Pricing Engine
// ---------------------------------------------------------------------------
function getLocalizedDisplayName(item: InventoryItem, language: LanguageName): string {
  if (language === 'Hindi' && item.hindi.trim()) {
    return `${item.hindi.trim()} (${item.name})`;
  }
  if (language === 'Kannada' && item.kannada.trim()) {
    return `${item.kannada.trim()} (${item.name})`;
  }
  if (language === 'Tamil' && item.tamil.trim()) {
    return `${item.tamil.trim()} (${item.name})`;
  }
  return item.name;
}

/**
 * Customer AI prompt inventory list: NEVER exposes exact stock counts!
 * Only indicates In stock, Low stock, or OUT OF STOCK.
 */
function buildLiveInventoryPromptText(): string {
  if (inventoryStore.length === 0) {
    return '(No products currently in inventory)';
  }
  return inventoryStore
    .map((item) => {
      const aliases = [item.hindi, item.kannada, item.tamil].filter(Boolean).join(', ');
      const stockLabel =
        item.quantity <= 0
          ? 'OUT OF STOCK (do not list as available)'
          : item.quantity < 5
            ? 'Low stock'
            : 'In stock';
      return `- "${item.name}" | Unit: ${item.unit} | Price: Rs ${item.priceRs} | Availability: ${stockLabel}${aliases ? ` | Names: ${aliases}` : ''}`;
    })
    .join('\n');
}

function buildLiveFaqsPromptText(): string {
  const active = getActiveFaqsSnapshot();
  if (active.length === 0) {
    return '(No custom FAQs configured)';
  }
  return active.map((f) => `- Q: ${f.question}\n  A: ${f.answer}`).join('\n');
}

const QUOTE_STRINGS: Record<
  LanguageName,
  {
    quoteHeading: string;
    totalLabel: string;
    waitingLocalized: string;
    unknownNoticePrefix: string;
    outOfStockPrefix: string;
    notFoundOnly: (itemsList: string) => string;
    outOfStockOnly: (itemsList: string) => string;
  }
> = {
  English: {
    quoteHeading: 'Order Quote',
    totalLabel: 'Estimated Total',
    waitingLocalized: 'Waiting for shop confirmation',
    unknownNoticePrefix: 'Not in price list (shop notified)',
    outOfStockPrefix: 'Currently out of stock',
    notFoundOnly: (itemsList) =>
      `Sorry, ${itemsList} is not in our current list. The shop has been notified and will reply soon.`,
    outOfStockOnly: (itemsList) =>
      `Sorry, ${itemsList} is currently out of stock at KiranaTap. Please check back soon or choose another available item.`,
  },
  Hindi: {
    quoteHeading: 'ऑर्डर कोट (Order Quote)',
    totalLabel: 'कुल राशि',
    waitingLocalized: 'दुकान की पुष्टि की प्रतीक्षा है',
    unknownNoticePrefix: 'मूल्य सूची में नहीं है (दुकान को सूचित किया गया)',
    outOfStockPrefix: 'फिलहाल स्टॉक में नहीं है (Out of stock)',
    notFoundOnly: (itemsList) =>
      `माफ़ कीजिए, ${itemsList} हमारी सूची में नहीं है। दुकान को सूचित कर दिया गया है, जल्द ही उत्तर मिलेगा।`,
    outOfStockOnly: (itemsList) =>
      `माफ़ कीजिए, ${itemsList} फिलहाल KiranaTap पर स्टॉक में नहीं है। कृपया किसी अन्य उपलब्ध सामान के लिए पूछें।`,
  },
  Kannada: {
    quoteHeading: 'ಆರ್ಡರ್ ಕೋಟ್ (Order Quote)',
    totalLabel: 'ಒಟ್ಟು ಮೊತ್ತ',
    waitingLocalized: 'ಅಂಗಡಿಯ ದೃಢೀಕರಣಕ್ಕಾಗಿ ಕಾಯಲಾಗುತ್ತಿದೆ',
    unknownNoticePrefix: 'ಬೆಲೆ ಪಟ್ಟಿಯಲ್ಲಿ ಇಲ್ಲ (ಅಂಗಡಿಗೆ ತಿಳಿಸಲಾಗಿದೆ)',
    outOfStockPrefix: 'ಪ್ರಸ್ತುತ ಸ್ಟಾಕ್ ಇಲ್ಲ (Out of stock)',
    notFoundOnly: (itemsList) =>
      `ಕ್ಷಮಿಸಿ, ${itemsList} ನಮ್ಮ ಅಂಗಡಿಯ ಪಟ್ಟಿಯಲ್ಲಿ ಇಲ್ಲ. ಅಂಗಡಿಗೆ ತಿಳಿಸಲಾಗಿದೆ, ಶೀಘ್ರದಲ್ಲೇ ಉತ್ತರ ಸಿಗುತ್ತದೆ.`,
    outOfStockOnly: (itemsList) =>
      `ಕ್ಷಮಿಸಿ, ${itemsList} ಪ್ರಸ್ತುತ KiranaTap ನಲ್ಲಿ ಸ್ಟಾಕ್ ಇಲ್ಲ. ದಯವಿಟ್ಟು ಬೇರೆ ಲಭ್ಯವಿರುವ ವಸ್ತುಗಳಿಗಾಗಿ ಕೇಳಿ.`,
  },
  Tamil: {
    quoteHeading: 'ஆர்டர் மதிப்பீடு (Order Quote)',
    totalLabel: 'மொத்த தொகை',
    waitingLocalized: 'கடையின் உறுதிப்படுத்தலுக்காக காத்திருக்கிறது',
    unknownNoticePrefix: 'விலைப் பட்டியலில் இல்லை (கடைக்கு தெரிவிக்கப்பட்டது)',
    outOfStockPrefix: 'தற்போது கையிருப்பில் இல்லை (Out of stock)',
    notFoundOnly: (itemsList) =>
      `மன்னிக்கவும், ${itemsList} எங்கள் பட்டியலில் இல்லை. கடைக்கு தெரிவிக்கப்பட்டுள்ளது, விரைவில் பதில் வரும்.`,
    outOfStockOnly: (itemsList) =>
      `மன்னிக்கவும், ${itemsList} தற்போது KiranaTap-இல் கையிருப்பில் இல்லை. தயவுசெய்து வேறு பொருட்களைக் கேளுங்கள்.`,
  },
};

interface RawExtractedItem {
  name: string;
  quantity: number;
  unit: string;
}

function sanitizeCurrency(text: string): string {
  return text.replace(/₹\s*/g, 'Rs ').replace(/\bINR\s+/gi, 'Rs ');
}

function enforceMaxThreeSentences(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return cleaned;

  const sentences: string[] = [];
  let start = 0;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === '.' || ch === '!' || ch === '?' || ch === '।') {
      const prev = i > 0 ? cleaned[i - 1] : '';
      const next = i + 1 < cleaned.length ? cleaned[i + 1] : '';
      if (ch === '.' && /\d/.test(prev) && /\d/.test(next)) continue;
      if (ch === '.' && cleaned.slice(Math.max(0, i - 2), i).toLowerCase() === 'rs') continue;
      let end = i + 1;
      while (
        end < cleaned.length &&
        (cleaned[end] === '.' || cleaned[end] === '!' || cleaned[end] === '?' || cleaned[end] === '।')
      ) {
        end += 1;
      }
      const segment = cleaned.slice(start, end).trim();
      if (segment) {
        sentences.push(segment);
        if (sentences.length === 3) return sentences.join(' ');
      }
      start = end;
      i = end - 1;
    }
  }

  const trailing = cleaned.slice(start).trim();
  if (trailing && sentences.length < 3) {
    sentences.push(trailing);
  }
  return sentences.join(' ');
}

function normalizeLanguage(lang: unknown): LanguageName {
  if (typeof lang !== 'string') return 'English';
  const cleaned = lang.trim().toLowerCase();
  if (cleaned.includes('hindi')) return 'Hindi';
  if (cleaned.includes('kannada')) return 'Kannada';
  if (cleaned.includes('tamil')) return 'Tamil';
  return 'English';
}

const PHONETIC_ALIASES: Record<string, string[]> = {
  sugar: ['sugar', 'chini', 'cheeni', 'shakkar', 'sakkare', 'sarkarai'],
  rice: ['rice', 'chawal', 'akki', 'arisi'],
  tea: ['tea', 'chai', 'chai patti', 'chaha', 'theyilai'],
  milk: ['milk', 'doodh', 'dudh', 'haalu', 'paal'],
};

function resolveInventoryItem(rawName: string): InventoryItem | null {
  const n = rawName.trim().toLowerCase();
  if (!n) return null;

  for (const item of inventoryStore) {
    const candidates = [item.name, item.hindi, item.kannada, item.tamil]
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (candidates.includes(n)) return item;
  }

  for (const [canonicalLower, aliases] of Object.entries(PHONETIC_ALIASES)) {
    if (aliases.some((alias) => n === alias || n.includes(alias))) {
      const matched = inventoryStore.find((item) => item.name.toLowerCase() === canonicalLower);
      if (matched) return matched;
    }
  }

  for (const item of inventoryStore) {
    const candidates = [item.name, item.hindi, item.kannada, item.tamil]
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 2);
    if (candidates.some((c) => n.includes(c) || c.includes(n))) return item;
  }

  return null;
}

function normalizeUnitAndBaseAmount(
  item: InventoryItem,
  rawQty: number,
  rawUnit: string
): {
  quantity: number;
  normalizedUnit: string;
  baseAmount: number;
  conversionNote?: string;
} {
  const quantity = Number.isFinite(rawQty) && rawQty > 0 ? Math.min(rawQty, 10000) : 1;
  const u = (rawUnit || '').trim().toLowerCase();

  if (item.kind === 'weight') {
    if (
      u === 'kg' ||
      u === 'kgs' ||
      u === 'kilo' ||
      u === 'kilos' ||
      u === 'kilogram' ||
      u === 'kilograms' ||
      u === 'किलो' ||
      u === 'ಕೆಜಿ' ||
      u === 'கிலோ'
    ) {
      const baseAmount = quantity * 1000;
      const ratio = Math.round((baseAmount / item.packQuantity) * 1000) / 1000;
      const conversionNote =
        baseAmount !== item.packQuantity
          ? `${formatQuantity(quantity)}kg = ${ratio} × ${item.unit} @ Rs ${item.priceRs}`
          : undefined;
      return { quantity, normalizedUnit: 'kg', baseAmount, conversionNote };
    }

    if (
      u === 'g' ||
      u === 'gm' ||
      u === 'gms' ||
      u === 'gram' ||
      u === 'grams' ||
      u === 'ग्राम' ||
      u === 'ಗ್ರಾಂ' ||
      u === 'கிராம்'
    ) {
      const baseAmount = quantity;
      const ratio = Math.round((baseAmount / item.packQuantity) * 1000) / 1000;
      const conversionNote =
        baseAmount !== item.packQuantity
          ? `${formatQuantity(quantity)}g = ${ratio} × ${item.unit} @ Rs ${item.priceRs}`
          : undefined;
      return { quantity, normalizedUnit: 'g', baseAmount, conversionNote };
    }

    const baseAmount = quantity * item.packQuantity;
    const defaultUnit = item.packQuantity === 1000 ? 'kg' : 'pack';
    const conversionNote =
      quantity !== 1 ? `${formatQuantity(quantity)} × ${item.unit} @ Rs ${item.priceRs}` : undefined;
    return {
      quantity,
      normalizedUnit: defaultUnit === 'pack' ? `pack (${item.unit})` : defaultUnit,
      baseAmount,
      conversionNote,
    };
  }

  if (item.kind === 'volume') {
    if (
      u === 'l' ||
      u === 'lt' ||
      u === 'ltr' ||
      u === 'ltrs' ||
      u === 'liter' ||
      u === 'liters' ||
      u === 'litre' ||
      u === 'litres' ||
      u === 'लीटर' ||
      u === 'ಲೀಟರ್' ||
      u === 'லிட்டர்' ||
      u === 'kg'
    ) {
      const baseAmount = quantity * 1000;
      const ratio = Math.round((baseAmount / item.packQuantity) * 1000) / 1000;
      const conversionNote =
        baseAmount !== item.packQuantity
          ? `${formatQuantity(quantity)}L = ${ratio} × ${item.unit} @ Rs ${item.priceRs}`
          : undefined;
      return { quantity, normalizedUnit: 'L', baseAmount, conversionNote };
    }

    if (
      u === 'ml' ||
      u === 'mls' ||
      u === 'milliliter' ||
      u === 'milliliters' ||
      u === 'millilitre' ||
      u === 'millilitres' ||
      u === 'मिली' ||
      u === 'ಮिली' ||
      u === 'ಮಿಲಿ' ||
      u === 'மிலி' ||
      u === 'g' ||
      u === 'gm'
    ) {
      const baseAmount = quantity;
      const ratio = Math.round((baseAmount / item.packQuantity) * 1000) / 1000;
      const conversionNote =
        baseAmount !== item.packQuantity
          ? `${formatQuantity(quantity)}ml = ${ratio} × ${item.unit} @ Rs ${item.priceRs}`
          : undefined;
      return { quantity, normalizedUnit: 'ml', baseAmount, conversionNote };
    }

    const baseAmount = quantity * item.packQuantity;
    const defaultUnit = item.packQuantity === 1000 ? 'L' : 'pack';
    const conversionNote =
      quantity !== 1 ? `${formatQuantity(quantity)} × ${item.unit} @ Rs ${item.priceRs}` : undefined;
    return {
      quantity,
      normalizedUnit: defaultUnit === 'pack' ? `pack (${item.unit})` : defaultUnit,
      baseAmount,
      conversionNote,
    };
  }

  const baseAmount = quantity * item.packQuantity;
  const conversionNote =
    quantity !== 1 ? `${formatQuantity(quantity)} × ${item.unit} @ Rs ${item.priceRs}` : undefined;
  return {
    quantity,
    normalizedUnit: `pack (${item.unit})`,
    baseAmount,
    conversionNote,
  };
}

function calculateOrderInServerCode(
  rawItems: RawExtractedItem[],
  language: LanguageName,
  options?: { filterOutOfStock?: boolean }
): {
  items: CalculatedLineItem[];
  unmatchedNames: string[];
  outOfStockItems: string[];
  totalRs: number;
  formattedTotal: string;
} {
  const items: CalculatedLineItem[] = [];
  const unmatchedNames: string[] = [];
  const outOfStockItems: string[] = [];

  for (const raw of rawItems) {
    if (!raw || typeof raw.name !== 'string' || !raw.name.trim()) continue;
    const invItem = resolveInventoryItem(raw.name);
    if (!invItem) {
      unmatchedNames.push(raw.name.trim());
      continue;
    }

    if (options?.filterOutOfStock && invItem.quantity <= 0) {
      outOfStockItems.push(getLocalizedDisplayName(invItem, language));
      continue;
    }

    const parsedQty = typeof raw.quantity === 'number' ? raw.quantity : Number(raw.quantity);
    const { quantity, normalizedUnit, baseAmount, conversionNote } = normalizeUnitAndBaseAmount(
      invItem,
      parsedQty,
      typeof raw.unit === 'string' ? raw.unit : ''
    );

    const multiplier = baseAmount / invItem.packQuantity;
    const lineTotalRs = round2(multiplier * invItem.priceRs);
    const stockUnitsNeeded = round2(multiplier);

    items.push({
      itemId: invItem.id,
      name: invItem.name,
      localizedName: getLocalizedDisplayName(invItem, language),
      quantity,
      unit: normalizedUnit,
      catalogPack: invItem.unit,
      catalogPriceRs: invItem.priceRs,
      unitConversionNote: conversionNote,
      lineTotalRs,
      formattedLineTotal: formatRs(lineTotalRs),
      stockUnitsNeeded,
    });
  }

  const totalRs = round2(items.reduce((sum, item) => sum + item.lineTotalRs, 0));
  return {
    items,
    unmatchedNames,
    outOfStockItems,
    totalRs,
    formattedTotal: formatRs(totalRs),
  };
}

function stripInternalLineFields(items: CalculatedLineItem[]): PublicLineItem[] {
  return items.map(({ itemId: _id, stockUnitsNeeded: _units, ...publicFields }) => publicFields);
}

function summarizePublicItems(items: PublicLineItem[]): string {
  if (items.length === 0) return 'No items';
  return items
    .map(
      (i) =>
        `${i.name} ${formatQuantity(i.quantity)}${i.unit.startsWith('pack') ? ` ${i.unit}` : i.unit} (${i.formattedLineTotal})`
    )
    .join(', ');
}

function buildQuoteAndReply(
  language: LanguageName,
  items: CalculatedLineItem[],
  unknownItems: string[],
  outOfStockItems: string[],
  totalRs: number,
  formattedTotal: string
) {
  const strings = QUOTE_STRINGS[language];
  const orderId = nextOrderId();
  const publicItems = stripInternalLineFields(items);

  const quote: ServerOrderQuote = {
    orderId,
    language,
    quoteHeading: strings.quoteHeading,
    items: publicItems,
    unknownItems,
    outOfStockItems: outOfStockItems.length > 0 ? outOfStockItems : undefined,
    totalRs,
    formattedTotal,
    totalLabel: strings.totalLabel,
    waitingLocalized: strings.waitingLocalized,
    waitingEnglish: 'Waiting for shop confirmation',
    unknownNoticeLocalized:
      unknownItems.length > 0 ? `${strings.unknownNoticePrefix}: ${unknownItems.join(', ')}` : undefined,
    outOfStockNoticeLocalized:
      outOfStockItems.length > 0
        ? `${strings.outOfStockPrefix}: ${outOfStockItems.join(', ')}`
        : undefined,
  };

  const lines = publicItems.map(
    (item) =>
      `• ${item.localizedName} (${formatQuantity(item.quantity)}${item.unit.startsWith('pack') ? ` ${item.unit}` : item.unit}) = ${item.formattedLineTotal}`
  );
  const summaryParts = [
    `${strings.quoteHeading} (${orderId})`,
    ...lines,
    `${strings.totalLabel}: ${formattedTotal}`,
  ];
  if (outOfStockItems.length > 0) {
    summaryParts.push(`${strings.outOfStockPrefix}: ${outOfStockItems.join(', ')}`);
  }
  if (unknownItems.length > 0) {
    summaryParts.push(`${strings.unknownNoticePrefix}: ${unknownItems.join(', ')}`);
  }
  summaryParts.push(strings.waitingLocalized);

  return {
    orderId,
    quote,
    reply: summaryParts.join('\n'),
  };
}

// ---------------------------------------------------------------------------
// Gemini Client & Extraction Pipeline
// ---------------------------------------------------------------------------
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Please set it in Settings > Secrets.'
    ) as Error & { statusCode?: number };
    err.statusCode = 500;
    throw err;
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractRealError(err: unknown): { statusCode: number; message: string } {
  if (err && typeof err === 'object') {
    const anyErr = err as {
      status?: number;
      statusCode?: number;
      message?: string;
      code?: number | string;
    };
    let statusCode =
      typeof anyErr.statusCode === 'number'
        ? anyErr.statusCode
        : typeof anyErr.status === 'number'
          ? anyErr.status
          : 500;
    let rawMessage =
      typeof anyErr.message === 'string' && anyErr.message.trim()
        ? anyErr.message.trim()
        : String(err);

    try {
      const parsed = JSON.parse(rawMessage);
      if (parsed?.error?.message) {
        if (typeof parsed.error.code === 'number') {
          statusCode = parsed.error.code;
        }
        const statusLabel = parsed.error.status ? `${parsed.error.status}: ` : '';
        rawMessage = `${statusLabel}${parsed.error.message}`;
      }
    } catch {
      // Keep original error message
    }

    if (statusCode < 400 || statusCode > 599) {
      statusCode = 500;
    }
    return { statusCode, message: rawMessage };
  }

  return {
    statusCode: 500,
    message: typeof err === 'string' && err.trim() ? err : 'Unknown Gemini API error',
  };
}

interface ExtractionInput {
  text?: string;
  audioBase64?: string;
  mimeType?: string;
  history?: Array<{ sender: string; text: string }>;
}

async function runUnifiedExtractionPipeline(input: ExtractionInput) {
  const ai = getGeminiClient();

  const recentHistory = Array.isArray(input.history)
    ? input.history
        .slice(-6)
        .filter(
          (h): h is { sender: string; text: string } =>
            Boolean(h && typeof h.sender === 'string' && typeof h.text === 'string')
        )
        .map((h) => `${h.sender}: ${h.text.slice(0, 300)}`)
        .join('\n')
    : '';

  const liveInventoryText = buildLiveInventoryPromptText();
  const liveFaqsText = buildLiveFaqsPromptText();
  const catalogNamesList = inventoryStore.map((item) => `"${item.name}"`).join(', ');

  const systemInstruction = `You are the multilingual shop assistant for "KiranaTap", a local grocery shop in India.

CURRENT LIVE SHOP INVENTORY (ONLY THESE PRODUCTS EXIST RIGHT NOW):
${liveInventoryText}

SHOP FAQS:
${liveFaqsText}

YOUR TASK (RETURN STRICT JSON ONLY):
1. Understand the customer's text OR audio voice note in Hindi, Kannada, Tamil, or English (including code-mixed Hinglish, Kanglish, Tanglish).
2. "heard":
   - For audio input: accurate transcript of what the customer spoke in the language/script they spoke. If silent/unintelligible, return "[Unclear audio]".
   - For text input: return the customer's exact input message.
3. "language": One of "Hindi", "Kannada", "Tamil", or "English" matching the customer's language.
4. "items": Extract EVERY product mentioned by the customer that matches ANY product in our CURRENT LIVE SHOP INVENTORY above, EVEN ACROSS LANGUAGES (Hindi, Kannada, Tamil, English, or common spellings like chini/sugar, chawal/rice, akki/rice, doodh/milk, chai/tea, etc.):
   For each matched item return { name, quantity, unit }:
   - "name" MUST be the EXACT English inventory name from the list above (${catalogNamesList || 'none'}).
   - "quantity" MUST be a positive number (parse fractions/words: "half kg" / "aadha kilo" / "ardha kg" / "arai kilo" -> quantity: 500, unit: "g"; "paav kilo" / "quarter kg" -> quantity: 250, unit: "g"; "half litre" / "aadha litre" -> quantity: 500, unit: "ml"; "1.5 kg" -> quantity: 1.5, unit: "kg").
   - "unit" MUST be one of: "g", "kg", "ml", "L", or "pack".
   - If the customer mentions a product without specifying a quantity, default to 1 pack (unit: "pack").
5. "unknown_items": List any products the customer asks for that are TRULY NOT in the CURRENT LIVE SHOP INVENTORY above. Do NOT put any product from the live inventory into unknown_items!
6. "generalReply":
   - ONLY used when BOTH "items" and "unknown_items" are empty (for example: a greeting, FAQ question about timings/payment/pickup, or asking "What items do you have?").
   - Answer strictly from the CURRENT LIVE SHOP INVENTORY (only listing items that are IN STOCK or Low stock — NEVER mention out-of-stock items as available and NEVER mention exact unit stock counts!) and the SHOP FAQS above.
   - Write a warm reply in the customer's language in AT MOST 3 short sentences using ONLY "Rs" (never "₹"). Never confirm an order.
   - STRICT STAFF PRIVACY: NEVER mention any staff name or role. Refer only to "the shop" or "KiranaTap".
   - Do NOT calculate order totals yourself — our server code computes all totals from "items".`;

  const contents = input.audioBase64
    ? {
        parts: [
          {
            inlineData: {
              mimeType: input.mimeType!,
              data: input.audioBase64,
            },
          },
          {
            text: recentHistory
              ? `Recent chat context:\n${recentHistory}\n\nTranscribe the voice note into "heard", detect "language", and extract "items" and "unknown_items" as JSON.`
              : `Transcribe the voice note into "heard", detect "language", and extract "items" and "unknown_items" as JSON.`,
          },
        ],
      }
    : recentHistory
      ? `Recent chat context:\n${recentHistory}\n\nLatest customer message:\n${input.text}`
      : `Customer message:\n${input.text}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          heard: {
            type: Type.STRING,
            description: 'Transcript of spoken audio, or the customer text message.',
          },
          language: {
            type: Type.STRING,
            description: 'One of: Hindi, Kannada, Tamil, English',
          },
          items: {
            type: Type.ARRAY,
            description: 'Matched items from the current live shop inventory.',
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                unit: { type: Type.STRING },
              },
              required: ['name', 'quantity', 'unit'],
            },
          },
          unknown_items: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          generalReply: {
            type: Type.STRING,
          },
        },
        required: ['heard', 'language', 'items', 'unknown_items', 'generalReply'],
      },
    },
  });

  const rawText = response.text?.trim();
  if (!rawText) {
    const err = new Error('Gemini returned an empty response. Please try again.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 502;
    throw err;
  }

  let parsed: {
    heard?: string;
    language?: string;
    items?: RawExtractedItem[];
    unknown_items?: string[];
    generalReply?: string;
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const err = new Error(`Gemini returned non-JSON output: ${rawText.slice(0, 200)}`) as Error & {
      statusCode?: number;
    };
    err.statusCode = 502;
    throw err;
  }

  const language = normalizeLanguage(parsed.language);
  const heard =
    typeof parsed.heard === 'string' && parsed.heard.trim()
      ? parsed.heard.trim()
      : input.text || '[Unclear audio]';

  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const rawUnknown = Array.isArray(parsed.unknown_items)
    ? parsed.unknown_items
        .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
        .map((u) => u.trim())
    : [];

  const calc = calculateOrderInServerCode(rawItems, language, { filterOutOfStock: true });

  const unknownSet = new Set<string>([...rawUnknown, ...calc.unmatchedNames]);
  const unknown_items = Array.from(unknownSet);
  const outOfStockItems = Array.from(new Set(calc.outOfStockItems));

  if (calc.items.length > 0) {
    const { orderId, quote, reply } = buildQuoteAndReply(
      language,
      calc.items,
      unknown_items,
      outOfStockItems,
      calc.totalRs,
      calc.formattedTotal
    );
    return {
      heard,
      language,
      detectedLanguage: language,
      items: stripInternalLineFields(calc.items),
      unknown_items,
      outOfStockItems,
      totalRs: calc.totalRs,
      formattedTotal: calc.formattedTotal,
      orderId,
      quote,
      reply: stripStaffIdentifiers(reply),
      status: unknown_items.length > 0 ? ('PARTIAL_ORDER' as const) : ('ORDER_QUOTE' as const),
      requestedItem: unknown_items.join(', '),
    };
  }

  if (unknown_items.length > 0) {
    const oosSuffix =
      outOfStockItems.length > 0
        ? ` ${QUOTE_STRINGS[language].outOfStockPrefix}: ${outOfStockItems.join(', ')}.`
        : '';
    return {
      heard,
      language,
      detectedLanguage: language,
      items: [],
      unknown_items,
      outOfStockItems,
      totalRs: 0,
      formattedTotal: 'Rs 0',
      orderId: null,
      quote: null,
      reply: stripStaffIdentifiers(
        `${QUOTE_STRINGS[language].notFoundOnly(unknown_items.join(', '))}${oosSuffix}`
      ),
      status: 'NOT_FOUND' as const,
      requestedItem: unknown_items.join(', '),
    };
  }

  if (outOfStockItems.length > 0) {
    return {
      heard,
      language,
      detectedLanguage: language,
      items: [],
      unknown_items: [],
      outOfStockItems,
      totalRs: 0,
      formattedTotal: 'Rs 0',
      orderId: null,
      quote: null,
      reply: stripStaffIdentifiers(QUOTE_STRINGS[language].outOfStockOnly(outOfStockItems.join(', '))),
      status: 'FOUND' as const,
      requestedItem: '',
    };
  }

  const liveInStockSummary = inventoryStore
    .filter((item) => item.quantity > 0)
    .slice(0, 6)
    .map((item) => `${item.name} ${item.unit} (Rs ${item.priceRs})`)
    .join(', ');

  const fallbackGreeting =
    typeof parsed.generalReply === 'string' && parsed.generalReply.trim()
      ? stripStaffIdentifiers(enforceMaxThreeSentences(sanitizeCurrency(parsed.generalReply.trim())))
      : `Namaste! Welcome to KiranaTap. Currently in stock: ${liveInStockSummary || 'ask us for items'}.`;

  return {
    heard,
    language,
    detectedLanguage: language,
    items: [],
    unknown_items: [],
    outOfStockItems: [],
    totalRs: 0,
    formattedTotal: 'Rs 0',
    orderId: null,
    quote: null,
    reply: fallbackGreeting,
    status: 'FOUND' as const,
    requestedItem: '',
  };
}

// ---------------------------------------------------------------------------
// Server-Side AI Cost & Rate Limits
// ---------------------------------------------------------------------------
const MAX_AI_REQUESTS_PER_MINUTE = 3;
const MAX_AI_REQUESTS_PER_DAY = 200;
const MAX_TOTAL_DEMO_REQUESTS = 300;
const MINUTE_WINDOW_MS = 60 * 1000;
const DAY_WINDOW_MS = 24 * 60 * 60 * 1000;
const VISITOR_RATE_LIMIT_KEY_PREFIX = 'daily200_v2:';

let totalAiRequestsCount = 0;
const visitorRequestTimestamps = new Map<string, number[]>();

function enforceAiCostLimits(req: express.Request, res: express.Response): boolean {
  const now = Date.now();

  if (totalAiRequestsCount >= MAX_TOTAL_DEMO_REQUESTS) {
    res.status(429).json({
      error: `Demo limit reached (${MAX_TOTAL_DEMO_REQUESTS} total AI requests). All further AI calls are stopped.`,
      code: 'DEMO_LIMIT_REACHED',
    });
    return false;
  }

  const visitorKey = `${VISITOR_RATE_LIMIT_KEY_PREFIX}${getClientIp(req)}`;
  const existing = visitorRequestTimestamps.get(visitorKey) ?? [];
  const withinDay = existing.filter((ts) => now - ts < DAY_WINDOW_MS);
  const withinMinute = withinDay.filter((ts) => now - ts < MINUTE_WINDOW_MS);

  if (withinMinute.length >= MAX_AI_REQUESTS_PER_MINUTE) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((withinMinute[0] + MINUTE_WINDOW_MS - now) / 1000)
    );
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error: `Rate limit reached: max ${MAX_AI_REQUESTS_PER_MINUTE} AI requests per minute per visitor. Please wait ${retryAfterSec}s and try again.`,
      code: 'RATE_LIMIT_MINUTE',
      retryAfterSec,
    });
    return false;
  }

  if (withinDay.length >= MAX_AI_REQUESTS_PER_DAY) {
    res.status(429).json({
      error: `Daily limit reached: max ${MAX_AI_REQUESTS_PER_DAY} AI requests per day per visitor. Please try again tomorrow.`,
      code: 'RATE_LIMIT_DAY',
    });
    return false;
  }

  withinDay.push(now);
  visitorRequestTimestamps.set(visitorKey, withinDay);
  totalAiRequestsCount += 1;

  if (visitorRequestTimestamps.size > 5000) {
    for (const [key, timestamps] of visitorRequestTimestamps.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < DAY_WINDOW_MS);
      if (fresh.length === 0) {
        visitorRequestTimestamps.delete(key);
      } else {
        visitorRequestTimestamps.set(key, fresh);
      }
    }
  }

  return true;
}

// ---------------------------------------------------------------------------
// Customer Decision Message Builder (Strictly Staff-Free)
// ---------------------------------------------------------------------------
interface CustomerDecisionMessageFields {
  orderId: string;
  action: 'approve' | 'edit_approve' | 'reject';
  itemsBulletList: string;
  formattedTotal: string;
  customerNote: string;
}

function buildCustomerDecisionSourceMessage(fields: CustomerDecisionMessageFields): string {
  let message = '';
  if (fields.action === 'approve') {
    message = `Your order ${fields.orderId} is confirmed by KiranaTap. Items: ${fields.itemsBulletList}. Total: ${fields.formattedTotal}.`;
    if (fields.customerNote) message += ` Note: ${fields.customerNote}`;
  } else if (fields.action === 'edit_approve') {
    message = `Your order ${fields.orderId} has been updated and confirmed by KiranaTap. Updated items: ${fields.itemsBulletList}. Total: ${fields.formattedTotal}.`;
    if (fields.customerNote) message += ` Note: ${fields.customerNote}`;
  } else {
    message = `Sorry, your order ${fields.orderId} could not be accepted by KiranaTap.`;
    if (fields.customerNote) message += ` Reason: ${fields.customerNote}`;
  }
  return message;
}

function buildInternalOwnerSummary(
  orderId: string,
  action: 'approve' | 'edit_approve' | 'reject',
  actedBy: string,
  itemsBulletList: string,
  formattedTotal: string,
  rawNote: string
): string {
  let summary = '';
  if (action === 'approve') {
    summary = `Order ${orderId} approved by ${actedBy}. Items: ${itemsBulletList}. Total: ${formattedTotal}.`;
    if (rawNote) summary += ` Note: ${rawNote}`;
  } else if (action === 'edit_approve') {
    summary = `Order ${orderId} edited and approved by ${actedBy}. Updated items: ${itemsBulletList}. New Total: ${formattedTotal}.`;
    if (rawNote) summary += ` Note: ${rawNote}`;
  } else {
    summary = `Order ${orderId} rejected by ${actedBy}.`;
    if (rawNote) summary += ` Reason: ${rawNote}`;
  }
  return summary;
}

// ---------------------------------------------------------------------------
// Express App Setup
// ---------------------------------------------------------------------------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// ===========================================================================
// 1. OWNER PIN AUTHENTICATION ENDPOINTS (Server-Only OWNER_PIN, Never Sent to Browser)
// ===========================================================================
app.get('/api/owner/auth/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const session = getValidOwnerSession(req);
  const pinState = getPinAuthState();
  return res.json({
    authenticated: Boolean(session),
    pinSource: pinState.pinSource,
    needsSetup: pinState.needsSetup,
    expiresAt: session ? new Date(session.expiresAt).toISOString() : undefined,
  });
});

app.post('/api/owner/auth/setup', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { pin } = req.body ?? {};
  if (typeof pin !== 'string') {
    return res.status(400).json({ error: 'PIN is required.' });
  }
  const result = claimFirstRunOwnerPin(pin);
  if (!result.ok) {
    return res.status(403).json({ error: result.error || 'Owner PIN is already configured.' });
  }
  const session = createOwnerSession();
  return res.status(201).json({
    token: session.token,
    expiresAt: new Date(session.expiresAt).toISOString(),
  });
});

app.post('/api/owner/auth/login', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ip = getClientIp(req);
  const limit = checkLoginRateLimit(ip);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec ?? 60));
    return res.status(429).json({
      error: `Too many failed PIN attempts. Please try again in ${limit.retryAfterSec ?? 60} seconds.`,
    });
  }

  const { pin } = req.body ?? {};
  if (typeof pin !== 'string' || !pin.trim()) {
    return res.status(400).json({ error: 'Owner PIN is required.' });
  }

  const pinState = getPinAuthState();
  if (pinState.needsSetup) {
    return res.status(400).json({
      error: 'Owner PIN is not set up yet. Complete first-run PIN setup or set OWNER_PIN on the server.',
      needsSetup: true,
    });
  }

  if (!verifyOwnerPin(pin)) {
    recordFailedLogin(ip);
    return res.status(401).json({ error: 'Invalid owner PIN.' });
  }

  clearFailedLogins(ip);
  const session = createOwnerSession();
  return res.json({
    token: session.token,
    expiresAt: new Date(session.expiresAt).toISOString(),
  });
});

app.post('/api/owner/auth/logout', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  revokeOwnerSession(req);
  return res.json({ ok: true });
});

// ===========================================================================
// 2. CUSTOMER-FACING /shop ENDPOINTS (In-Stock Only, Own Pending Orders Only)
// ===========================================================================
app.get('/api/shop/catalog', (_req, res) => {
  return res.json({
    items: getShopCatalogSnapshot(),
  });
});

app.get('/api/shop/faqs', (_req, res) => {
  return res.json({
    faqs: getActiveFaqsSnapshot(),
  });
});

app.get('/api/shop/session/:sessionId', (req, res) => {
  const { sessionId } = req.params;
  if (!isValidSessionId(sessionId)) {
    return res.status(400).json({ error: 'Invalid customer session ID.' });
  }
  return res.json(getCustomerSessionSnapshot(sessionId));
});

app.get('/api/shop/stream', (req, res) => {
  const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
  if (!isValidSessionId(sessionId)) {
    return res.status(400).json({ error: 'Valid sessionId query parameter is required.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let bucket = shopSseClients.get(sessionId);
  if (!bucket) {
    bucket = new Set();
    shopSseClients.set(sessionId, bucket);
  }
  bucket.add(res);

  writeSseEvent(res, 'catalog', { items: getShopCatalogSnapshot() });
  writeSseEvent(res, 'faqs', { faqs: getActiveFaqsSnapshot() });
  writeSseEvent(res, 'session', getCustomerSessionSnapshot(sessionId));

  req.on('close', () => {
    const current = shopSseClients.get(sessionId);
    if (current) {
      current.delete(res);
      if (current.size === 0) {
        shopSseClients.delete(sessionId);
      }
    }
  });
});

/**
 * Customer creates a new pending order from quick-tap "Add to order".
 * Validates stock server-side without ever revealing exact stock counts.
 */
app.post('/api/shop/orders', (req, res) => {
  const { sessionId, items } = req.body ?? {};
  if (!isValidSessionId(sessionId)) {
    return res.status(400).json({ error: 'Valid customer session ID is required.' });
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > 30) {
    return res.status(400).json({ error: 'Select at least one in-stock item to submit an order.' });
  }

  const lineItems: PublicLineItem[] = [];
  const transcriptParts: string[] = [];

  for (const entry of items) {
    const itemId = typeof entry?.itemId === 'string' ? entry.itemId.trim() : '';
    const qty = Number(entry?.quantity);
    if (!itemId || !Number.isInteger(qty) || qty <= 0 || qty > 100) {
      return res.status(400).json({ error: 'Each item must have a valid positive quantity.' });
    }
    const inv = inventoryStore.find((i) => i.id === itemId);
    if (!inv || inv.quantity <= 0) {
      return res.status(400).json({
        error: `${inv ? inv.name : 'One of the selected items'} is currently out of stock.`,
      });
    }
    if (qty > inv.quantity) {
      return res.status(400).json({
        error: `Requested quantity for ${inv.name} is not currently available. Please reduce the quantity.`,
      });
    }
    const lineTotalRs = round2(inv.priceRs * qty);
    const unitLabel = `pack (${inv.unit})`;
    lineItems.push({
      name: inv.name,
      localizedName: inv.name,
      quantity: qty,
      unit: unitLabel,
      catalogPack: inv.unit,
      catalogPriceRs: inv.priceRs,
      unitConversionNote: qty > 1 ? `${qty} × ${inv.unit} @ Rs ${inv.priceRs}` : undefined,
      lineTotalRs,
      formattedLineTotal: formatRs(lineTotalRs),
    });
    transcriptParts.push(`${qty} × ${inv.name} (${inv.unit})`);
  }

  const totalRs = round2(lineItems.reduce((sum, i) => sum + i.lineTotalRs, 0));
  const formattedTotal = formatRs(totalRs);
  const orderId = nextOrderId();
  const nowDisplay = formatChatTime();
  const transcript = transcriptParts.join(', ');

  const quote: ServerOrderQuote = {
    orderId,
    language: 'English',
    quoteHeading: 'Order Summary',
    items: lineItems,
    unknownItems: [],
    totalRs,
    formattedTotal,
    totalLabel: 'Total',
    waitingLocalized: 'Waiting for shop confirmation',
    waitingEnglish: 'Waiting for shop confirmation',
  };

  const order: ServerOrderRecord = {
    id: orderId,
    sessionId,
    source: 'text',
    transcript,
    language: 'English',
    items: lineItems,
    unknownItems: [],
    totalRs,
    formattedTotal,
    createdAt: nowDisplay,
    createdAtMs: Date.now(),
    status: 'pending',
    paymentStatus: 'unpaid',
  };

  orderStore.set(orderId, order);

  appendSessionMessage(sessionId, {
    id: makeServerId('cust'),
    sender: 'customer',
    text: `Order: ${transcript}`,
    timestamp: nowDisplay,
    language: 'English',
  });

  appendSessionMessage(sessionId, {
    id: makeServerId('ai'),
    sender: 'ai',
    text: `Order ${orderId} submitted for ${formattedTotal}. Show pickup token ${orderId} at the counter once confirmed.`,
    timestamp: nowDisplay,
    language: 'English',
    status: 'ORDER_QUOTE',
    orderId,
    quote,
  });

  broadcastSessionUpdate(sessionId);
  broadcastOwnerUpdate();

  return res.status(201).json({
    order: toCustomerOrderView(order),
  });
});

/**
 * Customer edits quantities/items on THEIR OWN pending order ONLY.
 * Rejects other sessions (403 "Not authorized") and non-pending orders (400).
 */
app.patch('/api/shop/orders/:orderId', (req, res) => {
  const { orderId } = req.params;
  const { sessionId, items } = req.body ?? {};

  if (!isValidSessionId(sessionId)) {
    return res.status(400).json({ error: 'Valid customer session ID is required.' });
  }
  const order = orderStore.get(orderId);
  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  if (order.sessionId !== sessionId) {
    return res.status(403).json({ error: 'Not authorized' });
  }
  if (order.status !== 'pending') {
    return res.status(400).json({
      error: 'Only pending orders can be edited before shop confirmation.',
    });
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > 30) {
    return res.status(400).json({ error: 'Order must keep at least one item.' });
  }

  const rawItems: RawExtractedItem[] = [];
  for (const row of items) {
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    const qty = Number(row?.quantity);
    const unit = typeof row?.unit === 'string' ? row.unit.trim() : 'pack';
    if (!name || !Number.isFinite(qty) || qty <= 0 || qty > 10000) {
      return res.status(400).json({ error: 'Each item requires a valid product and positive quantity.' });
    }
    rawItems.push({ name, quantity: qty, unit });
  }

  const calc = calculateOrderInServerCode(rawItems, order.language, { filterOutOfStock: true });
  if (calc.unmatchedNames.length > 0) {
    return res.status(400).json({
      error: `Unknown item(s): ${calc.unmatchedNames.join(', ')}.`,
    });
  }
  if (calc.outOfStockItems.length > 0) {
    return res.status(400).json({
      error: `${calc.outOfStockItems.join(', ')} is currently out of stock.`,
    });
  }
  if (calc.items.length === 0) {
    return res.status(400).json({ error: 'Order must include at least one available item.' });
  }

  // Validate stock sufficiency without revealing exact stock counts
  const neededById = new Map<string, { item: InventoryItem; needed: number }>();
  for (const line of calc.items) {
    const inv = inventoryStore.find((i) => i.id === line.itemId);
    if (!inv || inv.quantity <= 0) {
      return res.status(400).json({ error: `${line.name} is currently out of stock.` });
    }
    const prev = neededById.get(inv.id);
    neededById.set(inv.id, {
      item: inv,
      needed: round2((prev?.needed ?? 0) + line.stockUnitsNeeded),
    });
  }
  for (const { item, needed } of neededById.values()) {
    if (needed > item.quantity) {
      return res.status(400).json({
        error: `Requested quantity for ${item.name} is not currently available. Please reduce the quantity.`,
      });
    }
  }

  const publicItems = stripInternalLineFields(calc.items);
  order.items = publicItems;
  order.totalRs = calc.totalRs;
  order.formattedTotal = calc.formattedTotal;
  order.transcript = publicItems
    .map(
      (i) =>
        `${formatQuantity(i.quantity)}${i.unit.startsWith('pack') ? ` ${i.unit}` : i.unit} ${i.name}`
    )
    .join(', ');

  // Keep the quote card inside the customer's chat feed in sync
  const sessionMsgs = sessionMessagesStore.get(sessionId);
  if (sessionMsgs) {
    for (const msg of sessionMsgs) {
      if (msg.quote && msg.quote.orderId === order.id) {
        msg.quote = {
          ...msg.quote,
          items: publicItems,
          totalRs: calc.totalRs,
          formattedTotal: calc.formattedTotal,
        };
      }
    }
  }

  broadcastSessionUpdate(sessionId);
  broadcastOwnerUpdate();

  return res.json({
    order: toCustomerOrderView(order),
  });
});

app.post('/api/chat', async (req, res) => {
  try {
    const { message, history, sessionId } = req.body ?? {};
    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Customer message must be a non-empty string.' });
    }
    if (!enforceAiCostLimits(req, res)) {
      return;
    }

    const trimmedMessage = message.trim().slice(0, 1000);
    const result = await runUnifiedExtractionPipeline({
      text: trimmedMessage,
      history,
    });

    if (isValidSessionId(sessionId)) {
      persistExtractionIntoServerStore(sessionId, 'text', trimmedMessage, result);
    }

    return res.json(result);
  } catch (err) {
    const { statusCode, message } = extractRealError(err);
    return res.status(statusCode).json({ error: message });
  }
});

app.post('/api/voice-chat', async (req, res) => {
  try {
    const { audioBase64, mimeType, history, sessionId, durationSec } = req.body ?? {};
    if (typeof audioBase64 !== 'string' || !audioBase64.trim()) {
      return res.status(400).json({ error: 'Audio recording data is required.' });
    }
    if (typeof mimeType !== 'string' || !mimeType.trim()) {
      return res.status(400).json({ error: 'Audio MIME type is required.' });
    }

    const cleanMimeType = mimeType.split(';')[0].trim().toLowerCase();
    if (!cleanMimeType.startsWith('audio/')) {
      return res.status(400).json({ error: `Unsupported audio MIME type: ${mimeType}` });
    }
    if (!enforceAiCostLimits(req, res)) {
      return;
    }

    const result = await runUnifiedExtractionPipeline({
      audioBase64: audioBase64.trim(),
      mimeType: cleanMimeType,
      history,
    });

    if (isValidSessionId(sessionId)) {
      const safeDuration =
        typeof durationSec === 'number' && Number.isFinite(durationSec)
          ? Math.min(60, Math.max(1, Math.round(durationSec)))
          : undefined;
      persistExtractionIntoServerStore(sessionId, 'voice', result.heard, result, safeDuration);
    }

    return res.json(result);
  } catch (err) {
    const { statusCode, message } = extractRealError(err);
    return res.status(statusCode).json({ error: message });
  }
});

function persistExtractionIntoServerStore(
  sessionId: string,
  source: 'text' | 'voice',
  customerText: string,
  result: Awaited<ReturnType<typeof runUnifiedExtractionPipeline>>,
  audioDurationSec?: number
): void {
  const nowDisplay = formatChatTime();
  const aiMsgId = makeServerId('ai');
  let ticketId: string | undefined;
  let orderId: string | undefined;

  if (result.quote && result.quote.items.length > 0) {
    orderId = result.quote.orderId;
    const order: ServerOrderRecord = {
      id: orderId,
      sessionId,
      source,
      transcript: result.heard || customerText,
      language: result.language,
      items: result.quote.items,
      unknownItems: result.quote.unknownItems || result.unknown_items,
      totalRs: result.quote.totalRs,
      formattedTotal: result.quote.formattedTotal,
      createdAt: nowDisplay,
      createdAtMs: Date.now(),
      status: 'pending',
      paymentStatus: 'unpaid',
    };
    orderStore.set(orderId, order);
  } else if (result.status === 'NOT_FOUND') {
    ticketId = makeServerId('ticket');
    const ticket: ServerTicketRecord = {
      id: ticketId,
      sessionId,
      customerMessage: result.heard || customerText,
      requestedItem: result.requestedItem || result.unknown_items.join(', '),
      language: result.language,
      aiNotifiedMessageId: aiMsgId,
      createdAt: nowDisplay,
      createdAtMs: Date.now(),
      status: 'pending',
    };
    ticketStore.set(ticketId, ticket);
  }

  appendSessionMessage(sessionId, {
    id: makeServerId(source === 'voice' ? 'voice' : 'cust'),
    sender: 'customer',
    text: source === 'voice' ? result.heard || '[Voice note]' : customerText,
    heard: source === 'voice' ? result.heard : undefined,
    audioDurationSec,
    timestamp: nowDisplay,
    language: result.language,
  });

  appendSessionMessage(sessionId, {
    id: aiMsgId,
    sender: 'ai',
    text: result.reply,
    timestamp: nowDisplay,
    language: result.language,
    status: result.status,
    ticketId,
    orderId,
    quote: result.quote || undefined,
  });

  broadcastSessionUpdate(sessionId);
  if (orderId || ticketId) {
    broadcastOwnerUpdate();
  }
}

app.post('/api/orders/receipt', async (req, res) => {
  try {
    const { orderId, items, targetLanguage, sessionId } = req.body ?? {};
    if (typeof orderId !== 'string' || !orderId.trim()) {
      return res.status(400).json({ error: 'Order ID is required.' });
    }
    const cleanOrderId = orderId.trim().slice(0, 40);
    const existingOrder = orderStore.get(cleanOrderId);

    if (existingOrder) {
      if (!isValidSessionId(sessionId) || existingOrder.sessionId !== sessionId) {
        return res.status(403).json({ error: 'Not authorized' });
      }
      if (existingOrder.status !== 'approved' && existingOrder.status !== 'edited_approved') {
        return res.status(400).json({ error: 'Order must be confirmed by the shop before payment.' });
      }
      if (existingOrder.paymentStatus === 'paid') {
        return res.status(409).json({ error: 'This order is already paid.' });
      }
    }

    const sourceItems = existingOrder
      ? existingOrder.items.map((i) => ({ name: i.name, quantity: i.quantity, unit: i.unit }))
      : items;

    if (!Array.isArray(sourceItems) || sourceItems.length === 0) {
      return res.status(400).json({ error: 'Order items are required to generate a receipt.' });
    }
    if (!enforceAiCostLimits(req, res)) {
      return;
    }

    const language = normalizeLanguage(existingOrder?.language ?? targetLanguage);
    const calc = calculateOrderInServerCode(sourceItems as RawExtractedItem[], language);
    if (calc.items.length === 0) {
      return res.status(400).json({ error: 'No valid catalog items found for receipt.' });
    }

    const receiptId = `DEMO-${cleanOrderId.replace(/[^A-Z0-9]/gi, '')}-${Date.now().toString().slice(-4)}`;
    const itemsSummary = calc.items
      .map(
        (item) =>
          `${item.name} ${formatQuantity(item.quantity)}${item.unit.startsWith('pack') ? ` ${item.unit}` : item.unit} (${item.formattedLineTotal})`
      )
      .join(', ');

    const receiptOriginal = `Payment received (DEMO) for Order ${cleanOrderId} (Receipt ${receiptId}). Paid: ${calc.formattedTotal} for ${itemsSummary}. Thank you for shopping at KiranaTap!`;

    const ai = getGeminiClient();
    const systemInstruction = `You are a translator for "KiranaTap", a local shop in India.
Translate this simulated demo payment receipt warmly and accurately into ${language}.

MANDATORY RULES:
1. Write natural, polite ${language} (Devanagari for Hindi, Kannada script for Kannada, Tamil script for Tamil, clear Indian English for English).
2. Keep the exact Order ID, Receipt ID, quantities, and "Rs" amounts IDENTICAL. Never alter any numbers.
3. ALWAYS use "Rs" for currency. NEVER use the "₹" symbol anywhere.
4. Keep the DEMO payment mention clear and reply in AT MOST 3 short sentences.
5. STRICT STAFF PRIVACY: NEVER mention any personal staff name or job role. Refer only to "the shop" or "KiranaTap".`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Translate this payment receipt into ${language}:\n"${receiptOriginal}"`,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            translatedReceipt: { type: Type.STRING },
          },
          required: ['translatedReceipt'],
        },
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      return res.status(502).json({ error: 'Gemini returned an empty receipt translation response.' });
    }

    let parsed: { translatedReceipt?: string };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return res.status(502).json({
        error: `Gemini returned non-JSON receipt output: ${rawText.slice(0, 200)}`,
      });
    }

    if (!parsed.translatedReceipt || typeof parsed.translatedReceipt !== 'string') {
      return res.status(502).json({ error: 'Gemini receipt response did not include translatedReceipt.' });
    }

    const receiptTranslated = stripStaffIdentifiers(
      enforceMaxThreeSentences(sanitizeCurrency(parsed.translatedReceipt.trim()))
    );
    const paidAt = formatChatTime();

    if (existingOrder) {
      existingOrder.paymentStatus = 'paid';
      existingOrder.paidAt = paidAt;
      existingOrder.receiptId = receiptId;
      existingOrder.receiptTranslated = receiptTranslated;

      for (const entry of approvalLogStore) {
        if (entry.orderId === existingOrder.id && entry.action !== 'Rejected') {
          entry.paymentStatus = 'paid';
          entry.paidAt = paidAt;
        }
      }

      appendSessionMessage(existingOrder.sessionId, {
        id: makeServerId('receipt'),
        sender: 'receipt',
        text: receiptTranslated,
        language: existingOrder.language,
        orderId: existingOrder.id,
        paidReceipt: {
          orderId: existingOrder.id,
          receiptId,
          formattedTotal: existingOrder.formattedTotal,
          paidAt,
          language: existingOrder.language,
        },
        timestamp: paidAt,
      });

      broadcastSessionUpdate(existingOrder.sessionId);
      broadcastOwnerUpdate();
    }

    return res.json({
      orderId: cleanOrderId,
      receiptId,
      totalRs: calc.totalRs,
      formattedTotal: calc.formattedTotal,
      paidAt,
      receiptOriginal,
      receiptTranslated,
    });
  } catch (err) {
    const { statusCode, message } = extractRealError(err);
    return res.status(statusCode).json({ error: message });
  }
});

// ===========================================================================
// 3. OWNER-ONLY PROTECTED ENDPOINTS (ALL REQUIRE VALID OWNER SESSION -> 401 "Not authorized")
// ===========================================================================

app.get('/api/owner/dashboard', requireOwnerSession, (_req, res) => {
  return res.json(getOwnerDashboardSnapshot());
});

app.get('/api/owner/stream', requireOwnerSession, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  ownerSseClients.add(res);
  writeSseEvent(res, 'owner_sync', { updatedAt: Date.now() });

  req.on('close', () => {
    ownerSseClients.delete(res);
  });
});

app.get('/api/owner/logs', requireOwnerSession, (_req, res) => {
  return res.json({
    approvalLog: approvalLogStore.map((a) => ({ ...a })),
    stockLog: stockLogStore.map((s) => ({ ...s })),
    auditLog: auditLogStore.map((a) => ({ ...a })),
  });
});

app.get('/api/owner/audit-logs', requireOwnerSession, (_req, res) => {
  return res.json({
    auditLog: auditLogStore.map((a) => ({ ...a })),
    approvalLog: approvalLogStore.map((a) => ({ ...a })),
  });
});

app.get('/api/owner/stock-logs', requireOwnerSession, (_req, res) => {
  return res.json({
    stockLog: stockLogStore.map((s) => ({ ...s })),
  });
});

// --- Protected Inventory Endpoints (Full Stock Quantities, Add, Edit, Delete, Receive, CSV) ---
app.get('/api/inventory', requireOwnerSession, (_req, res) => {
  return res.json({
    items: getInventorySnapshot(),
    stockLog: stockLogStore.map((s) => ({ ...s })),
  });
});

app.post('/api/inventory/items', requireOwnerSession, (req, res) => {
  const { name, hindi, kannada, tamil, unit, price, quantity, staffMember } = req.body ?? {};

  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Product name is required.' });
  }
  const cleanName = name.trim().slice(0, 80);

  if (typeof unit !== 'string' || !unit.trim()) {
    return res.status(400).json({ error: 'Unit is required (e.g. 1kg, 250g, 1L, 1 pack).' });
  }
  const parsedPrice = Number(price);
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 100000) {
    return res.status(400).json({ error: 'Price must be a positive number (Rs 1 to Rs 100000).' });
  }
  const parsedQty = Number(quantity);
  if (!Number.isFinite(parsedQty) || parsedQty < 0 || parsedQty > 100000) {
    return res.status(400).json({ error: 'Starting quantity must be 0 or greater.' });
  }
  const cleanStaff =
    typeof staffMember === 'string' && staffMember.trim()
      ? staffMember.trim().slice(0, 80)
      : 'Owner';

  const existing = inventoryStore.find((i) => i.name.toLowerCase() === cleanName.toLowerCase());
  if (existing) {
    return res.status(409).json({
      error: `Product "${existing.name}" already exists in inventory. Edit its details or use Receive stock instead.`,
    });
  }

  const spec = parseUnitSpec(unit);
  let id = makeInventoryId(cleanName);
  if (inventoryStore.some((i) => i.id === id)) {
    id = `${id}-${Date.now().toString(36).slice(-4)}`;
  }

  const newItem: InventoryItem = {
    id,
    name: cleanName,
    hindi: typeof hindi === 'string' ? hindi.trim().slice(0, 80) : '',
    kannada: typeof kannada === 'string' ? kannada.trim().slice(0, 80) : '',
    tamil: typeof tamil === 'string' ? tamil.trim().slice(0, 80) : '',
    unit: spec.unit,
    packQuantity: spec.packQuantity,
    packUnit: spec.packUnit,
    kind: spec.kind,
    priceRs: round2(parsedPrice),
    quantity: round2(parsedQty),
  };

  inventoryStore.push(newItem);
  inventoryStore.sort((a, b) => a.name.localeCompare(b.name));

  recordStockLog({
    itemId: newItem.id,
    itemName: newItem.name,
    unit: newItem.unit,
    action: 'Product Added',
    oldQuantity: 0,
    newQuantity: newItem.quantity,
    newPriceRs: newItem.priceRs,
    staffMember: cleanStaff,
    note: `Added at ${formatRs(newItem.priceRs)}/${newItem.unit}`,
  });

  recordAuditLog({
    category: 'inventory',
    action: 'Product Added',
    targetId: newItem.id,
    summary: `Added ${newItem.name} (${newItem.unit}) at ${formatRs(newItem.priceRs)}, starting stock ${formatQuantity(newItem.quantity)}`,
    staffMember: cleanStaff,
  });

  broadcastCatalogAndFaqsToShop();
  broadcastOwnerUpdate();

  return res.status(201).json({
    item: { ...newItem },
    items: getInventorySnapshot(),
    stockLog: stockLogStore.map((s) => ({ ...s })),
  });
});

function handleEditProduct(req: express.Request, res: express.Response) {
  const { id } = req.params;
  const { name, hindi, kannada, tamil, unit, price, quantity, staffMember } = req.body ?? {};

  const item = inventoryStore.find((i) => i.id === id);
  if (!item) {
    return res.status(404).json({ error: 'Inventory item not found.' });
  }

  const cleanStaff =
    typeof staffMember === 'string' && staffMember.trim()
      ? staffMember.trim().slice(0, 80)
      : 'Owner';

  const nextName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : item.name;
  const conflict = inventoryStore.find(
    (i) => i.id !== item.id && i.name.toLowerCase() === nextName.toLowerCase()
  );
  if (conflict) {
    return res.status(409).json({ error: `Another product named "${conflict.name}" already exists.` });
  }

  const nextPrice = price !== undefined ? Number(price) : item.priceRs;
  if (!Number.isFinite(nextPrice) || nextPrice <= 0 || nextPrice > 100000) {
    return res.status(400).json({ error: 'Price must be a positive number (Rs 1 to Rs 100000).' });
  }

  const nextQty = quantity !== undefined ? Number(quantity) : item.quantity;
  if (!Number.isFinite(nextQty) || nextQty < 0 || nextQty > 100000) {
    return res.status(400).json({ error: 'Quantity must be 0 or greater.' });
  }

  const nextUnitRaw = typeof unit === 'string' && unit.trim() ? unit.trim() : item.unit;
  const spec = parseUnitSpec(nextUnitRaw);

  const oldQuantity = item.quantity;
  const oldPriceRs = item.priceRs;
  const oldName = item.name;

  item.name = nextName;
  if (typeof hindi === 'string') item.hindi = hindi.trim().slice(0, 80);
  if (typeof kannada === 'string') item.kannada = kannada.trim().slice(0, 80);
  if (typeof tamil === 'string') item.tamil = tamil.trim().slice(0, 80);
  item.unit = spec.unit;
  item.packQuantity = spec.packQuantity;
  item.packUnit = spec.packUnit;
  item.kind = spec.kind;
  item.priceRs = round2(nextPrice);
  item.quantity = round2(nextQty);

  inventoryStore.sort((a, b) => a.name.localeCompare(b.name));

  const noteParts: string[] = [];
  if (oldName !== item.name) noteParts.push(`Renamed ${oldName} -> ${item.name}`);
  if (oldPriceRs !== item.priceRs) {
    noteParts.push(`Price ${formatRs(oldPriceRs)} -> ${formatRs(item.priceRs)}`);
  }
  if (oldQuantity !== item.quantity) {
    noteParts.push(`Qty ${formatQuantity(oldQuantity)} -> ${formatQuantity(item.quantity)}`);
  }
  const changeNote = noteParts.join(' · ') || 'Updated product details';

  recordStockLog({
    itemId: item.id,
    itemName: item.name,
    unit: item.unit,
    action: 'Product Edited',
    oldQuantity,
    newQuantity: item.quantity,
    oldPriceRs,
    newPriceRs: item.priceRs,
    staffMember: cleanStaff,
    note: changeNote,
  });

  recordAuditLog({
    category: 'inventory',
    action: 'Product Edited',
    targetId: item.id,
    summary: `${item.name} (${item.unit}): ${changeNote}`,
    staffMember: cleanStaff,
  });

  broadcastCatalogAndFaqsToShop();
  broadcastOwnerUpdate();

  return res.json({
    item: { ...item },
    items: getInventorySnapshot(),
    stockLog: stockLogStore.map((s) => ({ ...s })),
  });
}

app.put('/api/inventory/items/:id', requireOwnerSession, handleEditProduct);
app.patch('/api/inventory/items/:id', requireOwnerSession, handleEditProduct);

app.patch('/api/inventory/items/:id/price', requireOwnerSession, (req, res) => {
  const { id } = req.params;
  const { price, staffMember } = req.body ?? {};

  const item = inventoryStore.find((i) => i.id === id);
  if (!item) {
    return res.status(404).json({ error: 'Inventory item not found.' });
  }
  const parsedPrice = Number(price);
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 100000) {
    return res.status(400).json({ error: 'Price must be a positive number (Rs 1 to Rs 100000).' });
  }
  const cleanStaff =
    typeof staffMember === 'string' && staffMember.trim()
      ? staffMember.trim().slice(0, 80)
      : 'Owner';

  const oldPriceRs = item.priceRs;
  const newPriceRs = round2(parsedPrice);
  item.priceRs = newPriceRs;

  recordStockLog({
    itemId: item.id,
    itemName: item.name,
    unit: item.unit,
    action: 'Price Updated',
    oldQuantity: item.quantity,
    newQuantity: item.quantity,
    oldPriceRs,
    newPriceRs,
    staffMember: cleanStaff,
    note: `Price changed: ${formatRs(oldPriceRs)} → ${formatRs(newPriceRs)}`,
  });

  recordAuditLog({
    category: 'inventory',
    action: 'Price Updated',
    targetId: item.id,
    summary: `${item.name} price changed ${formatRs(oldPriceRs)} → ${formatRs(newPriceRs)}`,
    staffMember: cleanStaff,
  });

  broadcastCatalogAndFaqsToShop();
  broadcastOwnerUpdate();

  return res.json({
    item: { ...item },
    items: getInventorySnapshot(),
    stockLog: stockLogStore.map((s) => ({ ...s })),
  });
});

app.delete('/api/inventory/items/:id', requireOwnerSession, (req, res) => {
  const { id } = req.params;
  const idx = inventoryStore.findIndex((i) => i.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Inventory item not found.' });
  }

  const staffMember =
    typeof req.body?.staffMember === 'string' && req.body.staffMember.trim()
      ? req.body.staffMember.trim().slice(0, 80)
      : typeof req.query.staffMember === 'string' && req.query.staffMember.trim()
        ? req.query.staffMember.trim().slice(0, 80)
        : 'Owner';

  const [removed] = inventoryStore.splice(idx, 1);

  recordStockLog({
    itemId: removed.id,
    itemName: removed.name,
    unit: removed.unit,
    action: 'Product Deleted',
    oldQuantity: removed.quantity,
    newQuantity: 0,
    oldPriceRs: removed.priceRs,
    staffMember,
    note: `Removed product (${removed.unit}, ${formatRs(removed.priceRs)})`,
  });

  recordAuditLog({
    category: 'inventory',
    action: 'Product Deleted',
    targetId: removed.id,
    summary: `Deleted ${removed.name} (${removed.unit}, was ${formatQuantity(removed.quantity)} in stock)`,
    staffMember,
  });

  broadcastCatalogAndFaqsToShop();
  broadcastOwnerUpdate();

  return res.json({
    deletedId: removed.id,
    items: getInventorySnapshot(),
    stockLog: stockLogStore.map((s) => ({ ...s })),
  });
});

app.post('/api/inventory/items/:id/receive', requireOwnerSession, (req, res) => {
  const { id } = req.params;
  const { quantityAdded, staffMember, note } = req.body ?? {};

  const item = inventoryStore.find((i) => i.id === id);
  if (!item) {
    return res.status(404).json({ error: 'Inventory item not found.' });
  }
  const parsedAdd = Number(quantityAdded);
  if (!Number.isFinite(parsedAdd) || parsedAdd <= 0 || parsedAdd > 100000) {
    return res.status(400).json({ error: 'Received quantity must be greater than 0.' });
  }
  const cleanStaff =
    typeof staffMember === 'string' && staffMember.trim()
      ? staffMember.trim().slice(0, 80)
      : 'Owner';

  const oldQuantity = item.quantity;
  const newQuantity = round2(oldQuantity + parsedAdd);
  item.quantity = newQuantity;

  const noteText =
    typeof note === 'string' && note.trim()
      ? `+${formatQuantity(parsedAdd)} ${item.unit} · ${note.trim().slice(0, 120)}`
      : `+${formatQuantity(parsedAdd)} ${item.unit} received`;

  recordStockLog({
    itemId: item.id,
    itemName: item.name,
    unit: item.unit,
    action: 'Stock Received',
    oldQuantity,
    newQuantity,
    staffMember: cleanStaff,
    note: noteText,
  });

  recordAuditLog({
    category: 'inventory',
    action: 'Stock Received',
    targetId: item.id,
    summary: `${item.name} stock ${formatQuantity(oldQuantity)} → ${formatQuantity(newQuantity)} (${noteText})`,
    staffMember: cleanStaff,
  });

  broadcastCatalogAndFaqsToShop();
  broadcastOwnerUpdate();

  return res.json({
    item: { ...item },
    items: getInventorySnapshot(),
    stockLog: stockLogStore.map((s) => ({ ...s })),
  });
});

app.post('/api/inventory/import', requireOwnerSession, (req, res) => {
  const { rows, staffMember } = req.body ?? {};

  if (!Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({ error: 'CSV import requires at least one valid product row.' });
  }
  if (rows.length > 200) {
    return res.status(400).json({ error: 'Maximum 200 rows allowed per CSV import.' });
  }
  const cleanStaff =
    typeof staffMember === 'string' && staffMember.trim()
      ? staffMember.trim().slice(0, 80)
      : 'Owner';

  const validated: Array<{
    name: string;
    hindi: string;
    kannada: string;
    tamil: string;
    unit: string;
    price: number;
    quantity: number;
  }> = [];
  const rowErrors: string[] = [];
  const seenNames = new Set<string>();

  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i] ?? {};
    const rowLabel = `Row ${i + 1}`;
    const name = typeof r.name === 'string' ? r.name.trim().slice(0, 80) : '';
    const unit = typeof r.unit === 'string' ? r.unit.trim().slice(0, 30) : '';
    const price = Number(r.price);
    const quantity = Number(r.quantity);

    if (!name) {
      rowErrors.push(`${rowLabel}: name is required.`);
      continue;
    }
    if (seenNames.has(name.toLowerCase())) {
      rowErrors.push(`${rowLabel}: duplicate product "${name}".`);
      continue;
    }
    if (!unit) {
      rowErrors.push(`${rowLabel} (${name}): unit is required.`);
      continue;
    }
    if (!Number.isFinite(price) || price <= 0 || price > 100000) {
      rowErrors.push(`${rowLabel} (${name}): price must be a positive number.`);
      continue;
    }
    if (!Number.isFinite(quantity) || quantity < 0 || quantity > 100000) {
      rowErrors.push(`${rowLabel} (${name}): quantity must be 0 or greater.`);
      continue;
    }

    seenNames.add(name.toLowerCase());
    validated.push({
      name,
      hindi: typeof r.hindi === 'string' ? r.hindi.trim().slice(0, 80) : '',
      kannada: typeof r.kannada === 'string' ? r.kannada.trim().slice(0, 80) : '',
      tamil: typeof r.tamil === 'string' ? r.tamil.trim().slice(0, 80) : '',
      unit,
      price: round2(price),
      quantity: round2(quantity),
    });
  }

  if (rowErrors.length > 0) {
    return res.status(400).json({
      error: `CSV validation failed: ${rowErrors.slice(0, 3).join(' ')}`,
      rowErrors,
    });
  }

  let addedCount = 0;
  let updatedCount = 0;

  for (const row of validated) {
    const spec = parseUnitSpec(row.unit);
    const existing = inventoryStore.find((item) => item.name.toLowerCase() === row.name.toLowerCase());

    if (existing) {
      const oldQuantity = existing.quantity;
      const oldPriceRs = existing.priceRs;
      if (row.hindi) existing.hindi = row.hindi;
      if (row.kannada) existing.kannada = row.kannada;
      if (row.tamil) existing.tamil = row.tamil;
      existing.unit = spec.unit;
      existing.packQuantity = spec.packQuantity;
      existing.packUnit = spec.packUnit;
      existing.kind = spec.kind;
      existing.priceRs = row.price;
      existing.quantity = row.quantity;
      updatedCount += 1;

      recordStockLog({
        itemId: existing.id,
        itemName: existing.name,
        unit: existing.unit,
        action: 'CSV Import (Updated)',
        oldQuantity,
        newQuantity: existing.quantity,
        oldPriceRs,
        newPriceRs: existing.priceRs,
        staffMember: cleanStaff,
        note:
          oldPriceRs !== existing.priceRs
            ? `Price ${formatRs(oldPriceRs)} → ${formatRs(existing.priceRs)}`
            : 'Updated via CSV upload',
      });
    } else {
      let id = makeInventoryId(row.name);
      if (inventoryStore.some((i) => i.id === id)) {
        id = `${id}-${Date.now().toString(36).slice(-4)}`;
      }
      const created: InventoryItem = {
        id,
        name: row.name,
        hindi: row.hindi,
        kannada: row.kannada,
        tamil: row.tamil,
        unit: spec.unit,
        packQuantity: spec.packQuantity,
        packUnit: spec.packUnit,
        kind: spec.kind,
        priceRs: row.price,
        quantity: row.quantity,
      };
      inventoryStore.push(created);
      addedCount += 1;

      recordStockLog({
        itemId: created.id,
        itemName: created.name,
        unit: created.unit,
        action: 'CSV Import (Added)',
        oldQuantity: 0,
        newQuantity: created.quantity,
        newPriceRs: created.priceRs,
        staffMember: cleanStaff,
        note: 'Added via CSV upload',
      });
    }
  }

  inventoryStore.sort((a, b) => a.name.localeCompare(b.name));

  recordAuditLog({
    category: 'inventory',
    action: 'CSV Import',
    targetId: 'inventory-csv',
    summary: `CSV upload completed: ${addedCount} added, ${updatedCount} updated`,
    staffMember: cleanStaff,
  });

  broadcastCatalogAndFaqsToShop();
  broadcastOwnerUpdate();

  return res.json({
    addedCount,
    updatedCount,
    items: getInventorySnapshot(),
    stockLog: stockLogStore.map((s) => ({ ...s })),
  });
});

// --- Protected FAQ Management Endpoints (Owner Only) ---
app.get('/api/owner/faqs', requireOwnerSession, (_req, res) => {
  return res.json({ faqs: getAllFaqsSnapshot() });
});

app.post('/api/owner/faqs', requireOwnerSession, (req, res) => {
  const { question, answer, category, active, staffMember } = req.body ?? {};
  if (typeof question !== 'string' || !question.trim()) {
    return res.status(400).json({ error: 'FAQ question is required.' });
  }
  if (typeof answer !== 'string' || !answer.trim()) {
    return res.status(400).json({ error: 'FAQ answer is required.' });
  }
  const cleanStaff =
    typeof staffMember === 'string' && staffMember.trim()
      ? staffMember.trim().slice(0, 80)
      : 'Owner';

  const cleanQuestion = stripStaffIdentifiers(question.trim().slice(0, 240), cleanStaff);
  const cleanAnswer = stripStaffIdentifiers(sanitizeCurrency(answer.trim().slice(0, 800)), cleanStaff);
  const cleanCategory =
    typeof category === 'string' && category.trim() ? category.trim().slice(0, 40) : 'General';

  const newFaq: ShopFaq = {
    id: makeServerId('faq'),
    question: cleanQuestion,
    answer: cleanAnswer,
    category: cleanCategory,
    active: active !== false,
    updatedAt: formatServerTime(),
  };

  faqStore.unshift(newFaq);

  recordAuditLog({
    category: 'faq',
    action: 'FAQ Added',
    targetId: newFaq.id,
    summary: `Added FAQ: "${newFaq.question}"`,
    staffMember: cleanStaff,
  });

  broadcastCatalogAndFaqsToShop();
  broadcastOwnerUpdate();

  return res.status(201).json({
    faq: { ...newFaq },
    faqs: getAllFaqsSnapshot(),
  });
});

app.put('/api/owner/faqs/:id', requireOwnerSession, (req, res) => {
  const { id } = req.params;
  const { question, answer, category, active, staffMember } = req.body ?? {};
  const faq = faqStore.find((f) => f.id === id);
  if (!faq) {
    return res.status(404).json({ error: 'FAQ not found.' });
  }
  const cleanStaff =
    typeof staffMember === 'string' && staffMember.trim()
      ? staffMember.trim().slice(0, 80)
      : 'Owner';

  if (typeof question === 'string' && question.trim()) {
    faq.question = stripStaffIdentifiers(question.trim().slice(0, 240), cleanStaff);
  }
  if (typeof answer === 'string' && answer.trim()) {
    faq.answer = stripStaffIdentifiers(sanitizeCurrency(answer.trim().slice(0, 800)), cleanStaff);
  }
  if (typeof category === 'string' && category.trim()) {
    faq.category = category.trim().slice(0, 40);
  }
  if (typeof active === 'boolean') {
    faq.active = active;
  }
  faq.updatedAt = formatServerTime();

  recordAuditLog({
    category: 'faq',
    action: 'FAQ Updated',
    targetId: faq.id,
    summary: `Updated FAQ: "${faq.question}" (${faq.active ? 'active' : 'hidden'})`,
    staffMember: cleanStaff,
  });

  broadcastCatalogAndFaqsToShop();
  broadcastOwnerUpdate();

  return res.json({
    faq: { ...faq },
    faqs: getAllFaqsSnapshot(),
  });
});

app.delete('/api/owner/faqs/:id', requireOwnerSession, (req, res) => {
  const { id } = req.params;
  const idx = faqStore.findIndex((f) => f.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'FAQ not found.' });
  }
  const cleanStaff =
    typeof req.body?.staffMember === 'string' && req.body.staffMember.trim()
      ? req.body.staffMember.trim().slice(0, 80)
      : 'Owner';

  const [removed] = faqStore.splice(idx, 1);

  recordAuditLog({
    category: 'faq',
    action: 'FAQ Deleted',
    targetId: removed.id,
    summary: `Deleted FAQ: "${removed.question}"`,
    staffMember: cleanStaff,
  });

  broadcastCatalogAndFaqsToShop();
  broadcastOwnerUpdate();

  return res.json({
    deletedId: removed.id,
    faqs: getAllFaqsSnapshot(),
  });
});

// --- Protected Order Decision Endpoint (Approve, Edit & Approve, Reject) ---
app.post('/api/orders/decision', requireOwnerSession, async (req, res) => {
  try {
    const {
      orderId,
      action,
      items,
      unknownItems,
      ownerNote,
      targetLanguage,
      customerTranscript,
      approvedBy,
    } = req.body ?? {};

    if (typeof orderId !== 'string' || !orderId.trim()) {
      return res.status(400).json({ error: 'Order ID is required.' });
    }
    if (action !== 'approve' && action !== 'edit_approve' && action !== 'reject') {
      return res.status(400).json({ error: 'Action must be approve, edit_approve, or reject.' });
    }
    if (typeof approvedBy !== 'string' || !approvedBy.trim()) {
      return res.status(400).json({ error: 'Owner / staff name is required for the internal audit log.' });
    }

    const cleanOrderId = orderId.trim().slice(0, 40);
    const existingOrder = orderStore.get(cleanOrderId);
    const language = normalizeLanguage(existingOrder?.language ?? targetLanguage);
    const cleanActor = approvedBy.trim().slice(0, 80);
    const rawCleanNote =
      typeof ownerNote === 'string' && ownerNote.trim()
        ? sanitizeCurrency(ownerNote.trim().slice(0, 500))
        : '';
    const safeCustomerNote = rawCleanNote ? stripStaffIdentifiers(rawCleanNote, cleanActor) : '';
    const cleanUnknown = Array.isArray(unknownItems)
      ? unknownItems.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
      : existingOrder?.unknownItems ?? [];

    const rawItems: RawExtractedItem[] = Array.isArray(items)
      ? items
      : existingOrder
        ? existingOrder.items.map((i) => ({ name: i.name, quantity: i.quantity, unit: i.unit }))
        : [];
    const calc = calculateOrderInServerCode(rawItems, language);

    if ((action === 'approve' || action === 'edit_approve') && calc.items.length === 0) {
      return res.status(400).json({
        error: 'Cannot approve an order with zero catalog items. Add an item or reject the order.',
      });
    }

    const itemsBulletList = calc.items
      .map(
        (item) =>
          `${item.name} ${formatQuantity(item.quantity)}${item.unit.startsWith('pack') ? ` ${item.unit}` : item.unit} (${item.formattedLineTotal})`
      )
      .join(', ');

    const customerFields: CustomerDecisionMessageFields = {
      orderId: cleanOrderId,
      action,
      itemsBulletList,
      formattedTotal: calc.formattedTotal,
      customerNote: safeCustomerNote,
    };
    const customerSourceMessage = buildCustomerDecisionSourceMessage(customerFields);

    const internalOwnerSummary = buildInternalOwnerSummary(
      cleanOrderId,
      action,
      cleanActor,
      itemsBulletList,
      calc.formattedTotal,
      rawCleanNote
    );

    if (!enforceAiCostLimits(req, res)) {
      return;
    }

    const ai = getGeminiClient();
    const systemInstruction = `You are a translator for "KiranaTap", a local shop in India.
Translate the shop's order status message accurately and warmly into ${language}.

MANDATORY RULES:
1. Write natural, polite ${language} (Devanagari for Hindi, Kannada script for Kannada, Tamil script for Tamil, clear Indian English for English).
2. Keep EVERY exact order ID, quantity, unit, and "Rs" price/total IDENTICAL to the source message. Do NOT recalculate or alter any numbers.
3. ALWAYS use "Rs" for currency. NEVER use the "₹" symbol anywhere.
4. Reply in AT MOST 3 short sentences.
5. STRICT STAFF PRIVACY: NEVER mention any personal staff name or job role (such as Counter Staff or Co-owner). Always refer only to "the shop" or "KiranaTap".`;

    const transcriptContext = existingOrder?.transcript || customerTranscript;
    const prompt = transcriptContext
      ? `Customer's original request (${language}): "${String(transcriptContext).slice(0, 400)}"\n\nShop order message to translate into ${language}:\n"${customerSourceMessage}"`
      : `Shop order message to translate into ${language}:\n"${customerSourceMessage}"`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            translatedMessage: { type: Type.STRING },
          },
          required: ['translatedMessage'],
        },
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      return res.status(502).json({
        error: 'Gemini returned an empty translation response for the order decision.',
      });
    }

    let parsed: { translatedMessage?: string };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return res.status(502).json({
        error: `Gemini returned non-JSON translation output: ${rawText.slice(0, 200)}`,
      });
    }

    if (!parsed.translatedMessage || typeof parsed.translatedMessage !== 'string') {
      return res.status(502).json({
        error: 'Gemini translation response did not include translatedMessage.',
      });
    }

    const safeTranslatedMessage = stripStaffIdentifiers(
      enforceMaxThreeSentences(sanitizeCurrency(parsed.translatedMessage.trim())),
      cleanActor
    );

    const stockDeductions: Array<{
      itemId: string;
      itemName: string;
      unit: string;
      oldQuantity: number;
      newQuantity: number;
      deductedUnits: number;
      note: string;
    }> = [];

    if (action === 'approve' || action === 'edit_approve') {
      for (const line of calc.items) {
        const invItem = inventoryStore.find((item) => item.id === line.itemId);
        if (!invItem) continue;
        const oldQuantity = invItem.quantity;
        const newQuantity = Math.max(0, round2(oldQuantity - line.stockUnitsNeeded));
        invItem.quantity = newQuantity;
        const deductionNote = `Order ${cleanOrderId} (-${formatQuantity(line.stockUnitsNeeded)} ${invItem.unit})`;
        stockDeductions.push({
          itemId: invItem.id,
          itemName: invItem.name,
          unit: invItem.unit,
          oldQuantity,
          newQuantity,
          deductedUnits: line.stockUnitsNeeded,
          note: deductionNote,
        });
        recordStockLog({
          itemId: invItem.id,
          itemName: invItem.name,
          unit: invItem.unit,
          action: 'Order Approved',
          oldQuantity,
          newQuantity,
          staffMember: cleanActor,
          note: deductionNote,
        });
      }
    }

    const publicItems = stripInternalLineFields(calc.items);
    const nextStatus =
      action === 'reject'
        ? ('rejected' as const)
        : action === 'edit_approve'
          ? ('edited_approved' as const)
          : ('approved' as const);
    const logAction: ApprovalLogEntry['action'] =
      action === 'reject'
        ? 'Rejected'
        : action === 'edit_approve'
          ? 'Edited & Approved'
          : 'Approved';
    const decidedAtDisplay = formatChatTime();

    if (existingOrder) {
      existingOrder.items = publicItems;
      existingOrder.totalRs = calc.totalRs;
      existingOrder.formattedTotal = calc.formattedTotal;
      existingOrder.status = nextStatus;
      existingOrder.decidedAt = decidedAtDisplay;
      existingOrder.confirmationTranslated = safeTranslatedMessage;
      existingOrder.adminMeta = {
        decidedBy: cleanActor,
        confirmationOriginal: internalOwnerSummary,
        ownerNote: rawCleanNote || undefined,
      };

      appendSessionMessage(existingOrder.sessionId, {
        id: makeServerId('decision'),
        sender: 'owner',
        text: safeTranslatedMessage,
        language: existingOrder.language,
        orderId: existingOrder.id,
        orderDecision: nextStatus,
        approvedOrder:
          nextStatus === 'rejected'
            ? undefined
            : {
                orderId: existingOrder.id,
                items: publicItems,
                totalRs: calc.totalRs,
                formattedTotal: calc.formattedTotal,
                language: existingOrder.language,
              },
        timestamp: decidedAtDisplay,
      });

      broadcastSessionUpdate(existingOrder.sessionId);
    }

    recordApprovalLog({
      orderId: cleanOrderId,
      action: logAction,
      approvedBy: cleanActor,
      language,
      itemsSummary: summarizePublicItems(publicItems),
      totalFormatted: calc.formattedTotal,
      unknownItems: cleanUnknown,
      paymentStatus: nextStatus === 'rejected' ? undefined : 'unpaid',
      note: rawCleanNote || undefined,
    });

    recordAuditLog({
      category: 'order',
      action: logAction,
      targetId: cleanOrderId,
      summary: internalOwnerSummary,
      staffMember: cleanActor,
    });

    broadcastCatalogAndFaqsToShop();
    broadcastOwnerUpdate();

    return res.json({
      customerMessage: {
        orderId: cleanOrderId,
        action,
        items: publicItems,
        unknownItems: cleanUnknown,
        totalRs: calc.totalRs,
        formattedTotal: calc.formattedTotal,
        confirmationTranslated: safeTranslatedMessage,
      },
      auditRecord: {
        orderId: cleanOrderId,
        action,
        approvedBy: cleanActor,
        decidedAt: new Date().toISOString(),
        ownerSummary: internalOwnerSummary,
      },
      stockDeductions,
      inventory: {
        items: getInventorySnapshot(),
        stockLog: stockLogStore.map((s) => ({ ...s })),
      },
    });
  } catch (err) {
    const { statusCode, message } = extractRealError(err);
    return res.status(statusCode).json({ error: message });
  }
});

// --- Protected Unlisted Inquiry Reply Endpoint ---
app.post('/api/owner-reply', requireOwnerSession, async (req, res) => {
  try {
    const { ticketId, ownerReply, targetLanguage, customerMessage, staffMember } = req.body ?? {};

    if (typeof ownerReply !== 'string' || !ownerReply.trim()) {
      return res.status(400).json({ error: 'Owner reply must be a non-empty string.' });
    }
    const existingTicket = typeof ticketId === 'string' ? ticketStore.get(ticketId) : undefined;
    const effectiveLang = existingTicket?.language ?? targetLanguage;
    if (typeof effectiveLang !== 'string' || !effectiveLang.trim()) {
      return res.status(400).json({ error: 'Target customer language is required.' });
    }
    if (!enforceAiCostLimits(req, res)) {
      return;
    }

    const cleanStaff =
      typeof staffMember === 'string' && staffMember.trim()
        ? staffMember.trim().slice(0, 80)
        : 'Owner';
    const rawReply = ownerReply.trim().slice(0, 1000);
    const cleanOwnerReply = stripStaffIdentifiers(rawReply, cleanStaff);
    const language = normalizeLanguage(effectiveLang);
    const contextMessage =
      typeof customerMessage === 'string'
        ? customerMessage.trim().slice(0, 500)
        : existingTicket?.customerMessage ?? '';

    const ai = getGeminiClient();
    const systemInstruction = `You are a translator for "KiranaTap", a local shop in India replying to a customer.

TASK:
Translate the shop's reply accurately and naturally into ${language}.
- If ${language} is Hindi, write in natural conversational Hindi (Devanagari script).
- If ${language} is Kannada, write in natural Kannada (Kannada script).
- If ${language} is Tamil, write in natural Tamil (Tamil script).
- If ${language} is English, write in polite clear Indian English.
- ALWAYS use "Rs" for currency (e.g. "Rs 90"). NEVER use the "₹" symbol.
- Keep the exact prices, quantities, and facts from the shop's reply without adding unrequested claims.
- STRICT STAFF PRIVACY: NEVER mention any personal staff name or job role (such as Counter Staff or Co-owner). Always refer only to "the shop" or "KiranaTap".
- Reply in AT MOST 3 short sentences.`;

    const prompt = contextMessage
      ? `Customer's original question (${language}): "${contextMessage}"\n\nShop reply to translate into ${language}:\n"${cleanOwnerReply}"`
      : `Shop reply to translate into ${language}:\n"${cleanOwnerReply}"`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            translatedReply: { type: Type.STRING },
          },
          required: ['translatedReply'],
        },
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      return res.status(502).json({ error: 'Gemini returned an empty translation response.' });
    }

    let parsed: { translatedReply?: string };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return res.status(502).json({
        error: `Gemini translation returned non-JSON output: ${rawText.slice(0, 200)}`,
      });
    }

    if (!parsed.translatedReply || typeof parsed.translatedReply !== 'string') {
      return res.status(502).json({
        error: 'Gemini translation response did not include translatedReply.',
      });
    }

    const translatedReply = stripStaffIdentifiers(
      enforceMaxThreeSentences(sanitizeCurrency(parsed.translatedReply.trim())),
      cleanStaff
    );
    const repliedAtDisplay = formatChatTime();

    if (existingTicket) {
      existingTicket.status = 'replied';
      existingTicket.ownerReplyOriginal = rawReply;
      existingTicket.ownerReplyTranslated = translatedReply;
      existingTicket.repliedAt = repliedAtDisplay;

      appendSessionMessage(existingTicket.sessionId, {
        id: makeServerId('reply'),
        sender: 'owner',
        text: translatedReply,
        language: existingTicket.language,
        ticketId: existingTicket.id,
        timestamp: repliedAtDisplay,
      });

      recordAuditLog({
        category: 'order',
        action: 'Inquiry Replied',
        targetId: existingTicket.id,
        summary: `Replied to inquiry for "${existingTicket.requestedItem || 'item'}": ${rawReply}`,
        staffMember: cleanStaff,
      });

      broadcastSessionUpdate(existingTicket.sessionId);
      broadcastOwnerUpdate();
    }

    return res.json({ translatedReply });
  } catch (err) {
    const { statusCode, message } = extractRealError(err);
    return res.status(statusCode).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// Start Server (Vite SPA Dev / Production Static)
// ---------------------------------------------------------------------------
process.on('unhandledRejection', (reason) => {
  console.warn('[KiranaTap] Unhandled promise rejection:', reason);
});

async function startServer() {
  if (!process.env.OWNER_PIN?.trim()) {
    console.warn(
      '[KiranaTap] Warning: OWNER_PIN is not set. Starting server anyway; owner desk will use first-run PIN setup until OWNER_PIN is configured.'
    );
  }
  if (!process.env.GEMINI_API_KEY?.trim()) {
    console.warn(
      '[KiranaTap] Warning: GEMINI_API_KEY is not set. Starting server anyway; AI endpoints will return an error until GEMINI_API_KEY is configured.'
    );
  }

  const candidateDistDirs = [
    path.resolve(__dirname, 'dist'),
    path.resolve(process.cwd(), 'dist'),
  ];
  const distDir =
    candidateDistDirs.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ??
    candidateDistDirs[0];
  const distIndex = path.join(distDir, 'index.html');
  const hasBuiltDist = fs.existsSync(distIndex);

  const isExplicitDev =
    process.env.NODE_ENV === 'development' ||
    process.argv.includes('--port') ||
    process.env.npm_lifecycle_event === 'dev';

  const isProd =
    process.env.NODE_ENV === 'production' ||
    path.basename(__filename) === 'server.js' ||
    (!isExplicitDev && hasBuiltDist);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { index: 'index.html' }));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) {
          return next();
        }
        if (fs.existsSync(distIndex)) {
          return res.sendFile(distIndex);
        }
        return res.status(404).send('Production build index.html not found.');
      });
    } else {
      console.warn(
        `[KiranaTap] Warning: Production build directory not found at ${distDir}. Run "npm run build" before starting.`
      );
    }
  }

  const defaultPort = isProd ? 8080 : 3000;
  const port = Number(process.env.PORT) || defaultPort;

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`KiranaTap server listening on http://0.0.0.0:${port}`);
    // Defer optional Firestore inventory bootstrap until after the HTTP port is bound
    // so external network latency can never block Cloud Run container startup.
    void bootstrapInventoryFromFirestoreOnce().catch((err) => {
      console.warn('[KiranaTap] Optional Firestore inventory bootstrap skipped:', err);
    });
  });

  server.on('error', (err) => {
    console.error('[KiranaTap] Server listen error:', err);
    process.exit(1);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
