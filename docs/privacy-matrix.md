# NDA & Role-Based Field Visibility Matrix (RA No. 10173)

This matrix documents the database-enforced field access controls implemented in [`0020_privacy_foundation_and_migration_order_fix.sql`](../supabase/migrations/0020_privacy_foundation_and_migration_order_fix.sql) and subsequent slices. Access is enforced inside PostgreSQL RLS policies, isolated tables (`employee_private_details`, `employee_compensation`), and `SECURITY DEFINER` RPCs—not solely in frontend React components.

| Field / Resource | Self (`STAFF` own record) | Direct Supervisor / Acting Head (OIC) | `MHO_ADMIN` | `MHO_HEAD` | Enforcement Mechanism |
|---|---|---|---|---|---|
| **Full Name, Employee ID (`MHO-001`), Role, Position, Cadre, Employment Status, Facility, Barangay, Separation Status** | View (Admin edits employment fields) | View operational fields via `get_safe_personnel_directory()` | View & Edit | View & Edit | `profiles` RLS + `get_safe_personnel_directory()` |
| **Email Address** | View own | Masked (`ju****@domain`) | View & Edit | View & Edit | `profiles` RLS (`profiles_select_own`, `profiles_select_management`) + SQL masking in RPC |
| **Contact Number** | View & Edit own | Masked (`*******4567`) | View & Edit | View & Edit | `profiles` RLS + `update_my_profile()` RPC |
| **Home Address** | View & Edit own | **Hidden (Not readable)** | View & Edit | View & Edit | `employee_private_details` (`FORCE RLS`: owner / `MHO_ADMIN` / `MHO_HEAD` only) |
| **Date of Birth** | View own | **Hidden (Not readable)** | View & Edit | View & Edit | `employee_private_details` (`FORCE RLS`: owner / `MHO_ADMIN` / `MHO_HEAD` only) |
| **PRC License Number & Type** | View own | **Hidden (Not readable)** | View & Edit | View & Edit | `profiles` RLS (`profiles_select_supervisor_or_delegate` removed) |
| **PRC License Expiry Date** | View own | **Hidden** (workflow alerts sent to owner, Admin, Head only) | View & Edit | View & Edit | `profiles` RLS + `get_safe_personnel_directory()` returns `NULL` to coworkers |
| **Monthly Salary** | View own | **Hidden (Not readable)** | View & Edit | View | `employee_compensation` (`FORCE RLS`) |
| **Audit Logs (`old_values` / `new_values`)** | **Hidden** | **Hidden** | **Hidden** | View (PII `[REDACTED]`) | `audit_logs_select_mho_head` + `trg_func_record_audit()` redacting `monthly_salary`, `contact_number`, `email`, `license_number`, `home_address`, `date_of_birth` |
| **Browser Offline Queue (`localStorage`)** | Minimal leave payload only | — | Minimal leave payload only | Minimal leave payload only | `sanitizeOfflineLeavePayload()` strips PII keys (`contact_number`, `home_address`, `date_of_birth`, `license_number`, `email`, `monthly_salary`, `illness` omitted from queue summary) |
