# MHO DSS Leave Portal — Municipality of Manolo Fortich

A web-based **Leave Management and Decision Support System (DSS)** built for the **Office of the Municipal Health (MHO), Municipality of Manolo Fortich, Bukidnon**. The system digitizes **Civil Service Commission (CSC) Form No. 6 (Revised 2020)**, enforces a multi-stage approval chain (Applicant → Direct Supervisor → MHO Head / Acting Head OIC), monitors rural health personnel coverage across all **22 barangays of Manolo Fortich**, computes real-time DSS staffing and leave-credit advisories, and generates printable A4 CS Form No. 6 PDFs.

---

## Table of Contents

1. [System Objectives & Scope](#1-system-objectives--scope)
2. [Technology Stack](#2-technology-stack)
3. [User Roles, Security & Access Control](#3-user-roles-security--access-control)
4. [Core Functional Modules](#4-core-functional-modules)
5. [Leave Application Lifecycle & Business Rules](#5-leave-application-lifecycle--business-rules)
6. [Decision Support System (DSS) Engine](#6-decision-support-system-dss-engine)
7. [Application Routes & Screen Map](#7-application-routes--screen-map)
8. [Database Schema & Migrations](#8-database-schema--migrations)
9. [Project Structure](#9-project-structure)
10. [Local Setup, Testing & Verification](#10-local-setup-testing--verification)
11. [Deployment (Supabase + Vercel)](#11-deployment-supabase--vercel)
12. [Documentation Index](#12-documentation-index)

---

## 1. System Objectives & Scope

The MHO DSS Leave Portal replaces manual paper-based leave processing with an auditable, rule-enforced workflow tailored to local government health operations:

- **Standardized CSC Form No. 6 (Revised 2020)**: Captures Sections 1–5 (Office, Name, Date of Filing, Position, Optional Salary), Sections 6.A–6.D (Leave Type with legal basis, conditional leave details, working days, commutation), and Sections 7.A–7.D (Leave Credit Certification, Supervisor Recommendation, Approved/Disapproved Breakdown).
- **Automated Leave Credit Integrity**: Snapshots balances on filing (`credits_snapshot`), deducts credits only upon final approval, and restores paid days if an approved leave is cancelled.
- **Clinical Coverage & Barangay Visibility**: Evaluates minimum duty staff thresholds (`min_duty_staff`) prior to approval and tracks personnel deployments and live *"On Leave"* vs *"Active"* availability across the 22 barangays of Manolo Fortich.
- **Accountable Multi-Stage Governance**: Separates filing, Direct Supervisor recommendation (7.B), and MHO Head / Acting Head (OIC) final decision (7.C / 7.D), while blocking self-approval at both the database and UI levels.
- **Print-Ready Compliance**: Generates A4 PDF copies of CS Form No. 6 client-side in both blank and pre-filled modes.

---

## 2. Technology Stack

| Layer | Technology / Library | Version / Notes |
| :--- | :--- | :--- |
| **Frontend Framework** | React + TypeScript | `react@^19.3.1`, `typescript@~7.0.2` |
| **Build Tooling** | Vite | `vite@^8.3.6` |
| **Styling** | Tailwind CSS v4 + Utility Helpers | `@tailwindcss/vite@^4.3.5`, `clsx`, `tailwind-merge`, `class-variance-authority` |
| **Routing** | React Router DOM | `react-router-dom@^7.18.5` |
| **Server State & Queries** | TanStack React Query | `@tanstack/react-query@^5.107.1` |
| **Forms & Validation** | React Hook Form + Zod | `react-hook-form@^7.92.0`, `zod@^4.6.7`, `@hookform/resolvers@^7.0.6` |
| **PDF Generation** | pdf-lib | `pdf-lib` (client-side A4 CSC Form No. 6 generation) |
| **UI & Motion** | Lucide React + Framer Motion + Inter | `lucide-react@^1.73.0`, `framer-motion@^14.14.0`, `@fontsource/inter@^5.3.0` |
| **Backend & Database** | Supabase (PostgreSQL + Auth + RLS) | `@supabase/supabase-js@^2.119.0` |
| **Testing & Linting** | Vitest + Testing Library + Oxlint | `vitest@^5.1.0`, `@testing-library/react@^16.3.3`, `jsdom`, `oxlint@^1.90.0` |
| **Hosting** | Vercel | SPA routing configured via `vercel.json` |

---

## 3. User Roles, Security & Access Control

### Authentication & Registration Gate
- Supports **Email & Password** sign-in/sign-up and **Google OAuth** via Supabase Auth (`src/context/AuthContext.tsx`).
- Database trigger `handle_new_user()` on `auth.users` automatically creates a `public.profiles` row with default role `'STAFF'` and status `'pending'`, plus an initial `public.leave_balances` row (`15.00` VL, `15.00` SL, `5.00` EL).
- **Approval Gate (`ApprovalGateRoute.tsx`)**: Newly registered accounts remain on `/pending` (or `/denied` if rejected) until an `MHO_ADMIN` reviews and approves them via `review_user()`.

### Role-Based Access Control (RBAC)

#### Primary Database Roles (`public.user_role`)
| Role | Description & Permissions |
| :--- | :--- |
| **`STAFF`** | Regular health personnel. Views own profile, barangay assignment, leave credits, and leave history; files self-service leaves (Draft or Submitted); submits own drafts; cancels own pre-approval requests; downloads CS Form No. 6 PDFs. If assigned as another employee's `supervisor_id`, can also access `/approvals` to record Section 7.B recommendations. |
| **`MHO_ADMIN`** | Administrative Officer / System Admin. Manages user approvals, roles, direct supervisors, leave credit allocations, confidential compensation (`employee_compensation`), barangay assignments, walk-in/on-behalf leave filings, and Acting Head delegations. Cannot perform final Section 7.C/7.D approvals unless holding an active OIC delegation or Next Higher Authority designation. |
| **`MHO_HEAD`** | Municipal Health Officer (Executive Head). Reviews final leave requests, approves (7.C) or disapproves (7.D) applications, manages barangay deployments and Acting Head delegations, monitors coverage across all barangays, and inspects system Audit Logs (`/reports/audit-logs`). Cannot approve or recommend their own leave. |

#### Contextual & Delegated Approval Authorities (`acting_as`)
| Authority | Configuration | Capabilities |
| :--- | :--- | :--- |
| **Direct Supervisor** (`supervisor`) | `profiles.supervisor_id` | Reviews `SUBMITTED` applications of direct reports and records mandatory Section 7.B Recommendation (`RECOMMENDED` or `NOT_RECOMMENDED` + reason). |
| **Acting MHO Head / OIC** (`acting_head`) | `approval_delegations` table (`start_date`–`end_date`, `revoked_at IS NULL`) | While active in `Asia/Manila` date, exercises full Section 7.C / 7.D approval/disapproval rights and is badged **Acting MHO Head / OIC** in the UI. |
| **Next Higher Authority** (`higher_authority`) | `system_settings.key = 'higher_authority_user_id'` | Authorized to decide on leave applications filed by the `MHO_HEAD`, preventing self-approval. |

### Database Enforcement
- **Forced Row-Level Security (`FORCE ROW LEVEL SECURITY`)** is enabled on all domain tables (`profiles`, `employee_compensation`, `leave_applications`, `leave_balances`, `leave_types`, `barangays`, `approval_delegations`, `approval_logs`, `audit_logs`, `system_settings`).
- All workflow state transitions (`submit_draft_leave`, `recommend_leave`, `approve_leave`, `reject_leave`, `cancel_leave`, `review_user`, `update_personnel_assignment`, `create_approval_delegation`, `revoke_approval_delegation`) run inside hardened **`SECURITY DEFINER`** PostgreSQL functions (`SET search_path = ''`) that verify `auth.uid()`, `is_approved()`, role/delegation rights, and conflict-of-interest guards (`actor ≠ applicant`).
- Trigger `trg_protect_profiles` prevents users from modifying their own `role` or `status` and prevents demoting/deactivating the last active `MHO_ADMIN`.

---

## 4. Core Functional Modules

### 4.1 Executive / Employee Dashboard (`src/pages/dashboard/ExecutiveDashboard.tsx`)
- Displays live **Vacation**, **Sick**, and **Emergency** leave credit balances.
- Shows summary metrics (**Pending Review**, **Approved**, **Rejected/Disapproved**, **Total Submissions**).
- For `MHO_ADMIN` and `MHO_HEAD`, displays the **Duty Staff Coverage Monitor** comparing active staff pool, staff on leave today, currently on-duty count, and `min_duty_staff` threshold.
- Visualizes leave category distribution, upcoming approved leaves, recent submissions with **Details** (status timeline modal) and **Download Form** (PDF) actions, and CSV export.

### 4.2 CSC Form No. 6 Leave Filing (`src/pages/leaves/LeaveFilingPage.tsx`)
- **Filing Modes**: *File for Myself* (all approved roles) and *File On Behalf / Walk-in* (`MHO_ADMIN`, `MHO_HEAD` for registered or non-portal walk-in personnel).
- **Structured Official Layout**:
  - **Sections 1–5 (Header)**: `1. Office / Department`, `2. Name (Last, First, Middle)`, `3. Date of Filing`, `4. Position *`, `5. Salary (Optional)` (sourced from confidential `employee_compensation`, toggleable), plus read-only **Assigned Barangay** and **Direct Supervisor (7.B)**.
  - **Section 6.A (Type of Leave)**: Dynamically loaded from `public.leave_types` (16 CSC & special categories) with legal basis shown underneath:
    - `VL` (Vacation), `FL` (Mandatory/Forced), `SL` (Sick), `ML` (Maternity), `PL` (Paternity), `SPL` (Special Privilege), `SOLO` (Solo Parent), `STUDY` (Study), `VAWC` (10-Day VAWC), `REHAB` (Rehabilitation), `SLBW` (Special Leave Benefits for Women), `CALAMITY` (Special Emergency / Calamity), `ADOPT` (Adoption), `WL` (Wellness), `CTO` (Compensatory Time-Off), `OTHER` (Others).
  - **Section 6.B (Details of Leave)**: Conditional required fields per type (PH/Abroad + destination for `VL`/`FL`/`SPL`; In Hospital/Out Patient + illness for `SL`; gynecological illness for `SLBW`; Master's/BAR review for `STUDY`; Monetization/Terminal Leave optional selector; custom specification for `OTHER`), validated both client-side and by Postgres `validate_leave_details()`.
  - **Section 6.C (Inclusive Dates & Working Days)**: Auto-computes working days excluding weekends (`countWorkingDays` in `src/utils/weekday.ts`, with optional exclusion from a `holidays` table if present; `count_weekdays` server-side).
  - **Section 6.D (Commutation)**: *Not Requested* / *Requested*.
  - **Sections 7.A–7.D (Read-Only Preview)**: Live Section 7.A credit calculation table (`Total Earned`, `Less this application`, `Balance`, `As of` date) and read-only previews of 7.B, 7.C, and 7.D.
- **Sticky Action Bar**: Allows **Save as Draft** (`DRAFT`) or **Submit Leave Application** (`SUBMITTED`), with inline field validation and live **5-day advance filing notice** checks (`VL`, `FL`, `SPL`, `WL`, `CTO`).

### 4.3 Two-Stage Approval Queue & Delegation (`ApprovalQueueScreen.tsx`, `DecisionDialog.tsx`, `DelegationScreen.tsx`)
- **Stage 2 — Direct Supervisor Recommendation (7.B)**: Pending `SUBMITTED` requests appear in the assigned `supervisor_id`'s queue (with a live badge count in `Sidebar.tsx`). Supervisor records *For Approval* (`RECOMMENDED`) or *For Disapproval* (`NOT_RECOMMENDED`) with a required reason.
- **Stage 3 — Executive Decision (7.C / 7.D)**: Recommended requests move to the `MHO_HEAD` (or active `Acting MHO Head / OIC`, or `Higher Authority` when `MHO_HEAD` is the applicant). Decision modal records `approved_days_with_pay`, `approved_days_without_pay`, `approved_others`, and `admin_remarks` (7.C) or a mandatory `disapproval_reason` (7.D).
- **Acting Head Delegation (`/admin/delegation`)**: Allows `MHO_HEAD` or `MHO_ADMIN` to assign and revoke date-ranged Acting MHO Head / OIC delegations and configure the `higher_authority_user_id` fallback.
- **Application Detail & Timeline (`CSForm6DetailModal.tsx`, `LeaveStatusTimeline.tsx`)**: Displays full CS Form No. 6 data, visual 4-step workflow progress, chronological `approval_logs`, **Submit Draft**, **Cancel Application** (before approval by applicant, or after approval by MHO/Admin with automatic credit restoration), and **Download Form (PDF)**.

### 4.4 Personnel by Barangay & Directory (`PersonnelByBarangayScreen.tsx`, `PersonnelDirectoryScreen.tsx`, `UserManagementScreen.tsx`)
- **`public.barangays`** is seeded with the **22 official barangays of Manolo Fortich, Bukidnon**:
  *Agusan Canyon, Alae, Dahilayan, Dalirig, Damilag, Dicklum, Guilang-guilang, Kalugmanan, Lindaban, Lingion, Lunocan, Maluko, Mambatangan, Mampayag, Mantibugao, Minsuro, San Miguel, Sankanan, Santiago, Santo Niño, Tankulan (Poblacion), Ticala*.
- **Personnel by Barangay (`/admin/personnel-by-barangay`)**: MHO-only view grouping personnel under each barangay (plus Unassigned/Central Office), showing per-barangay totals, live **On Leave** (approved leave covering today) vs **Active** badges, **Upcoming Leaves (Next 30 Days)**, **Coverage Gap** alerts, position/designation, employment status (`Permanent`, `Casual`, `Job Order`, `Contractual`, `Co-Terminous`), contact number, and an **Assign / Reassign** modal (`update_personnel_assignment`).
- Employees' assigned barangays are displayed read-only on the Leave Filing form and on the Approver's Review Queue & Form 6 modal.

### 4.5 Printable CS Form No. 6 PDF Export (`src/lib/leavePdf.ts`)
- Client-side A4 PDF generator built with `pdf-lib`.
- **Two Modes**:
  - **Blank Form**: Clean printable CSC Form No. 6 (Revised 2020) template (`CS-Form-6_Blank_<YYYY-MM-DD>.pdf`).
  - **Pre-filled Form**: Populated from a saved application (`CS-Form-6_<LastName>_<YYYY-MM-DD>.pdf`), including checkboxes, Section 6.B details, Section 7.A credit table, Section 7.B recommendation, and Section 7.C/7.D approval values, approver name, and decision date once approved.
- **Watermarking**: Unapproved applications automatically display a diagonal `DRAFT / PENDING` watermark (`DISAPPROVED` or `CANCELLED` if finalized as such).
- Accessible from `LeaveFilingPage.tsx`, `CSForm6DetailModal.tsx`, `LeaveMonitorHub.tsx`, and `ExecutiveDashboard.tsx`.

### 4.6 Leave Monitor, Calendar & Audit Logs (`LeaveMonitorHub.tsx`, `LeaveCalendarView.tsx`, `AuditLogsScreen.tsx`)
- **Leave Monitor (`/admin/leaves`)**: Multi-criteria filtering (search, 7 workflow statuses, leave category, employee, date range), CSV export, and Form 6 view/PDF download.
- **Calendar View**: Monthly grid and mobile agenda showing overlapping approved and pending leaves, daily duty staffing indicators, and day-level drill-down modals.
- **Audit Logs (`/reports/audit-logs`)**: Restricted to `MHO_HEAD`; tracks status transitions, user reviews, barangay assignment updates, and delegation changes with printable and CSV export views.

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

### Key Business Rules
1. **Working Day Calculation**: Excludes Saturdays and Sundays (`count_weekdays` in SQL; `countWorkingDays` in TypeScript with optional `holidays` table exclusion). Applications with 0 working days are rejected.
2. **5-Day Advance Filing Notice**: Enforced both in UI and by database trigger `trg_enforce_advance_filing_rule` (`Asia/Manila` server date) for `VL`, `FL`, `SPL`, `WL`, and `CTO`.
3. **Credit Deduction & Restoration**:
   - Credits are **not** deducted when saving a draft or submitting.
   - Credits are deducted from `leave_balances` **only on final `APPROVED` decision** (`VL`/`FL` → `vacation_credits`, `SL` → `sick_credits`, `CALAMITY`/`EL` → `emergency_credits`), synced automatically to `profiles` via `trg_sync_leave_balances_to_profiles`.
   - Cancelling an `APPROVED` leave via `cancel_leave` restores `approved_days_with_pay` back to `leave_balances`.
4. **Sequential Control Numbers**: Generated server-side in `Leave-YYYY-NNNNNN` format via `generate_leave_control_number()` using `leave_control_sequences`.

---

## 6. Decision Support System (DSS) Engine

Evaluated both live during filing (`LeaveFilingPage.tsx`) and persisted at insert time (`dss_recommendation`):

1. **Advance Notice Check**: Verifies `start_date - CURRENT_DATE >= min_advance_days` for types with `requires_advance_filing = true`.
2. **Leave Credit Adequacy (`evaluate_leave_credits`)**: Verifies available balance in `leave_balances` matches or exceeds requested working days (walk-in filings and statutory/non-credit leaves pass automatically).
3. **Schedule Conflict & Coverage (`evaluate_schedule_conflict`)**:
   - Checks whether the applicant already has an overlapping `APPROVED` leave (returns `NEEDS_REVIEW` if found).
   - Counts distinct staff on concurrent `APPROVED` leave and computes `projected_available = total_active_staff - overlapping_leaves - 1`.
   - Compares `projected_available` against `system_settings.min_duty_staff` (default `2`) and emits a **Coverage Warning** if below threshold.
4. **Presentation Layer (`src/lib/dssPresenter.ts`)**: Translates raw RPC outputs into structured `DssAdvisoryCard` view models (`Recommended` vs `Needs Review`) without altering SQL rules.

---

## 7. Application Routes & Screen Map

| Route | Component | Authorized Roles | Purpose |
| :--- | :--- | :--- | :--- |
| `/login` | `LoginScreen` | Public | Email/password & Google OAuth sign-in / sign-up |
| `/register`, `/forgot-password` | `PlaceholderScreens` | Public | Account registration & password recovery info |
| `/pending`, `/denied` | `ApprovalGateRoute` | Authenticated (Pending/Rejected) | Admin-approval gate screens |
| `/dashboard` | `ExecutiveDashboard` | `STAFF`, `MHO_ADMIN`, `MHO_HEAD` | Credits, stats, coverage monitor, leave history & PDF download |
| `/leaves/apply` | `LeaveFilingPage` | `STAFF`, `MHO_ADMIN`, `MHO_HEAD` | CSC Form No. 6 filing (Self / On-Behalf / Walk-in / Blank PDF) |
| `/admin/leaves/file` | `LeaveFilingPage` | `MHO_ADMIN` | Admin on-behalf / walk-in filing route |
| `/approvals` | `ApprovalQueueScreen` | `MHO_HEAD`, Active OIC, Higher Authority, Direct Supervisors | Two-stage review queue (7.B Recommendation & 7.C/7.D Decision) |
| `/admin/leaves` | `LeaveMonitorHub` | `MHO_ADMIN`, `MHO_HEAD` | Leave monitor table, calendar view, CSV & Form 6 PDF export |
| `/admin/personnel` | `PersonnelDirectoryScreen` | `MHO_ADMIN`, `MHO_HEAD` | Personnel list with VL/SL/EL credits used & remaining |
| `/admin/personnel-by-barangay` | `PersonnelByBarangayScreen` | `MHO_ADMIN`, `MHO_HEAD` | Barangay deployment grouping, live On Leave status, coverage gaps |
| `/admin/delegation` | `DelegationScreen` | `MHO_ADMIN`, `MHO_HEAD` | Assign/revoke Acting MHO Head (OIC) & Higher Authority config |
| `/admin/users` | `UserManagementScreen` | `MHO_ADMIN` | User approval, role, supervisor, barangay, credits & salary management |
| `/reports/audit-logs` | `AuditLogsScreen` | `MHO_HEAD` | Printable & exportable system audit log viewer |

---

## 8. Database Schema & Migrations

### Core Tables
- `public.profiles` — User accounts linked to `auth.users`, role, approval `status`, `position`, `barangay_id`, `supervisor_id`, `employment_status`, `contact_number`, synced credit mirrors, `is_active`.
- `public.employee_compensation` — Confidential `monthly_salary` (RLS restricted to owner and `MHO_ADMIN` / `MHO_HEAD` select; `MHO_ADMIN` write).
- `public.barangays` — 22 barangays of Manolo Fortich, Bukidnon.
- `public.leave_types` — Configurable CSC & special leave categories (`code`, `name`, `legal_basis`, `charged_to`, `requires_advance_filing`, `min_advance_days`).
- `public.leave_balances` — Authoritative credit balances (`vacation_credits`, `sick_credits`, `emergency_credits`).
- `public.leave_applications` — Full CS Form No. 6 application records (`control_number`, `date_of_filing`, `details` JSONB, `commutation`, `credits_snapshot` JSONB, `recommendation`, `approved_days_with_pay`, `approved_days_without_pay`, `disapproval_reason`, `status`, `acting_as`, timestamps).
- `public.leave_control_sequences` — Annual sequential counter for `Leave-YYYY-NNNNNN`.
- `public.approval_delegations` — Date-ranged Acting MHO Head / OIC delegations with revocation support.
- `public.approval_logs` — Step-by-step workflow action log (`application_id`, `actor_id`, `acting_as`, `action`, `remarks`, `timestamp`).
- `public.audit_logs` — System-wide audit trail.
- `public.system_settings` — Configurable settings (`min_duty_staff`, `office_name`, `hrmo_name`, `hrmo_title`, `mho_name`, `mho_title`, `higher_authority_user_id`).

### Ordered Supabase Migrations (`supabase/migrations/`)
Apply in order (`001_profiles.sql` is an early standalone profile template; the numbered `0001`–`0013` chain is the canonical schema sequence):

1. `0001_init_schema.sql` — Core tables, initial enums, indexes, and audit trigger.
2. `0002_logic.sql` — `system_settings`, `count_weekdays`, DSS evaluation functions, initial approval RPCs.
3. `0003_dev_access.sql` — Initial development RLS policies (superseded by `0004`).
4. `0004_approval_rbac.sql` — `user_status` approval gate, `handle_new_user()`, `current_role()`, `is_approved()`, `trg_protect_profiles`, forced RLS, hardened RPCs.
5. `0005_remove_lgu_hr.sql` — Removes `LGU_HR` role; standardizes roles to `STAFF`, `MHO_ADMIN`, `MHO_HEAD`.
6. `0006_leave_types.sql` — `leave_types` table and foreign key migration.
7. `0007_leave_form_fields.sql` — CS Form No. 6 columns, `employee_compensation`, `leave_control_sequences`, `validate_leave_details`, `credits_snapshot`.
8. `0008_advance_filing_rule.sql` — `earliest_start_date()` and `trg_enforce_advance_filing_rule`.
9. `0009_fix_signup_and_leave_rls.sql` — Hardened `handle_new_user()` and leave insert RLS policies.
10. `0010_restore_pending_approval.sql` — Restores `'pending'` default status on signup for admin gate.
11. `0011_sync_leave_balances_and_support_emergency.sql` — Syncs `leave_balances` → `profiles` and adds Emergency Leave credit deduction.
12. `0012_barangays_and_assignments.sql` — Seeds 22 Manolo Fortich barangays, extends `profiles` (`barangay_id`, `employment_status`, `contact_number`), adds `update_personnel_assignment()`.
13. `0013_supervisor_and_delegation_workflow.sql` — Adds `supervisor_id`, `approval_delegations`, `approval_logs`, 7-state leave status lifecycle, `submit_draft_leave`, `recommend_leave`, updated `approve_leave` / `reject_leave`, `cancel_leave` with credit restoration, delegation RPCs, and supervisor/delegate RLS policies.

---

## 9. Project Structure

```text
├── docs/
│   ├── leave-workflow.md             # As-built leave workflow specification & Mermaid state diagram
│   ├── manuscript-changes.md         # Manuscript alignment & ready-to-paste replacement sections
│   ├── auth-phase-todo.md            # Auth rollout checklist
│   └── migration/                    # Legacy PHP-to-Supabase audit docs (business-rules, page-map, schema)
├── scripts/migrate/                  # Legacy MySQL-to-Postgres data transform & verification scripts
├── src/
│   ├── assets/                       # Logos and login visual assets
│   ├── components/                   # Layout, Header, Sidebar, ProtectedRoute, ApprovalGateRoute,
│   │                                 # CSForm6DetailModal, DecisionDialog, LeaveStatusTimeline,
│   │                                 # LeaveCalendarView, DssAdvisoryCard, DssBadge, etc.
│   ├── context/                      # AuthContext.tsx, DevRoleContext.tsx
│   ├── hooks/                        # useSkeletonLoading.ts
│   ├── lib/                          # supabase.ts, auth.ts, permissions.ts, leaveTypes.ts,
│   │                                 # leaveStatus.ts, leavePdf.ts, barangays.ts, dssPresenter.ts,
│   │                                 # systemSettings.ts, utils.ts
│   ├── pages/
│   │   ├── admin/                    # LeaveMonitorHub, PersonnelDirectoryScreen,
│   │   │                             # PersonnelByBarangayScreen, DelegationScreen, UserManagementScreen
│   │   ├── auth/                     # LoginScreen, PendingApprovalScreen, AccessDeniedScreen, PlaceholderScreens
│   │   ├── dashboard/                # ExecutiveDashboard
│   │   ├── leaves/                   # LeaveFilingPage, ApprovalQueueScreen
│   │   └── reports/                  # AuditLogsScreen
│   ├── types/database.types.ts       # TypeScript definitions matching Supabase schema & RPCs
│   └── utils/                        # weekday.ts, calendarUtils.ts, csv.ts (+ unit tests)
├── supabase/
│   ├── migrations/                   # Ordered PostgreSQL migrations (0001 through 0013)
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
> Never expose `service_role` keys in the client bundle. In local development (`import.meta.env.DEV`), `DevRoleContext` provides fallback profiles when offline.

### Scripts
```bash
npm run dev      # Start Vite development server (http://localhost:5173)
npm run build    # Typecheck (tsc -b) + production Vite build to dist/
npm run lint     # Run oxlint across the codebase
npm test         # Run Vitest unit & component test suite
```

---

## 11. Deployment (Supabase + Vercel)

1. **Database**: Link your Supabase project and push all migrations (`0001`–`0013`):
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
- **[Manuscript Alignment & Ready-to-Paste Sections](docs/manuscript-changes.md)** — Mismatch comparison against legacy docs plus ready-to-paste manuscript text (process description, approval flow, role definitions, use-case & flowchart).
- **[Legacy Migration Audit](docs/migration/business-rules.md)** — Original PHP-to-Supabase business rules, page map, and schema blueprint.
