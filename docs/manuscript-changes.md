# Manuscript Alignment & Change List (Leave Module)

> **Repository Check**: No thesis/capstone manuscript file (`.docx` or manuscript `.md`) is stored in this repository. Only legacy PHP-to-Supabase architecture audit documents exist under `docs/migration/` (`business-rules.md`, `page-map.md`, `schema.md`). Below is (1) the mismatch table comparing existing `docs/migration/` documentation against the as-built Leave module, and (2) ready-to-paste replacement sections for the manuscript.

---

## Part 1: Mismatches vs. Existing `docs/migration/` Documentation

| Source Section | What It Currently Says | What the System Now Does | Suggested Replacement Text (Ready to Paste) |
| :--- | :--- | :--- | :--- |
| `docs/migration/page-map.md` — Section 1 & 2 (`leaves/apply.php`) | Describes a basic form (`leave_type`, `start_date`, `end_date`, `reason`) with `PENDING` status and no CS Form 6 sections or PDF export. | Implements CSC Form No. 6 (Revised 2020) across clearly separated Sections 1–5, 6.A–6.D, and read-only 7.A–7.D, supports Save as Draft or Submit, excludes weekends (and optional holidays), enforces 5-day advance filing, shows assigned barangay & direct supervisor, and exports blank/filled A4 PDFs via `pdf-lib`. | The Leave Filing module (`LeaveFilingPage.tsx`) digitizes Civil Service Form No. 6 (Revised 2020) into structured Sections 1–5 (Header), 6.A–6.D (Application Details with legal basis, conditional sub-fields, automatic working-day computation excluding weekends/holidays, and 5-day advance notice enforcement), and read-only Sections 7.A–7.D. Applicants may save drafts (`DRAFT`), submit applications (`SUBMITTED`), and download printable A4 CS Form No. 6 PDFs. |
| `docs/migration/page-map.md` — Section 2 (`leaves/approval_queue.php`) | States `/approvals` is `MHO_HEAD` only and transitions directly from `PENDING` to `APPROVED`/`REJECTED`. | Enforces a two-stage approval chain: Stage 2 Direct Supervisor (`profiles.supervisor_id`) records Section 7.B (`RECOMMENDED`/`NOT_RECOMMENDED` with mandatory reason), followed by Stage 3 Executive Decision (`MHO_HEAD`, active `Acting MHO Head / OIC` delegate, or configured Higher Authority) recording Section 7.C/7.D (`APPROVED`/`DISAPPROVED`). Self-action is blocked at database/RLS level. | The Approval Queue (`/approvals`) supports a two-stage review chain: (1) the employee's assigned Direct Supervisor records Section 7.B Recommendation (`RECOMMENDED` or `NOT_RECOMMENDED` with a required reason), and (2) the Municipal Health Officer—or an active Acting MHO Head / OIC delegate or configured Higher Authority—issues the final Section 7.C/7.D decision (`APPROVED` or `DISAPPROVED`). Self-approval and self-recommendation are blocked by PostgreSQL row-level security and `SECURITY DEFINER` RPCs. |
| `docs/migration/business-rules.md` — Section 2.4 & 6 | References `PENDING`, `APPROVED`, `REJECTED` statuses and deducts credits on `PENDING -> APPROVED` without cancellation restoration or draft/recommendation states. | Uses `DRAFT -> SUBMITTED -> RECOMMENDED / NOT_RECOMMENDED -> APPROVED / DISAPPROVED` plus `CANCELLED`. Credits are deducted only upon final `APPROVED` decision and restored to `leave_balances` if an approved leave is later cancelled (`cancel_leave`). Every transition is logged to `approval_logs`. | Leave applications follow seven lifecycle states: `DRAFT`, `SUBMITTED`, `RECOMMENDED`, `NOT_RECOMMENDED`, `APPROVED`, `DISAPPROVED`, and `CANCELLED`. Leave credits are snapshotted at filing (Section 7.A) and deducted from `leave_balances` only upon final `APPROVED` action (`approve_leave`). Cancelling an already-approved leave (`cancel_leave`) restores the deducted paid days to the employee's balance, and every workflow action is recorded in `approval_logs`. |
| `docs/migration/page-map.md` — Section 2 (`admin/users.php`) | Lists only `PersonnelDirectoryScreen` without barangay grouping, coverage gaps, or delegation management. | Adds `PersonnelByBarangayScreen` (`/admin/personnel-by-barangay`) seeded with the 22 barangays of Manolo Fortich, live "On Leave" vs "Active" badges, 30-day upcoming leave counts, and coverage-gap alerts, plus `DelegationScreen` (`/admin/delegation`) for Acting Head / OIC management. | To monitor rural health station coverage, the **Personnel by Barangay** module (`/admin/personnel-by-barangay`) groups MHO personnel across the 22 barangays of Manolo Fortich, Bukidnon, showing live "On Leave" versus "Active" status, employment status, contact numbers, and 30-day upcoming leave summaries. Additionally, the **Delegation** module (`/admin/delegation`) allows the MHO Head or MHO Admin to assign and revoke date-bounded Acting MHO Head / OIC delegations. |

