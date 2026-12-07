# MHO DSS Leave Portal — As-Built Leave Workflow Specification

This document describes the as-built Leave Management module of the Municipal Health Office (MHO) Decision Support System (DSS) Portal for the Municipality of Manolo Fortich, Bukidnon (React 19 + Vite + TypeScript + Tailwind CSS v4 + Supabase PostgreSQL + Vercel).

---

## 1. Roles and Permissions

### Base Account Roles (`public.user_role`)
| Role | Scope & Responsibilities |
| :--- | :--- |
| **`STAFF`** | Approved regular health personnel. Can view own profile/barangay assignment, view own leave credits, file self-service leave applications (save as Draft or Submit), submit drafts, cancel own pre-approval applications, view own leave history/timeline, and download CS Form No. 6 PDFs. If assigned as another employee's `supervisor_id`, also gains access to Stage 2 Supervisor Recommendation (`/approvals`). |
| **`MHO_ADMIN`** | System and personnel administrator. Can do everything `STAFF` can do plus: file leave on behalf of registered employees or walk-in personnel (`/admin/leaves/file`), view all leave applications and calendar (`/admin/leaves`), manage user registrations/roles/supervisors/credits/salary (`/admin/users`), manage barangay deployments (`/admin/personnel-by-barangay`), assign/revoke Acting Head delegations (`/admin/delegation`), and cancel approved leaves to restore credits. Cannot approve/disapprove final leaves unless designated as an active Acting Head / OIC delegate or configured Higher Authority. |
| **`MHO_HEAD`** | Municipal Health Officer (executive approver). Can view all personnel, barangay deployments, leave monitor/calendar, and audit logs (`/reports/audit-logs`); manage barangay assignments and delegations; record final approval (Section 7.C) or disapproval (Section 7.D) on leaves of other personnel; and cancel approved leaves to restore credits. Cannot act on their own leave application. |

### Contextual / Delegated Authorities
| Contextual Role (`acting_as`) | How Assigned | Authority |
| :--- | :--- | :--- |
| **Direct Supervisor** (`supervisor`) | Set via `profiles.supervisor_id` by `MHO_ADMIN` / `MHO_HEAD`. | Reviews `SUBMITTED` applications of their direct reports and records Section 7.B Recommendation (`RECOMMENDED` or `NOT_RECOMMENDED`) with a required reason via `recommend_leave()`. |
| **Acting MHO Head / OIC** (`acting_head`) | Configured in `approval_delegations` with `start_date`, `end_date`, and `reason` (`revoked_at IS NULL`). | While active in Asia/Manila date window, receives the same Section 7.C / 7.D decision authority as `MHO_HEAD` and is badged **Acting MHO Head / OIC** in the UI. Cannot decide on own leave. |
| **Next Higher Authority** (`higher_authority`) | Configured via `system_settings.key = 'higher_authority_user_id'`. | Authorized to approve/disapprove leave applications filed by the `MHO_HEAD` when no self-approval is allowed. |

---

## 2. Step-by-Step Leave Process (CSC Form No. 6, Revised 2020)

1. **Form Preparation & Filing (`LeaveFilingPage.tsx`)**:
   - **Modes**: *File for Myself* (`STAFF`, `MHO_ADMIN`, `MHO_HEAD`) or *File On Behalf / Walk-in* (`MHO_ADMIN`, `MHO_HEAD`).
   - **Header (Sections 1–5)**: `1. Office / Department`, `2. Name (Last, First, Middle)`, `3. Date of Filing`, `4. Position *`, `5. Salary` (optional/toggleable from `employee_compensation`), plus read-only **Assigned Barangay** and **Direct Supervisor**.
   - **Application Details (Sections 6.A–6.D)**:
     - `6.A`: Leave type from `public.leave_types` with legal basis displayed underneath and 5-day advance filing notice enforcement (`VL`, `FL`, `SPL`, `WL`, `CTO`).
     - `6.B`: Conditional specifics validated both client-side and server-side (`validate_leave_details`): destination (`Within the Philippines` / `Abroad`), medical care (`In Hospital` / `Out Patient` + illness), SLBW illness, Study purpose, Other purpose (`monetization` / `terminal_leave`), or custom details.
     - `6.C`: Inclusive dates and auto-computed working days excluding weekends (and any dates in a `holidays` table if present via `countWorkingDays`).
     - `6.D`: Commutation (`Not Requested` / `Requested`).
   - **Section 7 Read-Only Preview**: Applicant sees live read-only Section 7.A (Leave Credits certification table), 7.B (Supervisor Recommendation placeholder), and 7.C/7.D (MHO Head action placeholder).
   - **Save or Submit**: Applicant clicks **Save as Draft** (`status = 'DRAFT'`) or **Submit Leave Application** (`status = 'SUBMITTED'`). Database trigger `trg_leave_applications_pre_insert` generates `control_number` (`Leave-YYYY-NNNNNN`), computes `working_days`, freezes `credits_snapshot`, and populates `dss_recommendation`; `trg_leave_applications_after_insert` writes the initial `approval_logs` entry.
   - Drafts can later be submitted via `submit_draft_leave(p_leave_id)`.

