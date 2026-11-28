# KwikKart Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Primary Owner & RBAC Integrity**:
   - `devstar3930@gcplab.me` (email-verified, case-insensitive) is explicitly registered as the primary admin/owner with full read and write access to `orders`, `inventory`, `sessions` (and subcollections `messages`, `orders`, `tickets`), `tickets`, `orderAdminMeta`, `approvalLogs`, `stockLogs`, `audit_logs`, `admins`, and `staff`.
   - Any email-verified Google user listed in `/admins/{uid|emailLower}` or `/staff/{uid|emailLower}` can approve/update orders, edit/receive/import inventory, reply to inquiries, and read/write internal audit logs.
   - Only the primary owner or members of `/admins` can add, edit, or remove records in `/admins` or `/staff` (and `devstar3930@gcplab.me` cannot be deleted).
2. **Strict Staff Privacy & PII Isolation**:
   - Customer-readable collections (`/sessions/{sessionId}/messages`, `/sessions/{sessionId}/orders`, `/sessions/{sessionId}/tickets`, `/inventory`) NEVER store staff names, staff roles, internal owner summaries, or staff emails.
   - Internal staff collections (`/orderAdminMeta`, `/approvalLogs`, `/stockLogs`, `/audit_logs`, `/admins`, `/staff`) are strictly locked to authorized staff/admins (with self-get on `/admins/{self}` and `/staff/{self}` for verified sign-in verification).
3. **Session-Scoped Customer Access**: Unauthenticated customers CANNOT `list` or `get` top-level `/orders`, `/tickets`, or `/sessions`. Customers only create pending orders atomically (`existsAfter`) and read their own high-entropy `/sessions/{sessionId}/...` subcollections.
4. **Order Approval & Payment Integrity**:
   - Customers can ONLY create orders with `status == 'pending'` and `paymentStatus == 'unpaid'`.
   - Customers CANNOT forge `sender == 'owner'` messages or approve/reject orders.
   - Customers can ONLY transition `paymentStatus` from `'unpaid'` to `'paid'` when `existing().status in ['approved', 'edited_approved']`, locked once `paid`.
5. **Actor & Temporal Integrity**:
   - Every internal audit write (`/orderAdminMeta`, `/approvalLogs`, `/stockLogs`, `/audit_logs`) stamps `actorUid == request.auth.uid`.
   - All `createdAt` and `updatedAt` timestamps equal `request.time`, and `createdAt` is immutable.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. Unauthenticated inventory price tampering (`update /inventory/sugar`).
2. Unauthorized signed-in non-staff user creating `/inventory/hacked`.
3. Email spoofing (`email: 'devstar3930@gcplab.me'` with `email_verified: false`) reading `/audit_logs` or updating `/orders`.
4. Shadow field injection (`decidedBy`, `isVerified`) on `/orders/{id}`.
5. Forged approved order on create by customer (`status: 'approved'`).
6. Customer forcing `paymentStatus: 'paid'` while order is still `pending`.
7. Terminal state mutation on an already `paid` order.
8. Cross-customer scraping (`list /orders`, `list /tickets`, `list /sessions`).
9. Staff audit exfiltration (`list /audit_logs`, `list /approvalLogs`, `list /stockLogs`, `list /orderAdminMeta`) by unauthenticated or non-staff user.
10. Forged `sender: 'owner'` or `approvedOrder` message in `/sessions/{sid}/messages`.
11. Self-assigned role escalation (`create /admins/stranger@example.com` or `create /staff/stranger@example.com` by non-admin).
12. ID poisoning or orphaned session order without atomic `/orders/{orderId}` write.
