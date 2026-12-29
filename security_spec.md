# BRANDEX NEXUS CMS 2.0 — Security Invariants & Rule Spec

## Core Invariants
1. **Default Deny**: All unmatched paths deny read and write access.
2. **Verified Staff Gate**: Every data collection requires `request.auth != null && request.auth.token.email_verified == true` and an active staff profile or bootstrapped admin identity.
3. **Revised Payment Gate Enforcement (Frontend + Database)**:
   - `stage_1 -> stage_2` requires `s1Cleared == true`
   - Assigning/changing `agentId` requires `s2Cleared == true`
   - `stage_2 -> stage_3` requires `s2Cleared == true`
   - `stage_3 -> stage_4` requires `s3Cleared == true`
   - `stage_4 -> completed` requires `s4Cleared == true`, `deliveryCleared == true`, and `deliveryConfirmed == true`
   - Transitioning to `stopped` requires a `stoppedReason` of at least 5 characters.
4. **No REC or Case Opening Fees**: `recFee == 0` and `caseOpeningFee == 0` enforced on every case create/update; ledger categories exclude REC and case opening.
5. **Immutable Audit Trail**: `auditLogs` allows `create` with `actorUid == request.auth.uid` and strictly forbids `update` and `delete`.
6. **PII Isolation**: User profiles restrict single-document `get` to the owner or manager/admin, and `list` to manager/admin.
7. **Terminal State Lock**: Cases in `completed` or `stopped` state cannot be mutated by non-admin roles.
8. **Role Escalation Prevention**: Non-admin users may only register with role `viewer` and cannot edit their own `role` or `active` flags.
9. **Separated Ledgers**: Every financial record explicitly marks `ledgerType: 'client' | 'agent'`.
10. **Safe External Links**: Document and settings URLs allow only `http://` or `https://` schemes.
11. **ID Poisoning Prevention**: Single-document operations validate IDs with `^[a-zA-Z0-9_\-]+$` and max length 128.
12. **Bounded Arrays**: Case `tags` array is capped at 10 items with string length checks.
