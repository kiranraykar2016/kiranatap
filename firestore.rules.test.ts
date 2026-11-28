/**
 * Phase 0 Security TDD Specification Tests ("Dirty Dozen" Payloads)
 * Verifies every adversarial payload defined in security_spec.md is rejected by firestore.rules.
 *
 * Run against Firebase Rules Unit Testing / Emulator when available:
 *   - Every payload below MUST evaluate to PERMISSION_DENIED.
 */

export interface AdversarialPayloadCase {
  id: number;
  name: string;
  actor: 'unauthenticated' | 'nonStaffVerified' | 'spoofedUnverifiedOwner' | 'authorizedStaff';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: AdversarialPayloadCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Inventory Price Tampering',
    actor: 'unauthenticated',
    operation: 'update',
    path: 'inventory/sugar',
    payload: { priceRs: 1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unauthorized Signed-In User Inventory Create',
    actor: 'nonStaffVerified',
    operation: 'create',
    path: 'inventory/hacked-item',
    payload: {
      id: 'hacked-item',
      name: 'Hacked',
      hindi: '',
      kannada: '',
      tamil: '',
      unit: '1kg',
      packQuantity: 1000,
      packUnit: 'g',
      kind: 'weight',
      priceRs: 1,
      quantity: 99,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Email Spoofing Attack (unverified owner email)',
    actor: 'spoofedUnverifiedOwner',
    operation: 'list',
    path: 'approvalLogs',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow Field Injection ("Ghost Field" decidedBy / isVerified)',
    actor: 'unauthenticated',
    operation: 'create',
    path: 'orders/ORD-999',
    payload: {
      id: 'ORD-999',
      sessionId: 'sess_1234567890abcdef',
      source: 'text',
      transcript: '1kg sugar',
      language: 'English',
      items: [{ name: 'Sugar', quantity: 1, unit: 'kg', lineTotalRs: 45 }],
      unknownItems: [],
      totalRs: 45,
      formattedTotal: 'Rs 45',
      createdAtDisplay: '10:00',
      status: 'pending',
      paymentStatus: 'unpaid',
      decidedBy: 'Fake Admin',
      isVerified: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Fake Order Approval by Customer on Create',
    actor: 'unauthenticated',
    operation: 'create',
    path: 'orders/ORD-998',
    payload: {
      id: 'ORD-998',
      sessionId: 'sess_1234567890abcdef',
      source: 'text',
      transcript: '1kg sugar',
      language: 'English',
      items: [{ name: 'Sugar', quantity: 1, unit: 'kg', lineTotalRs: 45 }],
      unknownItems: [],
      totalRs: 45,
      formattedTotal: 'Rs 45',
      createdAtDisplay: '10:00',
      status: 'approved',
      paymentStatus: 'unpaid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Customer Forcing Paid Status Before Approval',
    actor: 'unauthenticated',
    operation: 'update',
    path: 'orders/ORD-101',
    payload: {
      paymentStatus: 'paid',
      paidAt: '10:05',
      receiptId: 'DEMO-ORD-101',
      receiptTranslated: 'Paid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Terminal State Mutation on Paid Order',
    actor: 'unauthenticated',
    operation: 'update',
    path: 'orders/ORD-101-PAID',
    payload: {
      paymentStatus: 'paid',
      receiptId: 'TAMPERED-RECEIPT',
      formattedTotal: 'Rs 1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Cross-Customer Top-Level Orders Scraping',
    actor: 'unauthenticated',
    operation: 'list',
    path: 'orders',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Staff Audit Log & Stock Log Exfiltration by Non-Staff',
    actor: 'nonStaffVerified',
    operation: 'list',
    path: 'stockLogs',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Forged Owner Approval Message by Customer',
    actor: 'unauthenticated',
    operation: 'create',
    path: 'sessions/sess_1234567890abcdef/messages/msg-fake-owner',
    payload: {
      id: 'msg-fake-owner',
      sessionId: 'sess_1234567890abcdef',
      sender: 'owner',
      text: 'Your order is approved for Rs 1',
      timestamp: '10:01',
      orderDecision: 'approved',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Self-Assigned Staff Role Escalation',
    actor: 'nonStaffVerified',
    operation: 'create',
    path: 'staff/non-staff-uid',
    payload: {
      uid: 'non-staff-uid',
      email: 'stranger@example.com',
      displayName: 'Stranger',
      role: 'owner',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'ID Poisoning & Orphaned Session Order Without Parent/Top-Level Order',
    actor: 'unauthenticated',
    operation: 'create',
    path: 'sessions/sess_1234567890abcdef/orders/invalid$id!poison',
    payload: {
      id: 'invalid$id!poison',
      sessionId: 'sess_1234567890abcdef',
      status: 'pending',
    },
    expected: 'PERMISSION_DENIED',
  },
];