---

## Part 2: Ready-to-Paste Manuscript Replacement Paragraphs

### 2.1 Process Description (Leave Application & CS Form No. 6 Digitization)
The Leave Management Module of the Municipal Health Office (MHO) Decision Support System (DSS) Portal digitizes the Civil Service Commission (CSC) Form No. 6 (Revised 2020) Application for Leave. Authenticated personnel (`STAFF`, `MHO_ADMIN`, and `MHO_HEAD`) may file applications for themselves, while `MHO_ADMIN` and `MHO_HEAD` may also file on behalf of registered employees or walk-in personnel. The form mirrors the official document structure across Sections 1–5 (Office/Department, Employee Name in Last–First–Middle format, Date of Filing, Position, Optional Salary, and read-only Assigned Barangay and Direct Supervisor), Section 6.A (Leave Type with legal basis and 5-day advance filing enforcement for Vacation, Mandatory/Forced, Special Privilege, Wellness, and Compensatory Time-Off leaves), Section 6.B (type-specific details validated both client-side and server-side), Section 6.C (inclusive dates with automatic computation of working days excluding weekends and configured holidays), and Section 6.D (Commutation request). Sections 7.A–7.D remain read-only for the applicant during filing, displaying a live preview of Section 7.A leave credit balances. Applicants may save an application as a `DRAFT` or submit it immediately (`SUBMITTED`), and can download a printable A4 CSC Form No. 6 PDF at any time—showing a `DRAFT / PENDING` watermark prior to approval and full Section 7.A–7.D approval details once approved.

### 2.2 Approval Flow (Supervisor Recommendation, MHO Head, Acting Head / OIC, and Cancellation)
Leave applications follow an explicit, server-enforced multi-stage approval workflow:
1. **Filing (`DRAFT` / `SUBMITTED`)**: Upon submission, the database generates a sequential control number (`Leave-YYYY-NNNNNN`), freezes a Section 7.A credit snapshot, evaluates DSS staffing and balance advisories, and logs the submission in `approval_logs`.
2. **Direct Supervisor Review — Section 7.B (`RECOMMENDED` / `NOT_RECOMMENDED`)**: If the applicant has an assigned `supervisor_id`, only that Direct Supervisor may review the `SUBMITTED` request and record a Section 7.B recommendation (*For Approval* or *For Disapproval*) together with a mandatory justification reason.
3. **Executive Final Decision — Sections 7.C & 7.D (`APPROVED` / `DISAPPROVED`)**: Only the `MHO_HEAD`, an active **Acting MHO Head / OIC** delegate (within an active, unrevoked `approval_delegations` date range), or a configured **Next Higher Authority** (specifically when the `MHO_HEAD` is the applicant) can issue the final executive decision. No user is permitted to recommend or approve their own leave application; all checks are enforced in PostgreSQL `SECURITY DEFINER` functions and Row-Level Security (RLS) policies. Leave credits are deducted from `leave_balances` only upon final `APPROVED` status.
4. **Cancellation (`CANCELLED`)**: Applicants may cancel their own applications prior to final approval. If an already-`APPROVED` leave must be cancelled by the MHO Head, Acting Head, or MHO Admin, the system automatically restores the deducted paid leave days back to `leave_balances`.

