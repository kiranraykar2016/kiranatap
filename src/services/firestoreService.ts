import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  Unsubscribe,
  where,
  writeBatch,
} from 'firebase/firestore';
import { CsvImportRowInput, INITIAL_INVENTORY_ITEMS } from '../constants/shopData';
import {
  BOOTSTRAPPED_OWNER_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import type {
  ApprovalLogEntry,
  AuditLogCategory,
  ChatMessage,
  CustomerOrderView,
  InventoryItem,
  InventoryUnitKind,
  LanguageName,
  OrderLineItem,
  OwnerTicket,
  PendingOrder,
  StaffAccessRecord,
  StaffAccessRole,
  StockLogAction,
  StockLogEntry,
} from '../types';

const SESSION_STORAGE_KEY = 'kiranatap_customer_session_id';

function clampString(val: string | undefined | null, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function makeDocId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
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

function formatQtyNum(n: number): string {
  const rounded = round2(n);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '');
}

export function parseUnitSpecClient(rawUnit: string): {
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
        unit: `${formatQtyNum(safeNum)}kg`,
        packQuantity: round2(safeNum * 1000),
        packUnit: 'g',
        kind: 'weight',
      };
    }
    if (
      suffix === 'g' ||
      suffix === 'gm' ||
      suffix === 'gms' ||
      suffix === 'gram' ||
      suffix === 'grams'
    ) {
      return {
        unit: `${formatQtyNum(safeNum)}g`,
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
        unit: `${formatQtyNum(safeNum)}L`,
        packQuantity: round2(safeNum * 1000),
        packUnit: 'ml',
        kind: 'volume',
      };
    }
    if (
      suffix === 'ml' ||
      suffix === 'mls' ||
      suffix === 'milliliter' ||
      suffix === 'millilitre'
    ) {
      return {
        unit: `${formatQtyNum(safeNum)}ml`,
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

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  return stripUndefinedDeep(obj);
}

function getMillis(ts: unknown): number {
  if (!ts) return 0;
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

function formatNowTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function buildInventoryDocPayload(item: InventoryItem, override?: Partial<InventoryItem>) {
  const merged = { ...item, ...override };
  return {
    id: clampString(merged.id, 128),
    name: clampString(merged.name, 80),
    hindi: clampString(merged.hindi, 80),
    kannada: clampString(merged.kannada, 80),
    tamil: clampString(merged.tamil, 80),
    unit: clampString(merged.unit, 30),
    packQuantity: merged.packQuantity,
    packUnit: merged.packUnit,
    kind: merged.kind,
    priceRs: round2(merged.priceRs),
    quantity: Math.max(0, round2(merged.quantity)),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildAuditLogPayload(params: {
  id: string;
  category: AuditLogCategory;
  action: string;
  targetId: string;
  summary: string;
  staffMember: string;
  actorUid: string;
  actorEmail?: string;
  timestamp: string;
}) {
  return stripUndefined({
    id: clampString(params.id, 128),
    category: params.category,
    action: clampString(params.action, 80),
    targetId: clampString(params.targetId, 200),
    summary: clampString(params.summary, 1500),
    staffMember: clampString(params.staffMember, 100),
    actorUid: clampString(params.actorUid, 128),
    actorEmail: params.actorEmail ? clampString(params.actorEmail, 200) : undefined,
    timestamp: clampString(params.timestamp, 64),
    createdAt: serverTimestamp(),
  });
}

// ---------------------------------------------------------------------------
// Customer Session ID (No login required for customers)
// ---------------------------------------------------------------------------
export function getOrCreateLocalSessionId(): string {
  try {
    const existing = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{16,80}$/.test(existing)) {
      return existing;
    }
  } catch {
    // Ignore storage errors
  }
  const fresh = makeDocId('sess') + Math.random().toString(36).slice(2, 8);
  const safe = fresh.slice(0, 40);
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, safe);
  } catch {
    // Ignore storage errors
  }
  return safe;
}

export function resetLocalSessionId(): string {
  const fresh = (makeDocId('sess') + Math.random().toString(36).slice(2, 8)).slice(0, 40);
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, fresh);
  } catch {
    // Ignore storage errors
  }
  return fresh;
}