2. **Direct Supervisor Review — Section 7.B (`ApprovalQueueScreen.tsx` / `recommend_leave`)**:
   - Pending `SUBMITTED` applications appear in the assigned `supervisor_id`'s **Approval Queue** (with a live pending count badge in the sidebar).
   - Supervisor opens the **Supervisor Recommendation (7.B)** dialog (`DecisionDialog.tsx`), selects **For Approval** or **For Disapproval**, and enters a **mandatory reason**.
   - `recommend_leave(p_leave_id, p_recommendation, p_reason)` verifies `auth.uid() = profiles.supervisor_id`, blocks self-recommendation, transitions status to `RECOMMENDED` or `NOT_RECOMMENDED`, and appends a `supervisor` row to `approval_logs`.
   - *(If an employee has no `supervisor_id` assigned or is a walk-in, `MHO_ADMIN` or `MHO_HEAD` may record 7.B or proceed directly to final decision.)*

3. **Executive Final Decision — Sections 7.C & 7.D (`ApprovalQueueScreen.tsx` / `approve_leave` / `reject_leave`)**:
   - Applications in `RECOMMENDED` or `NOT_RECOMMENDED` (or unassigned `SUBMITTED`) enter the **MHO Head / Acting Head Final Decision** queue.
   - Authorized decider (`MHO_HEAD`, active `Acting MHO Head / OIC` delegate, or configured `higher_authority_user_id` when applicant is `MHO_HEAD`) reviews applicant details, assigned barangay, DSS advisory, and 7.B recommendation.
   - **Approve (`approve_leave`)**: Records Section 7.C (`approved_days_with_pay`, `approved_days_without_pay`, `approved_others`, `admin_remarks`), sets `status = 'APPROVED'`, `acting_as`, `processed_by_admin_id`, `processed_at`, deducts `approved_days_with_pay` from `leave_balances`, and logs to `approval_logs` and `audit_logs`.
   - **Disapprove (`reject_leave`)**: Requires `p_disapproval_reason` (Section 7.D), sets `status = 'DISAPPROVED'`, does not deduct credits, and logs to `approval_logs` and `audit_logs`.

4. **Cancellation & Credit Restoration (`cancel_leave`)**:
   - **Before Approval**: The applicant (or filing admin) can cancel an application in `DRAFT`, `SUBMITTED`, `RECOMMENDED`, or `NOT_RECOMMENDED` status (`status = 'CANCELLED'`).
   - **After Approval**: `MHO_HEAD`, an active `Acting MHO Head / OIC`, or `MHO_ADMIN` can cancel an `APPROVED` leave; `cancel_leave` automatically restores `approved_days_with_pay` back into `leave_balances` (synced to `profiles` via `trg_sync_leave_balances_to_profiles`) and logs the restoration in `approval_logs`.

---

## 3. Statuses and Allowed Transitions

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Save as Draft
    [*] --> SUBMITTED: Submit Leave Application
    DRAFT --> SUBMITTED: submit_draft_leave (Applicant / Filing Admin)
    DRAFT --> CANCELLED: cancel_leave (Applicant)
    SUBMITTED --> RECOMMENDED: recommend_leave = for_approval (Direct Supervisor)
    SUBMITTED --> NOT_RECOMMENDED: recommend_leave = for_disapproval (Direct Supervisor)
    SUBMITTED --> CANCELLED: cancel_leave (Applicant)
    RECOMMENDED --> APPROVED: approve_leave (MHO Head / Acting Head / Higher Authority)
    RECOMMENDED --> DISAPPROVED: reject_leave (MHO Head / Acting Head / Higher Authority)
    RECOMMENDED --> CANCELLED: cancel_leave (Applicant)
    NOT_RECOMMENDED --> APPROVED: approve_leave (MHO Head / Acting Head / Higher Authority)
    NOT_RECOMMENDED --> DISAPPROVED: reject_leave (MHO Head / Acting Head / Higher Authority)
    NOT_RECOMMENDED --> CANCELLED: cancel_leave (Applicant)
    APPROVED --> CANCELLED: cancel_leave (MHO / Admin - restores credits)
    DISAPPROVED --> [*]
    CANCELLED --> [*]