### 2.3 Role Definitions
- **Employee / Health Personnel (`STAFF`)**: Views personal leave balances, barangay assignment, and leave history; creates, saves as draft, submits, and cancels pre-approval leave applications; downloads CS Form No. 6 PDFs.
- **Direct Supervisor (Contextual Role via `profiles.supervisor_id`)**: Reviews `SUBMITTED` leave applications of assigned subordinates and records mandatory Section 7.B recommendations (`RECOMMENDED` or `NOT_RECOMMENDED`) with remarks.
- **MHO Administrator (`MHO_ADMIN`)**: Manages user registrations, role assignments, direct supervisor mappings, leave credit allocations, confidential salary records, barangay deployments, walk-in/on-behalf leave filings, and Acting Head delegations; cannot self-approve or finalize leaves unless holding an active OIC delegation or Higher Authority designation.
- **Municipal Health Officer (`MHO_HEAD`)**: Serves as the primary executive approving authority for Section 7.C/7.D decisions, monitors barangay staffing coverage and audit logs, manages barangay assignments, and delegates OIC signing authority during absences.
- **Acting MHO Head / OIC (Delegated Role via `approval_delegations`)**: Temporarily exercises `MHO_HEAD` final approval and disapproval authority within an assigned `start_date`–`end_date` window, clearly badged as *Acting MHO Head / OIC* in the portal and recorded as `acting_head` in `approval_logs`.
- **Next Higher Authority (Configured via `system_settings.higher_authority_user_id`)**: Designated authority authorized to review and decide on leave applications filed by the `MHO_HEAD` when self-approval is blocked.

### 2.4 Flowchart and Use-Case Description
**Use-Case Summary — File, Review, and Decide Leave Application**:
- **Primary Actors**: Applicant (`STAFF` / `MHO_ADMIN` / `MHO_HEAD`), Direct Supervisor, MHO Head (or Acting MHO Head / OIC).
- **Preconditions**: Actor accounts are approved (`status = 'approved'`) and active; employee has leave balances initialized and (optionally) a barangay and direct supervisor assigned.
- **Main Flow**:
  1. Applicant fills out CS Form No. 6 Sections 1–6.D and saves as `DRAFT` or submits as `SUBMITTED`.
  2. System computes working days, validates 5-day advance filing rules and Section 6.B details, freezes Section 7.A credit snapshot, computes DSS advisory, and notifies the Direct Supervisor via pending badge.
  3. Direct Supervisor records Section 7.B recommendation (`RECOMMENDED` or `NOT_RECOMMENDED`) with a required reason.
  4. MHO Head (or active Acting MHO Head / OIC) reviews Section 7.B, DSS staffing metrics, and barangay coverage, then records Section 7.C approval (with/without pay breakdown) or Section 7.D disapproval (with reason).
  5. On `APPROVED`, system deducts paid days from `leave_balances`, updates the status timeline, logs the action in `approval_logs` and `audit_logs`, and unlocks the finalized CS Form No. 6 PDF without watermark.
- **Alternative Flows**:
  - *A1 (MHO Head unavailable)*: Active `approval_delegations` OIC acts as `acting_head`; if MHO Head is the applicant, the active OIC or configured Next Higher Authority decides.
  - *A2 (Cancellation)*: Applicant cancels pre-approval -> `CANCELLED` (no credit change); MHO Head/Admin cancels `APPROVED` leave -> `CANCELLED` and paid leave credits are restored.

```mermaid
flowchart TD
    A[Applicant opens CS Form No. 6] --> B{Save Draft or Submit?}
    B -- Save Draft --> C[Status: DRAFT]
    C --> D[Applicant submits draft]
    B -- Submit --> E[Status: SUBMITTED]
    D --> E
    E --> F{Has Direct Supervisor?}
    F -- Yes --> G[Direct Supervisor reviews & records Sec. 7.B + Reason]
    G -- For Approval --> H[Status: RECOMMENDED]
    G -- For Disapproval --> I[Status: NOT_RECOMMENDED]
    F -- No / Walk-in --> J[Ready for Executive Decision]
    H --> J
    I --> J
    J --> K{MHO Head / Active OIC / Higher Authority decides}
    K -- Approve Sec. 7.C --> L[Status: APPROVED & Deduct Credits]
    K -- Disapprove Sec. 7.D --> M[Status: DISAPPROVED]
    E -. Applicant cancels .-> N[Status: CANCELLED]
    H -. Applicant cancels .-> N
    I -. Applicant cancels .-> N
    L -. MHO/Admin cancels .-> O[Status: CANCELLED & Restore Credits]
```
