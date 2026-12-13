# MHO DSS Leave Portal — Municipality of Manolo Fortich

A web-based **Leave Management and Decision Support System (DSS)** built for the **Office of the Municipal Health (MHO), Municipality of Manolo Fortich, Bukidnon**. The portal digitizes **Civil Service Commission (CSC) Form No. 6 (Revised 2020)**, enforces a multi-stage approval chain (Applicant → Direct Supervisor → MHO Head / Acting Head OIC / Next Higher Authority), monitors staffing coverage, staff-mix quotas, license validity, and peak-period leave demand across the **Main MHO and 22 barangays of Manolo Fortich**, enforces **Republic Act No. 10173 (Data Privacy Act of 2012)** safeguards, and generates printable A4 CS Form No. 6 PDFs client-side.

---

## Table of Contents

1. [System Objectives & Scope](#1-system-objectives--scope)
2. [Technology Stack & UI Architecture](#2-technology-stack--ui-architecture)
3. [User Roles, Security & RA 10173 Privacy](#3-user-roles-security--ra-10173-privacy)
4. [Core Functional Modules](#4-core-functional-modules)
5. [Leave Application Lifecycle & Business Rules](#5-leave-application-lifecycle--business-rules)
6. [Decision Support System (DSS) & Workforce Safeguards](#6-decision-support-system-dss--workforce-safeguards)
7. [Application Routes & Screen Map](#7-application-routes--screen-map)
8. [Database Schema & Migrations (`0001`–`0015`)](#8-database-schema--migrations-00010015)
9. [Project Structure](#9-project-structure)
10. [Local Setup, Testing & Verification](#10-local-setup-testing--verification)
11. [Deployment (Supabase + Vercel)](#11-deployment-supabase--vercel)
12. [Documentation Index](#12-documentation-index)

---

## 1. System Objectives & Scope

The MHO DSS Leave Portal replaces manual paper-based leave processing with an auditable, rule-enforced workflow tailored to local government health operations:

- **Standardized CSC Form No. 6 (Revised 2020)**: Captures Sections 1–5 (Office, Name, Date of Filing, Position, Optional Confidential Salary), Sections 6.A–6.D (16 Leave Categories with legal basis, conditional leave details, working days, commutation), and Sections 7.A–7.D (Leave Credit Certification, Direct Supervisor Recommendation, Approved/Disapproved Breakdown).
- **Automated Leave Credit Integrity**: Snapshots balances on filing (`credits_snapshot`), checks plantilla vs. non-plantilla leave credit eligibility (`Permanent` / `Co-Terminous` / `Casual` vs. `Job Order` / `Contractual`), deducts credits only upon final approval, and restores paid days if an approved leave is cancelled.
- **Clinical Coverage, Staff-Mix & Barangay Scaling**: Supports Main MHO + 22 Barangay Health Units (BHUs) with configurable `authorized_slots`, `min_duty_staff`, and `role_quotas` (`Physician`, `Nurse`, `Midwife`, `MedTech`, `Admin/Support`, `Other`), while tracking retired/terminated separation lifecycle and expired professional license restrictions.
- **Accountable Multi-Stage Governance**: Separates filing, Direct Supervisor recommendation (7.B), and MHO Head / Acting Head (OIC) / Higher Authority decision (7.C / 7.D), blocking self-approval and requiring written override justification during critical understaffing.
- **Offline Leave Filing Resilience**: Supports client-side offline queueing in `localStorage` (`src/utils/offlineQueue.ts`) for leave submissions when connectivity drops, syncing chronologically once back online.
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
- **Forced Row-Level Security (`FORCE ROW LEVEL SECURITY`)** on all domain tables (`profiles`, `employee_compensation`, `leave_applications`, `leave_balances`, `leave_types`, `barangays`, `approval_delegations`, `approval_logs`, `audit_logs`, `system_settings`).
- **Hardened RPCs**: State transitions (`submit_draft_leave`, `recommend_leave`, `approve_leave`, `reject_leave`, `cancel_leave`, `review_user`, `update_personnel_assignment`, `upsert_facility_bhu`, `create_approval_delegation`, `revoke_approval_delegation`) run inside `SECURITY DEFINER` PostgreSQL functions (`SET search_path = ''`) verifying identity, approval status, roles/delegations, and `actor ≠ applicant`.
- **RA No. 10173 Safeguards (`PrivacyNoticeLink.tsx`, `src/utils/privacy.ts`, Migration `0015`)**:
  - Compact modal trigger explaining Data Privacy Act (RA No. 10173) compliance and required signup consent (`privacy_accepted_at`).
  - Confidential salary isolation in `employee_compensation` (readable only by owner, `MHO_ADMIN`, or `MHO_HEAD`; `monthly_salary` redacted as `"[REDACTED]"` in `audit_logs`).
  - Masking helpers (`maskEmail`, `maskContactNumber`, `formatProtectedSalary`) with explicit Reveal/Mask toggles and `log_data_privacy_event` audit logging on sensitive CSV exports.

---

## 4. Core Functional Modules

- **Executive / Employee Dashboard (`src/pages/dashboard/ExecutiveDashboard.tsx`)**: Live Vacation/Sick/Emergency balances, summary counts, Duty Staff Coverage Monitor (`min_duty_staff`), Expected Peak-Period Leave Load panel (`analyzePeakLoad` in `src/utils/peakLoad.ts`, flagging year-end Nov–Dec demand and assumption adjustments when historical data < 3 months), category distribution, upcoming leaves, and CSV/PDF export.
- **CSC Form No. 6 Leave Filing (`src/pages/leaves/LeaveFilingPage.tsx`)**: Self-service and On-Behalf / Walk-in modes, dynamic loading of 16 `leave_types` (`VL`, `FL`, `SL`, `ML`, `PL`, `SPL`, `SOLO`, `STUDY`, `VAWC`, `REHAB`, `SLBW`, `CALAMITY`, `ADOPT`, `WL`, `CTO`, `OTHER`), conditional Section 6.B inputs, weekend & optional `holidays` working-day computation, Section 7.A credit calculation, separated employee blocking, non-plantilla LWOP advisories, Draft/Submit saving, and offline queue storage + sync.
- **Two-Stage Approval Queue & Delegation (`ApprovalQueueScreen.tsx`, `DecisionDialog.tsx`, `DelegationScreen.tsx`)**: Separates Stage 2 supervisor recommendations (7.B) from Stage 3 executive decisions (7.C/7.D), supports critical understaffing override confirmation + mandatory remarks, OIC delegation management, and editable CS Form 6 signatories/DSS thresholds (`system_settings`).
- **Personnel by Barangay, Directory & User Management (`PersonnelByBarangayScreen.tsx`, `PersonnelDirectoryScreen.tsx`, `UserManagementScreen.tsx`)**:
  - Seeded with the **Main MHO (Central Office)** and **22 barangays of Manolo Fortich** (*Agusan Canyon, Alae, Dahilayan, Dalirig, Damilag, Dicklum, Guilang-guilang, Kalugmanan, Lindaban, Lingion, Lunocan, Maluko, Mambatangan, Mampayag, Mantibugao, Minsuro, San Miguel, Sankanan, Santiago, Santo Niño, Tankulan (Poblacion), Ticala*), plus **Add / Configure BHU** scaling (`upsert_facility_bhu`).
  - Facility staffing dashboard tracking authorized plantilla slots, vacancies, staff-mix cadre imbalance alerts, separated personnel (`Active`, `Retired`, `Terminated`, `Resigned`), and expired PRC/CSC license deployment restrictions (`src/utils/workforce.ts`).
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
3. **Schedule Conflict, Staff-Mix & Coverage Guard (`evaluate_schedule_conflict`)**:
   - Detects overlapping `APPROVED` leave dates.
   - Evaluates facility `min_duty_staff` and `role_quotas` (`computeFacilityVacancies` / staff-mix alerts in `src/utils/workforce.ts`).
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
| `/dashboard` | `ExecutiveDashboard` | `STAFF`, `MHO_ADMIN`, `MHO_HEAD` | Credits, metrics, duty coverage, peak-load forecast, history, CSV/PDF |
| `/leaves/apply` | `LeaveFilingPage` | `STAFF`, `MHO_ADMIN`, `MHO_HEAD` | CSC Form No. 6 filing (Self / On-Behalf / Walk-in / Offline Queue / Blank PDF) |
| `/admin/leaves/file` | `LeaveFilingPage` | `MHO_ADMIN` | Admin on-behalf / walk-in filing route |
| `/approvals` | `ApprovalQueueScreen` | `MHO_HEAD`, Active OIC, Higher Auth, Supervisors | Stage 2 (7.B) & Stage 3 (7.C/7.D) decision queues |
| `/admin/leaves` | `LeaveMonitorHub` | `MHO_ADMIN`, `MHO_HEAD` | Application monitor table, calendar view, CSV & Form 6 PDF export |
| `/admin/personnel` | `PersonnelDirectoryScreen` | `MHO_ADMIN`, `MHO_HEAD` | Personnel directory, plantilla status, licenses, PII masking & credits |
| `/admin/personnel-by-barangay` | `PersonnelByBarangayScreen` | `MHO_ADMIN`, `MHO_HEAD` | BHU staffing dashboard, vacancies, staff-mix alerts & facility config |
| `/admin/delegation` | `DelegationScreen` | `MHO_ADMIN`, `MHO_HEAD` | Acting MHO Head (OIC) delegation, Higher Authority & signatory settings |
| `/admin/users` | `UserManagementScreen` | `MHO_ADMIN` | User review, roles, supervisors, credits, licenses, separation & salary |
| `/reports/audit-logs` | `AuditLogsScreen` | `MHO_HEAD` | Structured change-diff audit ledger with CSV/print export |

---

## 8. Database Schema & Migrations (`0001`–`0015`)

### Core Tables
- `public.profiles` — Linked `auth.users` profiles, role, approval `status`, `position`, `barangay_id`, `supervisor_id`, `employment_status`, `staff_cadre`, separation lifecycle fields, PRC/CSC license fields, `privacy_accepted_at`, synced credit mirrors, `is_active`.
- `public.employee_compensation` — Isolated confidential `monthly_salary` (strict owner/MHO RLS).
- `public.barangays` — Main MHO + 22 barangays of Manolo Fortich with `unit_type`, `facility_name`, `authorized_slots`, `min_duty_staff`, `role_quotas`, and `is_active`.
- `public.leave_types` — 16 CSC & special leave definitions (`code`, `name`, `legal_basis`, `charged_to`, `requires_advance_filing`, `min_advance_days`).
- `public.leave_balances` — Authoritative credit balances (`vacation_credits`, `sick_credits`, `emergency_credits`).
- `public.leave_applications` — Full CS Form No. 6 records (`control_number`, `date_of_filing`, `details`, `commutation`, `credits_snapshot`, `recommendation`, pay breakdown, `status`, `acting_as`, timestamps).
- `public.leave_control_sequences` — Sequential annual counter for `Leave-YYYY-NNNNNN`.
- `public.approval_delegations` & `public.approval_logs` — OIC delegations and step-by-step approval history.
- `public.audit_logs` — Structured diff trail (`actor_id`, `table_name`, `record_id`, `operation`, `old_values`, `new_values`, `changed_fields`, salary-redacted).
- `public.system_settings` — Runtime configuration (`min_duty_staff`, `office_name`, `hrmo_name`, `hrmo_title`, `mho_name`, `mho_title`, `higher_authority_user_id`).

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

*(Note: `001_profiles.sql` is an early standalone template; always apply the canonical `0001`–`0015` sequence.)*

---

## 9. Project Structure

```text
├── docs/
│   ├── leave-workflow.md             # As-built leave workflow specification & Mermaid state diagram
│   ├── manuscript-changes.md         # Manuscript alignment documentation
│   ├── auth-phase-todo.md            # Auth rollout checklist
│   └── migration/                    # Legacy PHP-to-Supabase audit docs
├── scripts/migrate/                  # Legacy MySQL-to-Postgres data transform & verification scripts
├── src/
│   ├── assets/                       # Active MHO/LGU logos and login artwork
│   ├── components/                   # Layout, Header, Sidebar, Modal, ConfirmDialog, FieldPopover,
│   │                                 # PrivacyNoticeLink, CSForm6DetailModal, DecisionDialog,
│   │                                 # LeaveStatusTimeline, LeaveCalendarView, DssAdvisoryCard, etc.
│   ├── context/                      # AuthContext.tsx, DevRoleContext.tsx, ToastContext.tsx
│   ├── hooks/                        # useSkeletonLoading.ts
│   ├── lib/                          # supabase.ts, permissions.ts, messages.ts, validation.ts,
│   │                                 # leaveTypes.ts, leaveStatus.ts, leavePdf.ts, barangays.ts,
│   │                                 # dssPresenter.ts, systemSettings.ts, utils.ts
│   ├── pages/
│   │   ├── admin/                    # LeaveMonitorHub, PersonnelDirectoryScreen,
│   │   │                             # PersonnelByBarangayScreen, DelegationScreen, UserManagementScreen
│   │   ├── auth/                     # LoginScreen, PendingApprovalScreen, AccessDeniedScreen, PlaceholderScreens
│   │   ├── dashboard/                # ExecutiveDashboard
│   │   ├── leaves/                   # LeaveFilingPage, ApprovalQueueScreen
│   │   └── reports/                  # AuditLogsScreen
│   ├── types/database.types.ts       # TypeScript definitions matching Supabase schema & RPCs
│   └── utils/                        # weekday.ts, calendarUtils.ts, csv.ts, offlineQueue.ts,
│                                     # peakLoad.ts, privacy.ts, workforce.ts (+ unit tests)
├── supabase/
│   ├── migrations/                   # Ordered PostgreSQL migrations (0001 through 0015)
│   ├── seed.sql                      # Sample personnel, balances, applications, and audit logs
│   └── tests/                        # SQL logic and RBAC test scripts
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
npm test         # Run Vitest unit & component test suite (17 test files, 73 tests)
```

---

## 11. Deployment (Supabase + Vercel)

1. **Database**: Link your Supabase project and push all migrations (`0001`–`0015`):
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