```

*Legacy compatibility*: Existing historical rows in `'PENDING'` and `'REJECTED'` are migrated to `'SUBMITTED'` and `'DISAPPROVED'` respectively in `0013_supervisor_and_delegation_workflow.sql`, and frontend status helpers normalize legacy strings safely.

---

## 4. Acting Head / Higher Authority Rules When MHO Head Is Unavailable

- **Active Delegation (`approval_delegations`)**: Managed on `/admin/delegation` (`DelegationScreen.tsx`) by `MHO_HEAD` or `MHO_ADMIN` via `create_approval_delegation` and `revoke_approval_delegation`.
- `public.is_active_delegate(auth.uid())` evaluates `TRUE` when a non-revoked delegation (`revoked_at IS NULL`) covers today's server date in `Asia/Manila` (`start_date <= today <= end_date`) and the delegate is active and approved.
- **When MHO Head files their own leave**:
  - `approve_leave` and `reject_leave` strictly reject `v_app.user_id = auth.uid()`.
  - Either an active **Acting MHO Head / OIC** delegate OR the user configured in `system_settings` (`higher_authority_user_id`) is authorized to decide on the MHO Head's application.

---

## 5. Leave Credit & Calendar Rules

- **Snapshot at Filing**: `credits_snapshot` captures Section 7.A (`total_earned`, `less_this_app`, `balance`, `as_of_date`) at insert time without deducting credits.
- **Deduction Timing**: Credits are deducted from `public.leave_balances` **only upon final approval** (`approve_leave`), using `approved_days_with_pay` (`VL` -> `vacation_credits`, `SL` -> `sick_credits`, `CALAMITY`/`EL` -> `emergency_credits`).
- **Restoration**: Cancelling an `APPROVED` leave via `cancel_leave` adds `approved_days_with_pay` back to the corresponding bucket in `leave_balances`.
- **Sync**: Trigger `trg_sync_leave_balances_to_profiles` keeps `profiles.{vacation,sick,emergency}_credits` synchronized with `leave_balances`.
- **5-Day Advance Filing Notice**: Enforced client-side (`LeaveFilingPage.tsx`) and server-side (`trg_enforce_advance_filing_rule`) for `VL`, `FL`, `SPL`, `WL`, and `CTO`.
- **Working Days**: Computed excluding Saturdays and Sundays (`count_weekdays` server-side; `countWorkingDays` client-side with optional `holidays` table exclusion).

---

## 6. Printable CS Form No. 6 PDF Generation (`src/lib/leavePdf.ts`)

- Client-side A4 PDF generation using `pdf-lib`.
- **Blank Mode**: Printable empty CSC Form No. 6 (Revised 2020) with all sections 1–7.D, checkboxes, and signature lines (`CS-Form-6_Blank_<YYYY-MM-DD>.pdf`).
- **Pre-Filled Mode**: Populated from saved `leave_applications` rows (`CS-Form-6_<LastName>_<YYYY-MM-DD>.pdf`).
- **Watermark & Final Details**: Unapproved applications display a diagonal `DRAFT / PENDING` watermark (or `DISAPPROVED` / `CANCELLED` if finalized as such). Approved applications render Section 7.A–7.D values, approver name, and `processed_at` date without a draft watermark.
- Available on `LeaveFilingPage.tsx`, `CSForm6DetailModal.tsx`, `LeaveMonitorHub.tsx`, and `ExecutiveDashboard.tsx`.

---

## 7. Per-Barangay Personnel Monitoring (`PersonnelByBarangayScreen.tsx`)

- Route `/admin/personnel-by-barangay` (`MHO_ADMIN` and `MHO_HEAD` only).
- Displays all 22 official barangays of Manolo Fortich, Bukidnon (`public.barangays`), plus an Unassigned/Central Office group.
- Per-barangay summary shows **Total Personnel**, **On Leave Today**, **Upcoming Leaves (Next 30 Days)**, and a **Coverage Gap** indicator.
- Each employee card/row shows Name, Position/Designation, Employment Status, Contact Number, and live availability badge (**On Leave** from approved leaves covering today vs **Active**).
- `MHO_ADMIN` and `MHO_HEAD` can assign, edit, and reassign deployments via `update_personnel_assignment()`. Employees can view only their own profile/assignment under RLS (`profiles_select_own`).
- Assigned barangay is shown read-only on `LeaveFilingPage.tsx`, `ApprovalQueueScreen.tsx`, `DecisionDialog.tsx`, and `CSForm6DetailModal.tsx`.

---

## 8. Database Schema Additions (Migrations `0012` & `0013`)

| Object | Columns / Purpose |
| :--- | :--- |
| `public.barangays` | `id`, `name`, `municipality` (seeded with the 22 barangays of Manolo Fortich). RLS enabled & forced. |
| `public.profiles` (extended) | `barangay_id` (FK -> `barangays.id`), `employment_status`, `contact_number`, `supervisor_id` (FK -> `profiles.id`, self-check constraint). |
| `public.approval_delegations` | `id`, `delegator_id`, `delegate_id`, `start_date`, `end_date`, `reason`, `created_by`, `revoked_at`, `created_at`. RLS enabled & forced. |
| `public.approval_logs` | `id`, `application_id`, `actor_id`, `acting_as`, `action`, `remarks`, `"timestamp"`. RLS enabled & forced. |
| `public.leave_applications` (extended) | `status` migrated to `TEXT` (`DRAFT`, `SUBMITTED`, `RECOMMENDED`, `NOT_RECOMMENDED`, `APPROVED`, `DISAPPROVED`, `CANCELLED`); added `recommended_by`, `recommended_at`, `submitted_at`, `cancelled_at`, `cancelled_by`, `acting_as`. |
| New / Updated RPCs | `update_personnel_assignment`, `assign_employee_supervisor`, `submit_draft_leave`, `recommend_leave`, `approve_leave`, `reject_leave`, `cancel_leave`, `create_approval_delegation`, `revoke_approval_delegation`, `is_active_delegate`, `is_configured_higher_authority`. |
