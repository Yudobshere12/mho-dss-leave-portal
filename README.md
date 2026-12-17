# MHO DSS Leave Portal — Municipality of Manolo Fortich

A web-based **Leave Management and Decision Support System (DSS)** built for the **Office of the Municipal Health (MHO), Municipality of Manolo Fortich, Bukidnon**. The portal digitizes **Civil Service Commission (CSC) Form No. 6 (Revised 2020)**, enforces a multi-stage approval chain (Applicant → Direct Supervisor → MHO Head / Acting Head OIC / Next Higher Authority), monitors staffing coverage, vacancy rates, and staff-mix across both **5 client facilities** (*Admin [MHO]*, *RHO Line-in*, *Sankanan Line-in*, *RHO Alae*, *RHO Maluko*) and **Main MHO + 22 barangays (23 designated units)**, tracks longitudinal employment history (`employee_employment_history`), 3-year PRC license expiration alerts with a configurable 10 working-day renewal window, age 60/65 retirement & non-destructive archiving, MHO events & peak-period blackout dates, enforces **Republic Act No. 10173 (Data Privacy Act of 2012)** NDA column-level protections across **18 PostgreSQL tables**, and generates printable A4 CS Form No. 6 PDFs client-side.

---

## Table of Contents

1. [System Objectives & Scope](#1-system-objectives--scope)
2. [Technology Stack & UI Architecture](#2-technology-stack--ui-architecture)
3. [User Roles, Security & RA 10173 Privacy](#3-user-roles-security--ra-10173-privacy)
4. [Core Functional Modules](#4-core-functional-modules)
5. [Leave Application Lifecycle & Business Rules](#5-leave-application-lifecycle--business-rules)
6. [Decision Support System (DSS) & Workforce Safeguards](#6-decision-support-system-dss--workforce-safeguards)
7. [Application Routes & Screen Map](#7-application-routes--screen-map)
8. [Database Schema & Migrations (`0001`–`0028`)](#8-database-schema--migrations-00010028)
9. [Project Structure](#9-project-structure)
10. [Local Setup, Testing & Verification](#10-local-setup-testing--verification)
11. [Deployment (Supabase + Vercel)](#11-deployment-supabase--vercel)
12. [Documentation Index](#12-documentation-index)

---

## 1. System Objectives & Scope

The MHO DSS Leave Portal replaces manual paper-based leave processing with an auditable, rule-enforced workflow tailored to local government health operations:

- **Standardized CSC Form No. 6 (Revised 2020)**: Captures Sections 1–5 (Office, Name, Date of Filing, Position, Optional Confidential Salary), Sections 6.A–6.D (16 Leave Categories with legal basis, conditional leave details, working days, commutation), and Sections 7.A–7.D (Leave Credit Certification, Direct Supervisor Recommendation, Approved/Disapproved Breakdown).
- **Automated Leave Credit Integrity**: Snapshots balances on filing (`credits_snapshot`), checks plantilla vs. non-plantilla leave credit eligibility (`Permanent` / `Co-Terminous` / `Casual` vs. `Job Order` / `Contractual`), deducts credits only upon final approval, and restores paid days if an approved leave is cancelled.
- **Employee Profile & Auto-ID (`MHO-001`)**: Four-section employee profile (`/profile` via `MyProfileScreen.tsx`) capturing header/account info (`MHO-001` auto-generated employee ID, role/title, account type, employment status), NDA-protected personal info (`contact_number`, `email`, `home_address`, `date_of_birth`), employment info (position, employment type, assigned facility, direct supervisor), and PRC professional license tracking.
- **Clinical Coverage, 5 Client Facilities & Barangay Scaling**: Supports the **5 client facilities** (*Admin (Municipal Health Office)*, *RHO Line-in*, *Sankanan Line-in*, *RHO Alae*, and *RHO Maluko*) alongside the **Main MHO + 22 Barangay Health Units (23 designated units)** with configurable `authorized_slots`, `vacancyRate (%)`, `min_duty_staff`, `role_quotas`, and `understaffing_min_by_facility_role`, while tracking COS/JO-to-Regular employment timelines (`employee_employment_history`), optional/mandatory age 60/65 retirement, non-destructive separation archiving (`is_archived`), and configurable `90`/`60`/`30`-day PRC license alerts plus a `10` working-day renewal window (`license_renewal_grace_working_days`).
- **MHO Event Calendar, Peak Blackouts & Understaffing Projection**: Interactive monthly MHO Event Calendar (`mho_events`) highlighting configurable peak/blackout periods (`peak_blackout_periods`) with server-side filing enforcement/exemptions, paired with a live per-facility, per-role remaining headcount preview (`get_facility_staffing_projection()`) before final leave approval.
- **Accountable Multi-Stage Governance**: Separates filing, Direct Supervisor recommendation (7.B), and MHO Head / Acting Head (OIC) / Higher Authority decision (7.C / 7.D), blocking self-approval and requiring written override justification during critical understaffing.
- **Offline Leave Filing Resilience**: Supports client-side offline queueing in `localStorage` (`src/utils/offlineQueue.ts`) for leave submissions when connectivity drops (retaining only fields required for queue sync without caching extra confidential PII), syncing chronologically once back online.
- **Comprehensive Auditability & Print Compliance**: Logs record modifications (`audit_logs`) and workflow approvals (`approval_logs`) with confidential salary redaction, and generates A4 blank/pre-filled CS Form No. 6 PDFs client-side.

---

## 2. Technology Stack & UI Architecture

| Layer | Technology / Library | Version / Notes |
| :--- | :--- | :--- |
| **Frontend Framework** | React + TypeScript | `react@^19.3.1`, `typescript@~7.0.2` |
| **Build Tooling** | Vite | `vite@^8.3.6` |
| **Styling & Design System** | Tailwind CSS v4 + `@theme` tokens | `@tailwindcss/vite@^4.3.5`, `clsx`, `tailwind-merge` |
| **Typography Pairing** | EB Garamond + Inter | `@fontsource/eb-garamond@^5.3.1` (headings/titles/KPIs), `@fontsource/inter@^5.3.0` (dense UI/forms/tables) |
| **Routing** | React Router DOM | `react-router-dom@^7.18.5` (including `?mode=signup` persistence on `/login`) |
| **Server State & Queries** | TanStack React Query | `@tanstack/react-query@^5.107.1` |
| **Forms & Validation** | React Hook Form + Zod | `react-hook-form@^7.92.0`, `zod@^4.6.7`, `@hookform/resolvers@^7.0.6` |
| **PDF Generation** | pdf-lib | `pdf-lib@^1.17.1` (client-side A4 CSC Form No. 6 generation) |
| **UI & Motion** | Lucide React + Framer Motion | `lucide-react@^1.73.0`, `framer-motion@^14.14.0` (plus CSS GPU transitions respecting `prefers-reduced-motion`) |
| **Backend & Database** | Supabase (PostgreSQL + Auth + RLS) | `@supabase/supabase-js@^2.119.0` |
| **Testing & Linting** | Vitest + Testing Library + Oxlint | `vitest@^5.1.0`, `@testing-library/react@^16.3.3`, `jsdom`, `oxlint@^1.90.0` |
| **Hosting** | Vercel | SPA routing configured via `vercel.json` |

### Feedback, Validation & Accessibility Patterns
- **Zero-Shift Feedback (`src/context/ToastContext.tsx`)**: Global top-right toast notifications (`role="status"` for auto-dismissing success/info messages; `role="alert"` for warnings and manual-dismiss errors) with optional inline action triggers (e.g., direct CS Form No. 6 PDF download after submission).
- **Floating Field Validation (`src/components/FieldPopover.tsx`)**: Anchored `FieldErrorPopover` and focus-triggered `PasswordRulesPopover` components backed by shared Zod schemas (`src/lib/validation.ts`) and centralized messages (`src/lib/messages.ts`) so errors never push surrounding form controls.
- **Accessible Modals & Confirmation Guards (`src/components/Modal.tsx`, `src/components/ConfirmDialog.tsx`)**: Keyboard `Escape` dismissal, `Tab` focus trapping, focus restoration, and explicit confirmation modals before destructive actions (cancelling approved/pending leave, revoking OIC delegation, rejecting user requests, or discarding offline queued filings).

---

## 3. User Roles, Security & RA 10173 Privacy

### Authentication & Sliding Portal Entry (`src/pages/auth/LoginScreen.tsx`)
- Supports **Email & Password** sign-in/sign-up and **Google OAuth** via Supabase Auth (`src/context/AuthContext.tsx`).
- Two-panel interactive `/login` card with GPU-accelerated (`transform` + `opacity`) sliding overlay between **Sign In** and **Create Account**, synced with `?mode=signup` for page refresh and browser Back navigation, inert/aria-hidden handling for the inactive form, mobile stacked header fallback, and `prefers-reduced-motion` support.
- Database trigger `handle_new_user()` automatically creates a `public.profiles` row (default role `'STAFF'`, status `'pending'`) and initial `public.leave_balances` (`15.00` VL, `15.00` SL, `5.00` EL).
- **Approval Gate (`ApprovalGateRoute.tsx`)**: Unapproved accounts remain on `/pending` or `/denied` until reviewed by an `MHO_ADMIN` via `review_user()`.

### Role-Based Access Control (RBAC)

| Role (`public.user_role`) | Description & Permissions |
| :--- | :--- |
| **`STAFF`** | Regular health personnel. Views own profile, barangay deployment, leave credits, and leave history; files self-service leaves (Draft, Submitted, or Offline Queued); submits drafts; cancels own pre-approval requests; downloads CS Form No. 6 PDFs. If set as another employee's `supervisor_id`, accesses `/approvals` for Section 7.B recommendations. |
| **`MHO_ADMIN`** | Administrative Officer / HR Admin. Manages user approvals, roles, direct supervisors, separation lifecycle, license monitoring, leave credits, confidential compensation (`employee_compensation`), barangay & BHU facility quotas, walk-in/on-behalf leave filings, and Acting Head delegations. Cannot decide final Sections 7.C/7.D unless holding an active OIC delegation or Next Higher Authority designation. |
| **`MHO_HEAD`** | Municipal Health Officer (Executive Head). Reviews final leave requests, approves (7.C) or disapproves (7.D) applications (with mandatory justification on critical understaffing overrides), manages barangay deployments and Acting Head delegations, monitors peak load & coverage across all stations, and inspects system Audit Logs (`/reports/audit-logs`). Blocked from approving or recommending their own leave. |

### Contextual & Delegated Approval Authorities (`acting_as`)
- **Direct Supervisor (`supervisor`)**: Configured via `profiles.supervisor_id`; records Section 7.B Recommendation (`RECOMMENDED` or `NOT_RECOMMENDED` + reason).
- **Acting MHO Head / OIC (`acting_head`)**: Date-ranged (`approval_delegations`, active in `Asia/Manila` date, `revoked_at IS NULL`); exercises Section 7.C / 7.D final approval rights when the MHO Head is unavailable.
- **Next Higher Authority (`higher_authority`)**: Configured in `system_settings` (`higher_authority_user_id`); decides leave applications filed by `MHO_HEAD`, preventing self-approval.

### Database Enforcement & RA No. 10173 Compliance
- **Forced Row-Level Security (`FORCE ROW LEVEL SECURITY`)** on all 18 domain tables (`profiles`, `employee_private_details`, `employee_compensation`, `employee_employment_history`, `facilities`, `leave_applications`, `leave_balances`, `leave_types`, `leave_control_sequences`, `barangays`, `approval_delegations`, `approval_logs`, `notifications`, `license_alert_dispatches`, `mho_events`, `peak_blackout_periods`, `audit_logs`, `system_settings`).
- **NDA Column-Level Privacy (`docs/privacy-matrix.md`, Migration `0020`)**: Confidential employee details (`contact_number`, `personal_email`, `home_address`, `date_of_birth`, `prc_license_number`) are isolated in `public.employee_private_details` and masked in directory queries via `get_safe_personnel_directory()`, so unauthorized callers cannot read hidden NDA fields even via direct Supabase PostgREST queries.
- **Hardened RPCs**: State transitions (`submit_draft_leave`, `recommend_leave`, `approve_leave`, `reject_leave`, `cancel_leave`, `review_user`, `update_my_profile`, `admin_update_employee_profile`, `admin_assign_facility`, `update_personnel_assignment`, `upsert_facility`, `upsert_facility_bhu`, `record_retirement_decision`, `create_approval_delegation`, `revoke_approval_delegation`) run inside `SECURITY DEFINER` PostgreSQL functions (`SET search_path = ''`) verifying identity, approval status, roles/delegations, and `actor ≠ applicant`.
- **RA No. 10173 Safeguards (`PrivacyNoticeLink.tsx`, `src/utils/privacy.ts`, Migrations `0015` & `0020`)**:
  - Compact modal trigger explaining Data Privacy Act (RA No. 10173) compliance and required signup consent (`privacy_accepted_at`).
  - Confidential salary and PII isolation in `employee_compensation` and `employee_private_details` with strict field-level audit redaction (`monthly_salary`, `contact_number`, `home_address`, `date_of_birth`, `prc_license_number`, `personal_email` redacted as `"[REDACTED]"` in `audit_logs`).
  - Masking helpers (`maskEmail`, `maskContactNumber`, `formatProtectedSalary`) with explicit Reveal/Mask toggles and `log_data_privacy_event` audit logging on sensitive CSV exports.

---

## 4. Core Functional Modules

- **Executive / Employee Dashboard (`src/pages/dashboard/ExecutiveDashboard.tsx`, `src/components/EventCalendarPanel.tsx`)**: Live Vacation/Sick/Emergency balances, summary counts, Duty Staff Coverage Monitor (`min_duty_staff`), Expected Peak-Period Leave Load panel (`analyzePeakLoad` in `src/utils/peakLoad.ts`), interactive **Monthly Event & Peak/Blackout Calendar** (`mho_events` + `peak_blackout_periods`), notification alerts (`notifications`), category distribution, upcoming leaves, and CSV/PDF export.
- **Employee Profile & Lifecycle (`src/pages/profile/MyProfileScreen.tsx`)**: Four-section profile view (Header/Account Info with auto-generated `MHO-001` ID, Personal Info, Employment Info, and Professional PRC License Info), self-service edits restricted to non-protected contact fields via `update_my_profile()`, admin-controlled profile/facility updates via `admin_update_employee_profile()`, optional age 60 retirement vs. extension-to-65 actions (`record_retirement_decision()`), and automated age 65 mandatory retirement detection (`process_mandatory_retirements()`).
- **CSC Form No. 6 Leave Filing (`src/pages/leaves/LeaveFilingPage.tsx`)**: Self-service and On-Behalf / Walk-in modes, dynamic loading of 16 `leave_types` (`VL`, `FL`, `SL`, `ML`, `PL`, `SPL`, `SOLO`, `STUDY`, `VAWC`, `REHAB`, `SLBW`, `CALAMITY`, `ADOPT`, `WL`, `CTO`, `OTHER`), conditional Section 6.B inputs, weekend & optional `holidays` working-day computation, peak/blackout period highlighting and server-side overlap validation (`check_blackout_overlap`), Section 7.A credit calculation, separated employee blocking, non-plantilla LWOP advisories, Draft/Submit saving, and offline queue storage + sync.
- **Two-Stage Approval Queue, Understaffing Projection & Delegation (`ApprovalQueueScreen.tsx`, `DecisionDialog.tsx`, `FacilityHeadcountPreview.tsx`, `DelegationScreen.tsx`)**: Separates Stage 2 supervisor recommendations (7.B) from Stage 3 executive decisions (7.C/7.D), renders the live day-by-day remaining headcount per facility and per role from `get_facility_staffing_projection()` directly inside `DecisionDialog.tsx`, supports critical understaffing override confirmation + mandatory remarks, OIC delegation management, and editable CS Form 6 signatories/DSS thresholds (`system_settings`).
- **5 Facilities, Personnel by Barangay, Directory & User Management (`PersonnelByBarangayScreen.tsx`, `PersonnelDirectoryScreen.tsx`, `UserManagementScreen.tsx`)**:
  - Manages the **5 client facilities** (*Admin (Municipal Health Office)*, *RHO Line-in*, *Sankanan Line-in*, *RHO Alae*, *RHO Maluko*) alongside the **Main MHO (Central Office)** and **22 barangays of Manolo Fortich (23 entries)** (*Agusan Canyon, Alae, Dahilayan, Dalirig, Damilag, Dicklum, Guilang-guilang, Kalugmanan, Lindaban, Lingion, Lunocan, Maluko, Mambatangan, Mampayag, Mantibugao, Minsuro, San Miguel, Sankanan, Santiago, Santo Niño, Tankulan (Poblacion), Ticala*), plus **Add / Configure BHU** scaling (`upsert_facility_bhu`, `upsert_facility`).
  - Facility staffing dashboard tracking authorized plantilla slots, vacancies and percentage vacancy rates (`vacancyRate`), staff-mix cadre imbalance alerts, separated/archived personnel (`Active`, `Retired`, `Terminated`, `Resigned` + `separation_category` & `is_archived`), employment history timelines, age 60/65 retirement tracking, and `90`/`60`/`30`-day PRC/CSC license expiration alerts plus configurable `10` working-day renewal grace window (`license_renewal_grace_working_days`, `generate_prc_license_alerts()`, `license_alert_dispatches`, `src/utils/workforce.ts`).
- **CS Form No. 6 PDF Export (`src/lib/leavePdf.ts`)**: Client-side `pdf-lib` generator producing blank or pre-filled A4 CS Form No. 6 documents with Section 6/7 mappings, watermarked status overlays for unapproved/disapproved/cancelled filings, and signatory resolution.
- **Leave Monitor, Calendar & Audit Logs (`LeaveMonitorHub.tsx`, `LeaveCalendarView.tsx`, `AuditLogsScreen.tsx`)**: Search/filter table, interactive monthly calendar & mobile agenda with daily duty threshold badges, and `MHO_HEAD`-only Audit Ledger displaying diff-level `table_name`, `operation`, `old_values`, `new_values`, and `changed_fields` with CSV/print export.

---

## 5. Leave Application Lifecycle & Business Rules

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Save as Draft
    [*] --> SUBMITTED: Submit Application
    DRAFT --> SUBMITTED: submit_draft_leave (Applicant / Filing Admin)
    DRAFT --> CANCELLED: cancel_leave (Applicant)
    SUBMITTED --> RECOMMENDED: recommend_leave = for_approval (Direct Supervisor)
    SUBMITTED --> NOT_RECOMMENDED: recommend_leave = for_disapproval (Direct Supervisor)
    SUBMITTED --> CANCELLED: cancel_leave (Applicant)
    RECOMMENDED --> APPROVED: approve_leave (MHO Head / Active OIC / Higher Auth)
    RECOMMENDED --> DISAPPROVED: reject_leave (MHO Head / Active OIC / Higher Auth)
    RECOMMENDED --> CANCELLED: cancel_leave (Applicant)
    NOT_RECOMMENDED --> APPROVED: approve_leave (MHO Head / Active OIC / Higher Auth)
    NOT_RECOMMENDED --> DISAPPROVED: reject_leave (MHO Head / Active OIC / Higher Auth)
    NOT_RECOMMENDED --> CANCELLED: cancel_leave (Applicant)
    APPROVED --> CANCELLED: cancel_leave (MHO / Admin - restores credits)
    DISAPPROVED --> [*]
    CANCELLED --> [*]
```

1. **Working Days**: Excludes Saturdays and Sundays (`count_weekdays` in SQL; `countWorkingDays` in TS with optional `holidays` table dates). Zero-working-day ranges are rejected.
2. **5-Day Advance Notice**: Enforced client-side and by DB trigger `trg_enforce_advance_filing_rule` (`Asia/Manila` date) for categories with `requires_advance_filing = true` (`VL`, `FL`, `SPL`, `WL`, `CTO`).
3. **Credit Deduction & Restoration**: Balances deduct only on final `APPROVED` decision (`VL`/`FL` → `vacation_credits`, `SL` → `sick_credits`, `CALAMITY`/`EL` → `emergency_credits`), synced via `trg_sync_leave_balances_to_profiles`; cancelling an `APPROVED` leave restores `approved_days_with_pay`.
4. **Control Numbers**: Generated server-side in `Leave-YYYY-NNNNNN` format via `generate_leave_control_number()`.

---

## 6. Decision Support System (DSS) & Workforce Safeguards

Evaluated live during filing and persisted in `dss_recommendation` (`RECOMMENDED` vs. `NEEDS_REVIEW`):

1. **Advance Notice & Eligibility Check**: Checks `min_advance_days`, separation status (`Active` only), and plantilla paid-leave eligibility (`is_plantilla_leave_eligible`).
2. **Leave Credit Adequacy (`evaluate_leave_credits`)**: Verifies `leave_balances` meets requested working days.
3. **Schedule Conflict, Facility-Role Coverage & Peak Blackout Guard (`evaluate_schedule_conflict`, `check_blackout_overlap`, `get_facility_staffing_projection`)**:
   - Detects overlapping `APPROVED` leave dates and checks configurable `peak_blackout_periods` (warning or hard-blocking based on `enforcement_mode` and `exempt_leave_codes`).
   - Evaluates facility `min_duty_staff`, `role_quotas`, and `understaffing_min_by_facility_role`, projecting exact day-by-day remaining duty headcounts per facility and role (`FacilityHeadcountPreview.tsx` + `DecisionDialog.tsx`).
   - Flags critical understaffing in `DecisionDialog.tsx`; approvals under critical understaffing require explicit override confirmation and written justification (`p_critical_override = true` + remarks).
4. **Peak-Period Demand Forecast (`src/utils/peakLoad.ts`)**: Aggregates monthly concurrency and highlights critical months and year-end congestion ratios.

---

## 7. Application Routes & Screen Map

| Route | Component | Authorized Roles | Purpose |
| :--- | :--- | :--- | :--- |
| `/login` | `LoginScreen` | Public | Sliding Sign In / Create Account card (`?mode=signup`), Google OAuth, RA 10173 notice |
| `/forgot-password` | `ForgotPasswordScreen` | Public | Supabase password recovery email trigger |
| `/register` | `RegisterScreen` | Public | Redirects to `/login` |
| `/pending`, `/denied` | `ApprovalGateRoute` | Authenticated (Pending/Rejected) | Admin approval gate screens |
| `/dashboard` | `ExecutiveDashboard` | `STAFF`, `MHO_ADMIN`, `MHO_HEAD` | Credits, metrics, duty coverage, event & blackout calendar, peak-load forecast, alerts, CSV/PDF |
| `/profile` | `MyProfileScreen` | `STAFF`, `MHO_ADMIN`, `MHO_HEAD` | Four-section Employee Profile (`MHO-001` ID, Personal, Employment, PRC License), self-service edits & notifications |
| `/leaves/apply` | `LeaveFilingPage` | `STAFF`, `MHO_ADMIN`, `MHO_HEAD` | CSC Form No. 6 filing (Self / On-Behalf / Walk-in / Blackout Check / Offline Queue / Blank PDF) |
| `/admin/leaves/file` | `LeaveFilingPage` | `MHO_ADMIN` | Admin on-behalf / walk-in filing route |
| `/approvals` | `ApprovalQueueScreen` | `MHO_HEAD`, Active OIC, Higher Auth, Supervisors | Stage 2 (7.B) & Stage 3 (7.C/7.D) decision queues with per-facility/role headcount projection |
| `/admin/leaves` | `LeaveMonitorHub` | `MHO_ADMIN`, `MHO_HEAD` | Application monitor table, calendar view (with events & blackouts), CSV & Form 6 PDF export |
| `/admin/personnel` | `PersonnelDirectoryScreen` | `MHO_ADMIN`, `MHO_HEAD` | Privacy-safe Personnel directory (`MHO-001`), facility filter, licenses, retirement/separation & credits |
| `/admin/personnel-by-barangay` | `PersonnelByBarangayScreen` | `MHO_ADMIN`, `MHO_HEAD` | 5-facility & BHU staffing dashboard, vacancies, staff-mix alerts & facility config |
| `/admin/delegation` | `DelegationScreen` | `MHO_ADMIN`, `MHO_HEAD` | Acting MHO Head (OIC) delegation, Higher Authority, events/blackouts & signatory settings |
| `/admin/users` | `UserManagementScreen` | `MHO_ADMIN` | User review, full admin profile/facility edit, retirement decisions, roles, credits, licenses & salary |
| `/reports/audit-logs` | `AuditLogsScreen` | `MHO_HEAD` | Structured change-diff audit ledger (PII/salary redacted) with CSV/print export |

---

## 8. Database Schema & Migrations (`0001`–`0028`)

### Core Tables (18 Tables)
- `public.profiles` — Linked `auth.users` profiles, `employee_id` (`MHO-001`), role, approval `status`, `account_type`, `position`, `facility_id`, `barangay_id`, `supervisor_id`, `employment_status`, `staff_cadre`, separation/retirement extension & archival lifecycle fields (`separation_category`, `is_archived`, `retirement_extended_until`), PRC/CSC license expiry fields, `privacy_accepted_at`, synced credit mirrors, `is_active`.
- `public.employee_private_details` — Isolated NDA-protected PII (`contact_number`, `personal_email`, `home_address`, `date_of_birth`, `prc_license_number`) restricted strictly by RLS.
- `public.employee_compensation` — Isolated confidential `monthly_salary` (strict owner/MHO RLS).
- `public.employee_employment_history` — Longitudinal timeline tracking employment transitions (`HIRED`, `STATUS_CHANGE` such as COS/JO to Permanent, `TRANSFER`, `PROMOTION`, `EXTENSION`, `SEPARATION`, `REACTIVATION`).
- `public.facilities` — Client-requested 5 assigned facilities (*Admin (Municipal Health Office)*, *RHO Line-in*, *Sankanan Line-in*, *RHO Alae*, *RHO Maluko*) with `min_duty_staff`, `role_quotas`, and active flags.
- `public.barangays` — Main MHO + 22 barangays of Manolo Fortich (23 designated rows) with `unit_type`, `facility_name`, `authorized_slots`, `min_duty_staff`, `role_quotas`, and `is_active`.
- `public.leave_types` — 16 CSC & special leave definitions (`code`, `name`, `legal_basis`, `charged_to`, `requires_advance_filing`, `min_advance_days`).
- `public.leave_balances` — Authoritative credit balances (`vacation_credits`, `sick_credits`, `emergency_credits`).
- `public.leave_applications` — Full CS Form No. 6 records (`control_number`, `date_of_filing`, `details`, `commutation`, `credits_snapshot`, `recommendation`, pay breakdown, `status`, `acting_as`, timestamps).
- `public.leave_control_sequences` — Sequential annual counter for `Leave-YYYY-NNNNNN`.
- `public.approval_delegations` & `public.approval_logs` — OIC delegations and step-by-step approval history.
- `public.notifications` & `public.license_alert_dispatches` — In-app notifications and deduplicated PRC license alert dispatches (`90`/`60`/`30`/expired thresholds).
- `public.mho_events` & `public.peak_blackout_periods` — Dashboard monthly MHO events and configurable blackout/peak-period restrictions (`enforcement_mode`, `exempt_leave_codes`).
- `public.audit_logs` — Structured diff trail (`actor_id`, `table_name`, `record_id`, `operation`, `old_values`, `new_values`, `changed_fields`, salary & NDA PII redacted).
- `public.system_settings` — Runtime configuration (`min_duty_staff`, `office_name`, `hrmo_name`, `hrmo_title`, `mho_name`, `mho_title`, `higher_authority_user_id`, `license_alert_lead_days`, `retirement_optional_age`, `retirement_mandatory_age`, `understaffing_min_by_facility_role`, etc.).

### Ordered Migrations (`supabase/migrations/`)
1. `0001_init_schema.sql` — Base tables, enums, indexes, and initial audit trigger.
2. `0002_logic.sql` — `system_settings`, `count_weekdays`, DSS functions, approval RPCs.
3. `0003_dev_access.sql` — Initial development RLS policies (superseded by `0004`).
4. `0004_approval_rbac.sql` — `user_status` approval gate, `handle_new_user()`, `trg_protect_profiles`, forced RLS.
5. `0005_remove_lgu_hr.sql` — Standardizes roles to `STAFF`, `MHO_ADMIN`, `MHO_HEAD`.
6. `0006_leave_types.sql` — Dynamic `leave_types` table and foreign key.
7. `0007_leave_form_fields.sql` — CS Form No. 6 columns, `employee_compensation`, `leave_control_sequences`, `validate_leave_details`.
8. `0008_advance_filing_rule.sql` — `earliest_start_date()` and `trg_enforce_advance_filing_rule`.
9. `0009_fix_signup_and_leave_rls.sql` — Hardened signup trigger and leave insert RLS.
10. `0010_restore_pending_approval.sql` — Enforces `'pending'` status gate on self-signup.
11. `0011_sync_leave_balances_and_support_emergency.sql` — Credit mirror sync and Emergency Leave deduction.
12. `0012_barangays_and_assignments.sql` — Seeds 22 barangays and `update_personnel_assignment()`.
13. `0013_supervisor_and_delegation_workflow.sql` — 7-state workflow, `approval_delegations`, `approval_logs`, `submit_draft_leave`, `recommend_leave`, `cancel_leave`.
14. `0014_workforce_bhu_dss_safeguards.sql` — Multi-BHU quotas (`upsert_facility_bhu`), staff cadre, separation status, license expiry, plantilla eligibility, critical understaffing guard.
15. `0015_comprehensive_audit_and_privacy.sql` — Structured record modification audit trigger (`trg_func_record_audit`), salary redaction, RA 10173 consent/export RPCs.
16. `0016_restore_rls_policies_dropped_by_0005.sql` — Restores management RLS policies affected by `0005`.
17. `0017_fix_leave_routing_and_integrity.sql` — Fixes leave submission routing (`validate_leave_submission_routing`), `submit_draft_leave`, `approve_leave`, and assignment updates.
18. `0018_restore_management_select_rls.sql` — Restores management select policies across core tables.
19. `0020_privacy_foundation_and_migration_order_fix.sql` — Neutralizes legacy `001_profiles.sql`, isolates NDA PII into `employee_private_details`, adds `get_safe_personnel_directory()`, and redacts PII fields in `audit_logs`.
20. `0021_employee_profile_and_id.sql` — Auto-generates `MHO-001` employee IDs (`trg_func_assign_employee_id`), protects immutable profile fields (`trg_func_enforce_profile_integrity`), adds `update_my_profile()` and `admin_update_employee_profile()`.
21. `0022_facilities_assignment.sql` — Creates `facilities` (seeding the 5 client facilities), adds `profiles.facility_id`, `admin_assign_facility()`, and `upsert_facility()`.
22. `0023_prc_license_notifications.sql` — Adds `notifications`, `license_alert_dispatches`, `generate_prc_license_alerts()`, and `run_daily_workforce_maintenance()`.
23. `0024_retirement_and_separation.sql` — Adds `get_age_on_date()`, age 60/65 retirement workflow (`record_retirement_decision()`, `process_mandatory_retirements()`), and separation cleanup triggers.
24. `0025_events_and_peak_blackouts.sql` — Creates `mho_events` and `peak_blackout_periods`, adds `check_blackout_overlap()`, and integrates server-side blackout enforcement into submission triggers and `submit_draft_leave()`.
25. `0026_facility_role_understaffing_projection.sql` — Adds `get_facility_staffing_projection()` and integrates per-facility, per-role duty headcount projection into `evaluate_schedule_conflict()` and `approve_leave()`.
26. `0027_facility_names_and_license_window.sql` — Updates facility spellings (`RHO Line-in`, `Sankanan Line-in`), includes `laborer` under `Admin/Support`, and adds configurable `license_renewal_grace_working_days` (default `10` Mon–Fri working days).
27. `0028_employment_history_and_separation_archive.sql` — Adds `separation_category`, `is_archived`, and longitudinal `employee_employment_history` table with automatic profile-change & audit triggers.

*(Note: `001_profiles.sql` is an early template superseded/neutralized by `0020_privacy_foundation_and_migration_order_fix.sql`; always apply the canonical `0001`–`0028` sequence.)*

---

## 9. Project Structure

```text
├── docs/
│   ├── leave-workflow.md             # As-built leave workflow specification & Mermaid state diagram
│   ├── manuscript-changes.md         # Manuscript alignment documentation
│   ├── privacy-matrix.md             # NDA & RA 10173 field-level RBAC visibility matrix
│   ├── auth-phase-todo.md            # Auth rollout checklist
│   └── migration/                    # Legacy PHP-to-Supabase audit docs
├── scripts/migrate/                  # Legacy MySQL-to-Postgres data transform & verification scripts
├── src/
│   ├── assets/                       # Active MHO/LGU logos and login artwork
│   ├── components/                   # Layout, Header, Sidebar, Modal, ConfirmDialog, FieldPopover,
│   │                                 # PrivacyNoticeLink, CSForm6DetailModal, DecisionDialog,
│   │                                 # FacilityHeadcountPreview, EventCalendarPanel,
│   │                                 # LeaveStatusTimeline, LeaveCalendarView, DssAdvisoryCard, etc.
│   ├── context/                      # AuthContext.tsx, DevRoleContext.tsx, ToastContext.tsx
│   ├── hooks/                        # useSkeletonLoading.ts
│   ├── lib/                          # supabase.ts, permissions.ts, messages.ts, validation.ts,
│   │                                 # leaveTypes.ts, leaveStatus.ts, leavePdf.ts, barangays.ts,
│   │                                 # facilities.ts, dssPresenter.ts, systemSettings.ts, utils.ts
│   ├── pages/
│   │   ├── admin/                    # LeaveMonitorHub, PersonnelDirectoryScreen,
│   │   │                             # PersonnelByBarangayScreen, DelegationScreen, UserManagementScreen
│   │   ├── auth/                     # LoginScreen, PendingApprovalScreen, AccessDeniedScreen, PlaceholderScreens
│   │   ├── dashboard/                # ExecutiveDashboard
│   │   ├── leaves/                   # LeaveFilingPage, ApprovalQueueScreen
│   │   ├── profile/                  # MyProfileScreen
│   │   └── reports/                  # AuditLogsScreen
│   ├── types/database.types.ts       # TypeScript definitions matching Supabase schema & RPCs
│   └── utils/                        # weekday.ts, calendarUtils.ts, csv.ts, offlineQueue.ts,
│                                     # peakLoad.ts, privacy.ts, workforce.ts (+ unit tests)
├── supabase/
│   ├── migrations/                   # Ordered PostgreSQL migrations (0001 through 0028)
│   ├── seed.sql                      # Sample personnel, balances, applications, and audit logs
│   └── tests/                        # SQL logic and RBAC test scripts
├── tests/qa/                         # QA verification tests (migration safety, RBAC, lifecycle)
├── package.json
├── vercel.json                       # SPA fallback rewrite to /index.html
└── vite.config.ts
```

---

## 10. Local Setup, Testing & Verification

### Prerequisites
- Node.js (LTS recommended) and npm
- A Supabase project (hosted or local via Supabase CLI)

### Installation & Configuration
```bash
npm install
cp .env.example .env
```

Set your Supabase credentials in `.env`:
```env
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-public-key
```
> Never expose `service_role` keys in client code. In local development (`import.meta.env.DEV`), `DevRoleContext` provides fallback profiles when offline.

### Scripts
```bash
npm run dev      # Start Vite development server (http://localhost:5173)
npm run build    # Typecheck (tsc -b) + production Vite build to dist/
npm run lint     # Run oxlint across the codebase
npm test         # Run Vitest unit & component test suite (22 test files, 99 tests)
```

---

## 11. Deployment (Supabase + Vercel)

1. **Database**: Link your Supabase project and push all migrations (`0001`–`0028`):
   ```bash
   supabase link --project-ref <your-project-ref>
   supabase db push
   ```
   Optionally load `supabase/seed.sql` in non-production environments and promote an initial `MHO_ADMIN` account in `public.profiles` (`status = 'approved'`).
2. **Vercel**:
   - Import the repository with **Framework Preset**: `Vite`, **Root Directory**: `./`, **Build Command**: `npm run build`, **Output Directory**: `dist`.
   - Configure environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
   - `vercel.json` rewrites all routes to `/index.html` so direct navigation to `/dashboard`, `/approvals`, `/admin/personnel-by-barangay`, and `/admin/delegation` resolves without 404s.

---

## 12. Documentation Index

- **[As-Built Leave Workflow Specification](docs/leave-workflow.md)** — Detailed step-by-step process, roles, state transitions, delegation rules, PDF specs, barangay monitoring, and schema additions.
- **[Manuscript Alignment Notes](docs/manuscript-changes.md)** — Mismatch comparison against legacy docs plus system workflow descriptions.
- **[Legacy Migration Audit](docs/migration/business-rules.md)** — Original PHP-to-Supabase business rules, page map, and schema blueprint.