export async function ensureSessionDoc(
  sessionId: string,
  language: LanguageName = 'English'
): Promise<void> {
  const path = `sessions/${sessionId}`;
  try {
    const ref = doc(db, 'sessions', sessionId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: sessionId,
        lastLanguage: language,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// 1. Live Inventory Subscriptions & Staff Mutations
// ---------------------------------------------------------------------------
export function subscribeInventory(
  onData: (items: InventoryItem[], hasLoadedFromServer: boolean) => void
): Unsubscribe {
  const path = 'inventory';
  return onSnapshot(
    collection(db, 'inventory'),
    (snapshot) => {
      const items: InventoryItem[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          name: String(data.name || ''),
          hindi: String(data.hindi || ''),
          kannada: String(data.kannada || ''),
          tamil: String(data.tamil || ''),
          unit: String(data.unit || '1kg'),
          packQuantity: Number(data.packQuantity || 1000),
          packUnit: (data.packUnit || 'g') as 'g' | 'ml' | 'unit',
          kind: (data.kind || 'weight') as InventoryUnitKind,
          priceRs: Number(data.priceRs || 0),
          quantity: Number(data.quantity ?? 0),
        };
      });
      items.sort((a, b) => a.name.localeCompare(b.name));
      onData(items, true);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function seedInitialInventoryIfEmpty(
  actorUid: string,
  staffMember: string
): Promise<void> {
  const path = 'inventory';
  try {
    const batch = writeBatch(db);
    const nowTime = formatNowTime();
    for (const item of INITIAL_INVENTORY_ITEMS) {
      const ref = doc(db, 'inventory', item.id);
      batch.set(ref, {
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
        quantity: item.quantity,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const logId = makeDocId('stk');
      batch.set(doc(db, 'stockLogs', logId), {
        id: logId,
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        action: 'Product Added' as StockLogAction,
        oldQuantity: 0,
        newQuantity: item.quantity,
        newPriceRs: item.priceRs,
        timestamp: nowTime,
        staffMember: clampString(staffMember, 100),
        actorUid,
        note: 'Initial KiranaTap starter inventory seeded',
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addInventoryItemToFirestore(params: {
  name: string;
  hindi: string;
  kannada: string;
  tamil: string;
  unit: string;
  price: number;
  quantity: number;
  existingItems: InventoryItem[];
  staffMember: string;
  actorUid: string;
  actorEmail?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const cleanName = clampString(params.name, 80);
  if (!cleanName) return { ok: false, error: 'Product name is required.' };
  if (!Number.isFinite(params.price) || params.price <= 0 || params.price > 100000) {
    return { ok: false, error: 'Price must be a positive number (up to Rs 100,000).' };
  }
  if (!Number.isFinite(params.quantity) || params.quantity < 0 || params.quantity > 1000000) {
    return { ok: false, error: 'Starting quantity must be 0 or greater.' };
  }

  const duplicate = params.existingItems.find(
    (i) => i.name.toLowerCase() === cleanName.toLowerCase()
  );
  if (duplicate) {
    return {
      ok: false,
      error: `"${duplicate.name}" already exists in inventory. Edit its price or use Receive stock instead.`,
    };
  }

  let itemId = makeInventoryId(cleanName);
  if (params.existingItems.some((i) => i.id === itemId)) {
    itemId = `${itemId}-${Date.now().toString(36).slice(-4)}`;
  }

  const spec = parseUnitSpecClient(params.unit);
  const priceRs = round2(params.price);
  const quantity = round2(params.quantity);
  const logId = makeDocId('stk');
  const auditId = makeDocId('aud');
  const nowTime = formatNowTime();

  const path = `inventory/${itemId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'inventory', itemId), {
      id: itemId,
      name: cleanName,
      hindi: clampString(params.hindi, 80),
      kannada: clampString(params.kannada, 80),
      tamil: clampString(params.tamil, 80),
      unit: clampString(spec.unit, 30),
      packQuantity: spec.packQuantity,
      packUnit: spec.packUnit,
      kind: spec.kind,
      priceRs,
      quantity,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'stockLogs', logId), {
      id: logId,
      itemId,
      itemName: cleanName,
      unit: clampString(spec.unit, 30),
      action: 'Product Added' as StockLogAction,
      oldQuantity: 0,
      newQuantity: quantity,
      newPriceRs: priceRs,
      timestamp: nowTime,
      staffMember: clampString(params.staffMember, 100),
      actorUid: params.actorUid,
      note: `New product added at Rs ${priceRs}/${spec.unit}`,
      createdAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'audit_logs', auditId),
      buildAuditLogPayload({
        id: auditId,
        category: 'inventory',
        action: 'Product Added',
        targetId: itemId,
        summary: `Added ${cleanName} (${spec.unit}) at Rs ${priceRs}, starting stock ${quantity}`,
        staffMember: params.staffMember,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        timestamp: nowTime,
      })
    );
    await batch.commit();
    return { ok: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateInventoryPriceInFirestore(params: {
  item: InventoryItem;
  newPrice: number;
  staffMember: string;
  actorUid: string;
  actorEmail?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!Number.isFinite(params.newPrice) || params.newPrice <= 0 || params.newPrice > 100000) {
    return { ok: false, error: 'Price must be a positive number (up to Rs 100,000).' };
  }
  const nextPrice = round2(params.newPrice);
  const logId = makeDocId('stk');
  const auditId = makeDocId('aud');
  const nowTime = formatNowTime();
  const path = `inventory/${params.item.id}`;

  try {
    const invRef = doc(db, 'inventory', params.item.id);
    const invSnap = await getDoc(invRef);
    const batch = writeBatch(db);
    if (invSnap.exists()) {
      batch.update(invRef, {
        priceRs: nextPrice,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(invRef, buildInventoryDocPayload(params.item, { priceRs: nextPrice }));
    }
    batch.set(doc(db, 'stockLogs', logId), {
      id: logId,
      itemId: params.item.id,
      itemName: clampString(params.item.name, 80),
      unit: clampString(params.item.unit, 30),
      action: 'Price Updated' as StockLogAction,
      oldQuantity: params.item.quantity,
      newQuantity: params.item.quantity,
      oldPriceRs: params.item.priceRs,
      newPriceRs: nextPrice,
      timestamp: nowTime,
      staffMember: clampString(params.staffMember, 100),
      actorUid: params.actorUid,
      note: `Price changed Rs ${params.item.priceRs} -> Rs ${nextPrice}`,
      createdAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'audit_logs', auditId),
      buildAuditLogPayload({
        id: auditId,
        category: 'inventory',
        action: 'Price Updated',
        targetId: params.item.id,
        summary: `${params.item.name} price changed Rs ${params.item.priceRs} -> Rs ${nextPrice}`,
        staffMember: params.staffMember,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        timestamp: nowTime,
      })
    );
    await batch.commit();
    return { ok: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function receiveInventoryStockInFirestore(params: {
  item: InventoryItem;
  quantityAdded: number;
  note?: string;
  staffMember: string;
  actorUid: string;
  actorEmail?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (
    !Number.isFinite(params.quantityAdded) ||
    params.quantityAdded <= 0 ||
    params.quantityAdded > 100000
  ) {
    return { ok: false, error: 'Received quantity must be a positive number.' };
  }
  const added = round2(params.quantityAdded);
  const newQuantity = round2(params.item.quantity + added);
  const logId = makeDocId('stk');
  const auditId = makeDocId('aud');
  const nowTime = formatNowTime();
  const path = `inventory/${params.item.id}`;

  try {
    const invRef = doc(db, 'inventory', params.item.id);
    const invSnap = await getDoc(invRef);
    const batch = writeBatch(db);
    if (invSnap.exists()) {
      batch.update(invRef, {
        quantity: newQuantity,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(invRef, buildInventoryDocPayload(params.item, { quantity: newQuantity }));
    }
    batch.set(
      doc(db, 'stockLogs', logId),
      stripUndefined({
        id: logId,
        itemId: params.item.id,
        itemName: clampString(params.item.name, 80),
        unit: clampString(params.item.unit, 30),
        action: 'Stock Received' as StockLogAction,
        oldQuantity: params.item.quantity,
        newQuantity,
        timestamp: nowTime,
        staffMember: clampString(params.staffMember, 100),
        actorUid: params.actorUid,
        note: clampString(
          params.note || `Received +${formatQtyNum(added)} ${params.item.unit}`,
          400
        ),
        createdAt: serverTimestamp(),
      })
    );
    batch.set(
      doc(db, 'audit_logs', auditId),
      buildAuditLogPayload({
        id: auditId,
        category: 'inventory',
        action: 'Stock Received',
        targetId: params.item.id,
        summary: `${params.item.name} stock ${params.item.quantity} -> ${newQuantity} (+${formatQtyNum(added)} ${params.item.unit})`,
        staffMember: params.staffMember,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        timestamp: nowTime,
      })
    );
    await batch.commit();
    return { ok: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function importInventoryCsvToFirestore(params: {
  rows: CsvImportRowInput[];
  existingItems: InventoryItem[];
  persistedInventoryIds?: Set<string>;
  staffMember: string;
  actorUid: string;
  actorEmail?: string;
}): Promise<{ ok: boolean; addedCount?: number; updatedCount?: number; error?: string }> {
  if (!Array.isArray(params.rows) || params.rows.length === 0) {
    return { ok: false, error: 'CSV has no rows to import.' };
  }
  if (params.rows.length > 200) {
    return { ok: false, error: 'CSV import supports up to 200 items at once.' };
  }

  const byLowerName = new Map<string, InventoryItem>();
  const usedIds = new Set<string>();
  const persistedIds = new Set<string>(params.persistedInventoryIds ?? []);
  for (const item of params.existingItems) {
    byLowerName.set(item.name.toLowerCase(), item);
    usedIds.add(item.id);
  }

  let addedCount = 0;
  let updatedCount = 0;
  const nowTime = formatNowTime();
  const cleanStaff = clampString(params.staffMember, 100);

  // Process in chunks of 100 rows (= ~200 writes per batch, safely below 500 Firestore batch cap)
  const CHUNK_SIZE = 100;
  const path = 'inventory';

  try {
    for (let offset = 0; offset < params.rows.length; offset += CHUNK_SIZE) {
      const chunk = params.rows.slice(offset, offset + CHUNK_SIZE);
      const batch = writeBatch(db);

      for (const row of chunk) {
        const cleanName = clampString(row.name, 80);
        const spec = parseUnitSpecClient(row.unit);
        const priceRs = round2(row.price);
        const quantity = round2(row.quantity);
        const existing = byLowerName.get(cleanName.toLowerCase());
        const logId = makeDocId('stk');

        if (existing) {
          const isPersisted =
            !params.persistedInventoryIds || persistedIds.has(existing.id);
          if (isPersisted) {
            batch.update(doc(db, 'inventory', existing.id), {
              name: cleanName,
              hindi: clampString(row.hindi || existing.hindi, 80),
              kannada: clampString(row.kannada || existing.kannada, 80),
              tamil: clampString(row.tamil || existing.tamil, 80),
              unit: clampString(spec.unit, 30),
              packQuantity: spec.packQuantity,
              packUnit: spec.packUnit,
              kind: spec.kind,
              priceRs,
              quantity,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(doc(db, 'inventory', existing.id), {
              id: existing.id,
              name: cleanName,
              hindi: clampString(row.hindi || existing.hindi, 80),
              kannada: clampString(row.kannada || existing.kannada, 80),
              tamil: clampString(row.tamil || existing.tamil, 80),
              unit: clampString(spec.unit, 30),
              packQuantity: spec.packQuantity,
              packUnit: spec.packUnit,
              kind: spec.kind,
              priceRs,
              quantity,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            persistedIds.add(existing.id);
          }
          batch.set(doc(db, 'stockLogs', logId), {
            id: logId,
            itemId: existing.id,
            itemName: cleanName,
            unit: clampString(spec.unit, 30),
            action: 'CSV Import (Updated)' as StockLogAction,
            oldQuantity: existing.quantity,
            newQuantity: quantity,
            oldPriceRs: existing.priceRs,
            newPriceRs: priceRs,
            timestamp: nowTime,
            staffMember: cleanStaff,
            actorUid: params.actorUid,
            note:
              existing.priceRs !== priceRs
                ? `CSV import (Price Rs ${existing.priceRs} -> Rs ${priceRs})`
                : 'CSV import updated stock',
            createdAt: serverTimestamp(),
          });
          byLowerName.set(cleanName.toLowerCase(), {
            ...existing,
            name: cleanName,
            priceRs,
            quantity,
          });
          updatedCount += 1;
        } else {
          let itemId = makeInventoryId(cleanName);
          if (usedIds.has(itemId)) {
            itemId = `${itemId}-${Math.random().toString(36).slice(2, 6)}`;
          }
          usedIds.add(itemId);
          persistedIds.add(itemId);
          batch.set(doc(db, 'inventory', itemId), {
            id: itemId,
            name: cleanName,
            hindi: clampString(row.hindi, 80),
            kannada: clampString(row.kannada, 80),
            tamil: clampString(row.tamil, 80),
            unit: clampString(spec.unit, 30),
            packQuantity: spec.packQuantity,
            packUnit: spec.packUnit,
            kind: spec.kind,
            priceRs,
            quantity,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'stockLogs', logId), {
            id: logId,
            itemId,
            itemName: cleanName,
            unit: clampString(spec.unit, 30),
            action: 'CSV Import (Added)' as StockLogAction,
            oldQuantity: 0,
            newQuantity: quantity,
            newPriceRs: priceRs,
            timestamp: nowTime,
            staffMember: cleanStaff,
            actorUid: params.actorUid,
            note: `Added via CSV at Rs ${priceRs}/${spec.unit}`,
            createdAt: serverTimestamp(),
          });
          byLowerName.set(cleanName.toLowerCase(), {
            id: itemId,
            name: cleanName,
            hindi: clampString(row.hindi, 80),
            kannada: clampString(row.kannada, 80),
            tamil: clampString(row.tamil, 80),
            unit: spec.unit,
            packQuantity: spec.packQuantity,
            packUnit: spec.packUnit,
            kind: spec.kind,
            priceRs,
            quantity,
          });
          addedCount += 1;
        }
      }

      if (offset + CHUNK_SIZE >= params.rows.length) {
        const auditId = makeDocId('aud');
        batch.set(
          doc(db, 'audit_logs', auditId),
          buildAuditLogPayload({
            id: auditId,
            category: 'inventory',
            action: 'CSV Import',
            targetId: 'inventory-csv',
            summary: `CSV import completed: ${addedCount} added, ${updatedCount} updated`,
            staffMember: cleanStaff,
            actorUid: params.actorUid,
            actorEmail: params.actorEmail,
            timestamp: nowTime,
          })
        );
      }

      await batch.commit();
    }
    return { ok: true, addedCount, updatedCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// 2. Customer Session Real-Time Subscriptions & Writes (Zero Login Needed)
// ---------------------------------------------------------------------------
export function subscribeSessionMessages(
  sessionId: string,
  onData: (messages: ChatMessage[]) => void
): Unsubscribe {
  const path = `sessions/${sessionId}/messages`;
  const q = query(
    collection(db, 'sessions', sessionId, 'messages'),
    where('sessionId', '==', sessionId)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          _createdAtMs: getMillis(data.createdAt),
          msg: {
            id: String(data.id || d.id),
            sender: data.sender as ChatMessage['sender'],
            text: String(data.text || ''),
            timestamp: String(data.timestamp || ''),
            language: data.language as LanguageName | undefined,
            status: data.status as ChatMessage['status'],
            heard: data.heard as string | undefined,
            audioDurationSec:
              typeof data.audioDurationSec === 'number' ? data.audioDurationSec : undefined,
            ticketId: data.ticketId as string | undefined,
            orderId: data.orderId as string | undefined,
            orderDecision: data.orderDecision as ChatMessage['orderDecision'],
            quote: data.quote as ChatMessage['quote'],
            approvedOrder: data.approvedOrder as ChatMessage['approvedOrder'],
            paidReceipt: data.paidReceipt as ChatMessage['paidReceipt'],
            errorTitle: data.errorTitle as string | undefined,
            failedPrompt: data.failedPrompt as string | undefined,
          } as ChatMessage,
        };
      });
      const SENDER_PRIORITY: Record<ChatMessage['sender'], number> = {
        customer: 0,
        ai: 1,
        owner: 2,
        receipt: 3,
        error: 4,
      };
      list.sort(
        (a, b) =>
          a._createdAtMs - b._createdAtMs ||
          (SENDER_PRIORITY[a.msg.sender] ?? 9) - (SENDER_PRIORITY[b.msg.sender] ?? 9) ||
          a.msg.id.localeCompare(b.msg.id)
      );
      onData(list.map((entry) => entry.msg));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeSessionOrders(
  sessionId: string,
  onData: (orders: CustomerOrderView[]) => void
): Unsubscribe {
  const path = `sessions/${sessionId}/orders`;
  const q = query(
    collection(db, 'sessions', sessionId, 'orders'),
    where('sessionId', '==', sessionId)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          _createdAtMs: getMillis(data.createdAt),
          order: {
            id: String(data.id || d.id),
            language: (data.language || 'English') as LanguageName,
            items: (Array.isArray(data.items) ? data.items : []) as OrderLineItem[],
            totalRs: Number(data.totalRs || 0),
            formattedTotal: String(data.formattedTotal || 'Rs 0'),
            createdAt: String(data.createdAtDisplay || ''),
            status: (data.status || 'pending') as CustomerOrderView['status'],
            paymentStatus: (data.paymentStatus || 'unpaid') as 'unpaid' | 'paid',
            paidAt: data.paidAt as string | undefined,
            receiptId: data.receiptId as string | undefined,
            decidedAt: data.decidedAt as string | undefined,
          } as CustomerOrderView,
        };
      });
      list.sort((a, b) => b._createdAtMs - a._createdAtMs);
      onData(list.map((entry) => entry.order));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeSessionTickets(
  sessionId: string,
  onData: (tickets: OwnerTicket[]) => void
): Unsubscribe {
  const path = `sessions/${sessionId}/tickets`;
  const q = query(
    collection(db, 'sessions', sessionId, 'tickets'),
    where('sessionId', '==', sessionId)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          _createdAtMs: getMillis(data.createdAt),
          ticket: {
            id: String(data.id || d.id),
            sessionId: String(data.sessionId || sessionId),
            customerMessage: String(data.customerMessage || ''),
            requestedItem: String(data.requestedItem || ''),
            language: (data.language || 'English') as LanguageName,
            aiNotifiedMessageId: String(data.aiNotifiedMessageId || ''),
            createdAt: String(data.createdAtDisplay || ''),
            status: (data.status || 'pending') as 'pending' | 'replied',
            ownerReplyTranslated: data.ownerReplyTranslated as string | undefined,
            repliedAt: data.repliedAt as string | undefined,
          } as OwnerTicket,
        };
      });
      list.sort((a, b) => b._createdAtMs - a._createdAtMs);
      onData(list.map((entry) => entry.ticket));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

function sanitizeChatMessageForFirestore(sessionId: string, msg: ChatMessage) {
  return stripUndefined({
    id: clampString(msg.id, 80),
    sessionId,
    sender: msg.sender,
    text: clampString(msg.text || ' ', 2500),
    timestamp: clampString(msg.timestamp, 64),
    language: msg.language,
    status: msg.status,
    heard: msg.heard !== undefined ? clampString(msg.heard, 1000) : undefined,
    audioDurationSec:
      typeof msg.audioDurationSec === 'number'
        ? Math.min(60, Math.max(0, msg.audioDurationSec))
        : undefined,
    ticketId: msg.ticketId ? clampString(msg.ticketId, 80) : undefined,
    orderId: msg.orderId ? clampString(msg.orderId, 80) : undefined,
    orderDecision: msg.orderDecision,
    quote: msg.quote,
    approvedOrder: msg.approvedOrder,
    paidReceipt: msg.paidReceipt,
    errorTitle: msg.errorTitle ? clampString(msg.errorTitle, 160) : undefined,
    failedPrompt: msg.failedPrompt ? clampString(msg.failedPrompt, 1000) : undefined,
    createdAt: serverTimestamp(),
  });
}

export async function persistCustomerTurnToFirestore(params: {
  sessionId: string;
  customerMsg: ChatMessage;
  aiMsg: ChatMessage;
  newOrder?: PendingOrder;
  newTicket?: OwnerTicket;
}): Promise<void> {
  const path = `sessions/${params.sessionId}`;
  try {
    const batch = writeBatch(db);
    const sessionRef = doc(db, 'sessions', params.sessionId);
    const sessionSnap = await getDoc(sessionRef);

    const lang: LanguageName = params.aiMsg.language || 'English';
    if (!sessionSnap.exists()) {
      batch.set(sessionRef, {
        id: params.sessionId,
        lastLanguage: lang,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(sessionRef, {
        lastLanguage: lang,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(
      doc(db, 'sessions', params.sessionId, 'messages', params.customerMsg.id),
      sanitizeChatMessageForFirestore(params.sessionId, params.customerMsg)
    );
    batch.set(
      doc(db, 'sessions', params.sessionId, 'messages', params.aiMsg.id),
      sanitizeChatMessageForFirestore(params.sessionId, params.aiMsg)
    );

    if (params.newOrder) {
      const orderPayload = stripUndefined({
        id: clampString(params.newOrder.id, 80),
        sessionId: params.sessionId,
        source: params.newOrder.source,
        transcript: clampString(params.newOrder.transcript, 1000),
        language: params.newOrder.language,
        items: params.newOrder.items.slice(0, 30),
        unknownItems: params.newOrder.unknownItems
          .slice(0, 30)
          .map((u) => clampString(u, 120)),
        totalRs: round2(params.newOrder.totalRs),
        formattedTotal: clampString(params.newOrder.formattedTotal, 40),
        createdAtDisplay: clampString(params.newOrder.createdAt, 32),
        status: 'pending' as const,
        paymentStatus: 'unpaid' as const,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      // Atomic dual-write: top-level Owner queue + customer session mirror
      batch.set(doc(db, 'orders', params.newOrder.id), orderPayload);
      batch.set(
        doc(db, 'sessions', params.sessionId, 'orders', params.newOrder.id),
        orderPayload
      );
    }

    if (params.newTicket) {
      const ticketPayload = {
        id: clampString(params.newTicket.id, 80),
        sessionId: params.sessionId,
        customerMessage: clampString(params.newTicket.customerMessage, 1000),
        requestedItem: clampString(params.newTicket.requestedItem, 200),
        language: params.newTicket.language,
        aiNotifiedMessageId: clampString(params.newTicket.aiNotifiedMessageId, 80),
        createdAtDisplay: clampString(params.newTicket.createdAt, 32),
        status: 'pending' as const,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'tickets', params.newTicket.id), ticketPayload);
      batch.set(
        doc(db, 'sessions', params.sessionId, 'tickets', params.newTicket.id),
        ticketPayload
      );
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function persistCustomerDemoPaymentToFirestore(params: {
  sessionId: string;
  orderId: string;
  paidAt: string;
  receiptId: string;
  receiptTranslated: string;
  receiptMessage: ChatMessage;
}): Promise<void> {
  const path = `orders/${params.orderId}`;
  try {
    const batch = writeBatch(db);
    const paymentUpdate = {
      paymentStatus: 'paid' as const,
      paidAt: clampString(params.paidAt, 32),
      receiptId: clampString(params.receiptId, 80),
      receiptTranslated: clampString(params.receiptTranslated, 1200),
      updatedAt: serverTimestamp(),
    };
    batch.update(doc(db, 'orders', params.orderId), paymentUpdate);
    batch.update(
      doc(db, 'sessions', params.sessionId, 'orders', params.orderId),
      paymentUpdate
    );
    batch.set(
      doc(db, 'sessions', params.sessionId, 'messages', params.receiptMessage.id),
      sanitizeChatMessageForFirestore(params.sessionId, params.receiptMessage)
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// 3. Owner Real-Time Subscriptions & Authorized Staff Mutations
//    (ONLY called after Firebase Auth verifies isAuthorizedStaff === true)
// ---------------------------------------------------------------------------
export interface OrderAdminMetaRecord {
  orderId: string;
  decidedBy: string;
  confirmationOriginal: string;
  ownerNote?: string;
  decidedAt: string;
}

export function subscribeOwnerOrders(
  onData: (orders: PendingOrder[]) => void
): Unsubscribe {
  const path = 'orders';
  return onSnapshot(
    collection(db, 'orders'),
    (snapshot) => {
      const list = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          _createdAtMs: getMillis(data.createdAt),
          order: {
            id: String(data.id || d.id),
            sessionId: String(data.sessionId || ''),
            source: (data.source || 'text') as 'text' | 'voice',
            transcript: String(data.transcript || ''),
            language: (data.language || 'English') as LanguageName,
            items: (Array.isArray(data.items) ? data.items : []) as OrderLineItem[],
            unknownItems: (Array.isArray(data.unknownItems) ? data.unknownItems : []) as string[],
            totalRs: Number(data.totalRs || 0),
            formattedTotal: String(data.formattedTotal || 'Rs 0'),
            createdAt: String(data.createdAtDisplay || ''),
            status: (data.status || 'pending') as PendingOrder['status'],
            paymentStatus: (data.paymentStatus || 'unpaid') as 'unpaid' | 'paid',
            paidAt: data.paidAt as string | undefined,
            receiptId: data.receiptId as string | undefined,
            receiptTranslated: data.receiptTranslated as string | undefined,
            decidedAt: data.decidedAt as string | undefined,
            confirmationTranslated: data.confirmationTranslated as string | undefined,
          } as PendingOrder,
        };
      });
      list.sort((a, b) => b._createdAtMs - a._createdAtMs);
      onData(list.map((entry) => entry.order));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeOwnerOrderAdminMeta(
  onData: (metaMap: Record<string, OrderAdminMetaRecord>) => void
): Unsubscribe {
  const path = 'orderAdminMeta';
  return onSnapshot(
    collection(db, 'orderAdminMeta'),
    (snapshot) => {
      const map: Record<string, OrderAdminMetaRecord> = {};
      for (const d of snapshot.docs) {
        const data = d.data();
        const orderId = String(data.orderId || d.id);
        map[orderId] = {
          orderId,
          decidedBy: String(data.decidedBy || ''),
          confirmationOriginal: String(data.confirmationOriginal || ''),
          ownerNote: data.ownerNote as string | undefined,
          decidedAt: String(data.decidedAt || ''),
        };
      }
      onData(map);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeOwnerTickets(
  onData: (tickets: OwnerTicket[]) => void
): Unsubscribe {
  const path = 'tickets';
  return onSnapshot(
    collection(db, 'tickets'),
    (snapshot) => {
      const list = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          _createdAtMs: getMillis(data.createdAt),
          ticket: {
            id: String(data.id || d.id),
            sessionId: String(data.sessionId || ''),
            customerMessage: String(data.customerMessage || ''),
            requestedItem: String(data.requestedItem || ''),
            language: (data.language || 'English') as LanguageName,
            aiNotifiedMessageId: String(data.aiNotifiedMessageId || ''),
            createdAt: String(data.createdAtDisplay || ''),
            status: (data.status || 'pending') as 'pending' | 'replied',
            ownerReplyOriginal: data.ownerReplyOriginal as string | undefined,
            ownerReplyTranslated: data.ownerReplyTranslated as string | undefined,
            repliedAt: data.repliedAt as string | undefined,
          } as OwnerTicket,
        };
      });
      list.sort((a, b) => b._createdAtMs - a._createdAtMs);
      onData(list.map((entry) => entry.ticket));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeApprovalLogs(
  onData: (logs: ApprovalLogEntry[]) => void
): Unsubscribe {
  const path = 'approvalLogs';
  return onSnapshot(
    collection(db, 'approvalLogs'),
    (snapshot) => {
      const list = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          _createdAtMs: getMillis(data.createdAt),
          entry: {
            id: String(data.id || d.id),
            orderId: String(data.orderId || ''),
            action: data.action as ApprovalLogEntry['action'],
            approvedBy: String(data.approvedBy || ''),
            timestamp: String(data.timestamp || ''),
            language: (data.language || 'English') as LanguageName,
            itemsSummary: String(data.itemsSummary || ''),
            totalFormatted: String(data.totalFormatted || ''),
            unknownItems: (Array.isArray(data.unknownItems) ? data.unknownItems : []) as string[],
            paymentStatus: data.paymentStatus as 'unpaid' | 'paid' | undefined,
            paidAt: data.paidAt as string | undefined,
            note: data.note as string | undefined,
          } as ApprovalLogEntry,
        };
      });
      list.sort((a, b) => b._createdAtMs - a._createdAtMs);
      onData(list.map((e) => e.entry));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeStockLogs(
  onData: (logs: StockLogEntry[]) => void
): Unsubscribe {
  const path = 'stockLogs';
  return onSnapshot(
    collection(db, 'stockLogs'),
    (snapshot) => {
      const list = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          _createdAtMs: getMillis(data.createdAt),
          entry: {
            id: String(data.id || d.id),
            itemId: String(data.itemId || ''),
            itemName: String(data.itemName || ''),
            unit: String(data.unit || ''),
            action: data.action as StockLogAction,
            oldQuantity: Number(data.oldQuantity ?? 0),
            newQuantity: Number(data.newQuantity ?? 0),
            oldPriceRs: typeof data.oldPriceRs === 'number' ? data.oldPriceRs : undefined,
            newPriceRs: typeof data.newPriceRs === 'number' ? data.newPriceRs : undefined,
            timestamp: String(data.timestamp || ''),
            staffMember: String(data.staffMember || ''),
            note: data.note as string | undefined,
          } as StockLogEntry,
        };
      });
      list.sort((a, b) => b._createdAtMs - a._createdAtMs);
      onData(list.map((e) => e.entry));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export interface ServerStockDeduction {
  itemId: string;
  itemName: string;
  unit: string;
  oldQuantity: number;
  newQuantity: number;
  deductedUnits: number;
  note: string;
}

export async function commitOwnerOrderDecisionToFirestore(params: {
  order: PendingOrder;
  nextStatus: 'approved' | 'edited_approved' | 'rejected';
  logAction: ApprovalLogEntry['action'];
  updatedItems: OrderLineItem[];
  updatedTotalRs: number;
  updatedFormattedTotal: string;
  confirmationTranslated: string;
  internalOwnerSummary: string;
  internalActor: string;
  actorUid: string;
  actorEmail: string;
  ownerNote: string;
  itemsSummary: string;
  decidedAtDisplay: string;
  stockDeductions: ServerStockDeduction[];
  inventoryById?: Map<string, InventoryItem>;
}): Promise<void> {
  const path = `orders/${params.order.id}`;
  try {
    // Pre-check existence of session mirror & inventory docs so we NEVER call
    // batch.update() on a non-existent document (which Firestore rules reject as PERMISSION_DENIED).
    const sessionId = params.order.sessionId?.trim() || '';
    const [sessionSnap, sessionOrderSnap] = sessionId
      ? await Promise.all([
          getDoc(doc(db, 'sessions', sessionId)),
          getDoc(doc(db, 'sessions', sessionId, 'orders', params.order.id)),
        ])
      : [null, null];

    const finalQtyByItemId = new Map<string, number>();
    if (params.nextStatus === 'approved' || params.nextStatus === 'edited_approved') {
      for (const ded of params.stockDeductions) {
        finalQtyByItemId.set(ded.itemId, Math.max(0, round2(ded.newQuantity)));
      }
    }

    const uniqueInvIds = Array.from(finalQtyByItemId.keys());
    const invSnaps = await Promise.all(
      uniqueInvIds.map((itemId) => getDoc(doc(db, 'inventory', itemId)))
    );
    const invExistsMap = new Map<string, boolean>();
    uniqueInvIds.forEach((itemId, idx) => {
      invExistsMap.set(itemId, invSnaps[idx].exists());
    });

    const batch = writeBatch(db);
    const orderUpdate = stripUndefined({
      items: params.updatedItems.slice(0, 30),
      totalRs: round2(params.updatedTotalRs),
      formattedTotal: clampString(params.updatedFormattedTotal, 100),
      status: params.nextStatus,
      paymentStatus: 'unpaid' as const,
      decidedAt: clampString(params.decidedAtDisplay, 64),
      confirmationTranslated: clampString(params.confirmationTranslated, 2000),
      updatedAt: serverTimestamp(),
    });

    // 1. Update top-level Owner order document (customer-safe fields only)
    batch.update(doc(db, 'orders', params.order.id), orderUpdate);

    // 2. Push real-time update to customer's session order + chat message (if session exists)
    if (sessionId && sessionSnap?.exists()) {
      if (sessionOrderSnap?.exists()) {
        batch.update(
          doc(db, 'sessions', sessionId, 'orders', params.order.id),
          orderUpdate
        );
      }

      const ownerChatMsgId = makeDocId('owner');
      const ownerChatMsg: ChatMessage = {
        id: ownerChatMsgId,
        sender: 'owner',
        text: params.confirmationTranslated,
        language: params.order.language,
        orderId: params.order.id,
        orderDecision: params.nextStatus,
        approvedOrder:
          params.nextStatus === 'approved' || params.nextStatus === 'edited_approved'
            ? {
                orderId: params.order.id,
                items: params.updatedItems,
                totalRs: params.updatedTotalRs,
                formattedTotal: params.updatedFormattedTotal,
                language: params.order.language,
              }
            : undefined,
        timestamp: params.decidedAtDisplay,
      };
      batch.set(
        doc(db, 'sessions', sessionId, 'messages', ownerChatMsgId),
        sanitizeChatMessageForFirestore(sessionId, ownerChatMsg)
      );
    }

    // 3. Admin-only internal order metadata (NEVER readable by customers)
    batch.set(
      doc(db, 'orderAdminMeta', params.order.id),
      stripUndefined({
        orderId: params.order.id,
        decidedBy: clampString(params.internalActor, 100),
        actorUid: params.actorUid,
        actorEmail: clampString(params.actorEmail, 200),
        confirmationOriginal: clampString(params.internalOwnerSummary, 2000),
        ownerNote: params.ownerNote ? clampString(params.ownerNote, 600) : undefined,
        decidedAt: clampString(params.decidedAtDisplay, 64),
        updatedAt: serverTimestamp(),
      })
    );

    // 4. Admin-only internal staff approval log
    const logId = makeDocId('alog');
    batch.set(
      doc(db, 'approvalLogs', logId),
      stripUndefined({
        id: logId,
        orderId: params.order.id,
        action: params.logAction,
        approvedBy: clampString(params.internalActor, 100),
        actorUid: params.actorUid,
        actorEmail: clampString(params.actorEmail, 200),
        timestamp: clampString(params.decidedAtDisplay, 64),
        language: params.order.language,
        itemsSummary: clampString(params.itemsSummary, 1200),
        totalFormatted: clampString(params.updatedFormattedTotal, 100),
        unknownItems: params.order.unknownItems
          .slice(0, 30)
          .map((u) => clampString(u, 120)),
        paymentStatus: params.nextStatus === 'rejected' ? undefined : ('unpaid' as const),
        note: params.ownerNote ? clampString(params.ownerNote, 600) : undefined,
        createdAt: serverTimestamp(),
      })
    );

    // 5. Unified admin-only audit_logs entry
    const auditId = makeDocId('aud');
    batch.set(
      doc(db, 'audit_logs', auditId),
      buildAuditLogPayload({
        id: auditId,
        category: 'order',
        action: params.logAction,
        targetId: params.order.id,
        summary: `Order ${params.order.id} ${params.logAction}: ${params.itemsSummary} (${params.updatedFormattedTotal})`,
        staffMember: params.internalActor,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        timestamp: params.decidedAtDisplay,
      })
    );

    // 6. Server-calculated stock deductions (upsert-safe) + Admin-only stock logs
    if (params.nextStatus === 'approved' || params.nextStatus === 'edited_approved') {
      const stockTime = formatNowTime();

      for (const [itemId, finalQty] of finalQtyByItemId.entries()) {
        if (invExistsMap.get(itemId)) {
          batch.update(doc(db, 'inventory', itemId), {
            quantity: finalQty,
            updatedAt: serverTimestamp(),
          });
        } else {
          const fallbackItem =
            params.inventoryById?.get(itemId) ||
            INITIAL_INVENTORY_ITEMS.find((i) => i.id === itemId);
          if (fallbackItem) {
            batch.set(
              doc(db, 'inventory', itemId),
              buildInventoryDocPayload(fallbackItem, { quantity: finalQty })
            );
          }
        }
      }

      for (const ded of params.stockDeductions) {
        const stkId = makeDocId('stk');
        batch.set(doc(db, 'stockLogs', stkId), {
          id: stkId,
          itemId: clampString(ded.itemId, 80),
          itemName: clampString(ded.itemName, 80),
          unit: clampString(ded.unit, 30),
          action: 'Order Approved' as StockLogAction,
          oldQuantity: Math.max(0, round2(ded.oldQuantity)),
          newQuantity: Math.max(0, round2(ded.newQuantity)),
          timestamp: stockTime,
          staffMember: clampString(params.internalActor, 100),
          actorUid: params.actorUid,
          note: clampString(ded.note, 400),
          createdAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function commitOwnerTicketReplyToFirestore(params: {
  ticket: OwnerTicket;
  ownerReplyOriginal: string;
  ownerReplyTranslated: string;
  repliedAtDisplay: string;
}): Promise<void> {
  const path = `tickets/${params.ticket.id}`;
  try {
    const sessionId = params.ticket.sessionId?.trim() || '';
    const [sessionSnap, sessionTicketSnap] = sessionId
      ? await Promise.all([
          getDoc(doc(db, 'sessions', sessionId)),
          getDoc(doc(db, 'sessions', sessionId, 'tickets', params.ticket.id)),
        ])
      : [null, null];

    const batch = writeBatch(db);
    batch.update(doc(db, 'tickets', params.ticket.id), {
      status: 'replied' as const,
      ownerReplyOriginal: clampString(params.ownerReplyOriginal, 1000),
      ownerReplyTranslated: clampString(params.ownerReplyTranslated, 2000),
      repliedAt: clampString(params.repliedAtDisplay, 64),
      updatedAt: serverTimestamp(),
    });

    if (sessionId && sessionSnap?.exists()) {
      if (sessionTicketSnap?.exists()) {
        batch.update(
          doc(db, 'sessions', sessionId, 'tickets', params.ticket.id),
          {
            status: 'replied' as const,
            ownerReplyTranslated: clampString(params.ownerReplyTranslated, 2000),
            repliedAt: clampString(params.repliedAtDisplay, 64),
            updatedAt: serverTimestamp(),
          }
        );
      }

      const replyMsgId = makeDocId('owner');
      const replyMsg: ChatMessage = {
        id: replyMsgId,
        sender: 'owner',
        text: params.ownerReplyTranslated,
        language: params.ticket.language,
        timestamp: params.repliedAtDisplay,
      };
      batch.set(
        doc(db, 'sessions', sessionId, 'messages', replyMsgId),
        sanitizeChatMessageForFirestore(sessionId, replyMsg)
      );
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// 4. Admin-Only Staff & Owner Access Management (/admins and /staff)
// ---------------------------------------------------------------------------
function mapAccessDoc(
  collectionName: 'admins' | 'staff',
  docId: string,
  data: Record<string, unknown>
): StaffAccessRecord {
  const createdMs = getMillis(data.createdAt);
  const createdAtDisplay = createdMs
    ? new Date(createdMs).toLocaleDateString([], {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : undefined;
  return {
    id: String(data.id || docId),
    collectionName,
    email: String(data.email || docId),
    displayName: String(data.displayName || data.email || docId),
    role: (data.role || (collectionName === 'admins' ? 'admin' : 'staff')) as StaffAccessRole,
    addedByEmail: data.addedByEmail as string | undefined,
    addedByUid: data.addedByUid as string | undefined,
    createdAtDisplay,
  };
}

export function subscribeStaffAccess(
  onData: (records: StaffAccessRecord[]) => void
): Unsubscribe {
  let adminsList: StaffAccessRecord[] = [];
  let staffList: StaffAccessRecord[] = [];

  const emitMerged = () => {
    const merged = [...adminsList, ...staffList].sort((a, b) => {
      if (a.collectionName !== b.collectionName) {
        return a.collectionName === 'admins' ? -1 : 1;
      }
      return a.email.localeCompare(b.email);
    });
    onData(merged);
  };

  const unsubAdmins = onSnapshot(
    collection(db, 'admins'),
    (snapshot) => {
      adminsList = snapshot.docs.map((d) =>
        mapAccessDoc('admins', d.id, d.data() as Record<string, unknown>)
      );
      emitMerged();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'admins');
    }
  );

  const unsubStaff = onSnapshot(
    collection(db, 'staff'),
    (snapshot) => {
      staffList = snapshot.docs.map((d) =>
        mapAccessDoc('staff', d.id, d.data() as Record<string, unknown>)
      );
      emitMerged();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'staff');
    }
  );

  return () => {
    unsubAdmins();
    unsubStaff();
  };
}

const EMAIL_KEY_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export async function addStaffAccessToFirestore(params: {
  email: string;
  displayName: string;
  role: 'admin' | 'staff';
  actorUid: string;
  actorEmail: string;
  actorStaffLabel: string;
}): Promise<{ ok: boolean; error?: string }> {
  const emailLower = params.email.trim().toLowerCase();
  const cleanName = clampString(params.displayName, 100);

  if (!EMAIL_KEY_REGEX.test(emailLower) || emailLower.length > 200) {
    return { ok: false, error: 'Please enter a valid Google email address.' };
  }
  if (!cleanName) {
    return { ok: false, error: 'Please enter a staff name or role label.' };
  }
  if (emailLower === BOOTSTRAPPED_OWNER_EMAIL.toLowerCase()) {
    return {
      ok: false,
      error: `${BOOTSTRAPPED_OWNER_EMAIL} is already permanently registered as the Primary Owner.`,
    };
  }

  const targetCol: 'admins' | 'staff' = params.role === 'admin' ? 'admins' : 'staff';
  const otherCol: 'admins' | 'staff' = params.role === 'admin' ? 'staff' : 'admins';
  const path = `${targetCol}/${emailLower}`;

  try {
    const targetRef = doc(db, targetCol, emailLower);
    const otherRef = doc(db, otherCol, emailLower);
    const [targetSnap, otherSnap] = await Promise.all([getDoc(targetRef), getDoc(otherRef)]);

    const batch = writeBatch(db);
    const nowTime = formatNowTime();

    if (targetSnap.exists()) {
      batch.update(targetRef, {
        email: emailLower,
        displayName: cleanName,
        role: params.role,
      });
    } else {
      batch.set(
        targetRef,
        stripUndefined({
          id: emailLower,
          email: emailLower,
          displayName: cleanName,
          role: params.role,
          addedByEmail: clampString(params.actorEmail, 200),
          addedByUid: params.actorUid,
          createdAt: serverTimestamp(),
        })
      );
    }

    if (otherSnap.exists()) {
      batch.delete(otherRef);
    }

    const auditId = makeDocId('aud');
    batch.set(
      doc(db, 'audit_logs', auditId),
      buildAuditLogPayload({
        id: auditId,
        category: 'staff',
        action: targetSnap.exists() ? 'Staff Access Updated' : 'Staff Access Added',
        targetId: emailLower,
        summary: `${cleanName} (${emailLower}) granted ${params.role} access`,
        staffMember: params.actorStaffLabel,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        timestamp: nowTime,
      })
    );

    await batch.commit();
    return { ok: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeStaffAccessFromFirestore(params: {
  record: StaffAccessRecord;
  actorUid: string;
  actorEmail: string;
  actorStaffLabel: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (
    params.record.id.toLowerCase() === BOOTSTRAPPED_OWNER_EMAIL.toLowerCase() ||
    params.record.email.toLowerCase() === BOOTSTRAPPED_OWNER_EMAIL.toLowerCase()
  ) {
    return { ok: false, error: 'Primary Owner access cannot be removed.' };
  }

  const path = `${params.record.collectionName}/${params.record.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, params.record.collectionName, params.record.id));
    const auditId = makeDocId('aud');
    batch.set(
      doc(db, 'audit_logs', auditId),
      buildAuditLogPayload({
        id: auditId,
        category: 'staff',
        action: 'Staff Access Removed',
        targetId: params.record.email,
        summary: `Removed ${params.record.role} access for ${params.record.displayName} (${params.record.email})`,
        staffMember: params.actorStaffLabel,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        timestamp: formatNowTime(),
      })
    );
    await batch.commit();
    return { ok: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
