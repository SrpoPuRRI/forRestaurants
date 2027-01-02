# Deploy and configure the shared Supabase backend

The static POS and Setter use the same Supabase project. Cloudflare Pages continues to deploy each frontend from its GitHub repository. The workflow in this repository separately applies Supabase migrations and Edge Functions when files under `supabase/` reach `main`. The separate `.github/workflows/attendance-reminders.yml` workflow invokes the upcoming-shift reminder worker every five minutes using a service-role key retrieved at runtime from the Supabase Management API; the key is masked and never committed.

## One-time dashboard setup

1. In Supabase Authentication > Users, create/confirm `srpopurr0000@gmail.com`. Do not enable public sign-ups. Setter uses an email link with `shouldCreateUser: false`, so only this existing user can get a Setter session.
2. Copy that user's Auth UUID and run this once in the Supabase SQL Editor:

   ```sql
   insert into public.platform_operators (auth_user_id)
   values ('PASTE-THE-AUTH-USER-UUID-HERE')
   on conflict (auth_user_id) do nothing;
   ```

3. In Authentication URL Configuration, set the Site URL to the production Setter origin and add the exact Setter production URL (including its path if applicable) to Redirect URLs. Add the POS production URL too for Auth redirects.
4. Configure an SMTP provider under Authentication > SMTP Settings for reliable production delivery. Keep the operator email the only approved Setter identity.
5. Set the `AUTH_EMAIL_BASE` Edge Function secret to `srpopurr0000@gmail.com` (run from the repository root):

   ```powershell
   npx supabase secrets set AUTH_EMAIL_BASE=srpopurr0000@gmail.com --project-ref yqrilxnldkzmbhxzagaz
   ```

   The Supabase URL, public key, and this Gmail address in frontend configuration are public values; never put `SUPABASE_SERVICE_ROLE_KEY` in either frontend or GitHub source.

## GitHub Actions secrets

In the `forRestaurants` GitHub repository, add these repository Actions secrets:

- `SUPABASE_ACCESS_TOKEN`: a Supabase personal access token used by the CLI.
- `SUPABASE_DB_PASSWORD`: the database password for project `yqrilxnldkzmbhxzagaz`.

After saving them, merge/push this backend to `main`. The workflow applies the migration and deploys the four functions. Pages deployment from each frontend repository remains its existing workflow.

## Auth design

- Setter operator: direct Gmail identity, email link, explicit `platform_operators` allowlist, and no operator name/profile in the UI.
- Restaurant users: username/password in Supabase Auth. The server derives an internal Gmail plus-address from the globally unique username. Passwords are never written to `accounts`.
- `setter-create-restaurant` creates the restaurant, role snapshot, and initial admin account as one flow, cleaning up the Auth user if the database write fails.
- `setter-admin` creates/deactivates restaurant accounts and changes platform-managed restaurant status/configuration after checking the operator allowlist.
- Restaurant logos use the private `restaurant-assets` bucket. Setter uploads through its authenticated Edge Functions; the restaurant admin can replace/remove the logo from Configuración. The database stores only the tenant-scoped object path, and the UI displays short-lived signed URLs.
- `staff-admin` creates/updates/deactivates accounts only for the authenticated admin's active restaurant.
- `restaurant-access` checks account and restaurant status before POS loads the workspace; a deactivated restaurant gets the blocking notice.

## Current migration boundary

The initial migration establishes shared identities, restaurants, schedules, locations, RLS and the private logo bucket. Migration `202611070001_setter_architecture_catalog.sql` temporarily added the architecture/configuration catalog. Migration `202611080001_fixed_optional_needs.sql` removes that transitional model, preserves attendance switches in typed columns, and maps `dining` to `salon`. Migrations `202611130007`–`011` establish printing configuration, queue, output modes, flexible need policies, and the atomic flow-save RPC. New restaurants use `printing_systems` as the optional-need key. Since `202611120001`, new restaurants get global Administrator and Employee roles; optional roles are derived from their selected needs and settings.

The current order model is tenant-scoped: migrations `202611120003_paid_orders_and_statistics.sql` and `202611130001_required_special_products_and_payment_rules.sql` add restaurant-scoped open/paid orders, item/payment snapshots, correction events, required Ingreso/Egreso products, mandatory cash and the corresponding RPC protections. The owner reported on 2026-11-13 that the latest frontend/backend changes are in production and working. Verify `supabase_migrations.schema_migrations` before later schema work; this README is not a substitute for a live migration-history check. Automatic payment integrations are unavailable; employee-note auto-reset is not performed until its retention policy is decided.

The bank account configuration has up to three slots (`bank_account_1`–`bank_account_3`), with bank name and optional color in `restaurants.payment_configuration`, and location availability in `restaurant_payment_method_locations`. Cash, Yape, and Plin are manual in this release; Yape automatic remains unavailable until a provider event can identify and verify that channel. A configured bank account uses one approved automatic ecosystem across its selected locations. Culqi is the first active connector; Izipay and Niubiz remain pending.

Migration `202611290001_cash_transactions.sql` creates the independent Caja ledger. `202612030001_manual_cash_payment_flow.sql` adds manual transactions and atomic linking of up to ten Caja incomes to paid orders. `202612050003_culqi_shared_pending_transactions.sql` permits a verified Culqi income to remain unassigned and visible in each configured location until one paid order links it; the link atomically assigns the order's location and cash session. The external Culqi transaction ID is available in Caja and in the payment selector. The ledger is exposed by tenant- and location-scoped RPCs.

Migration `202612010001_restaurant_logo_visibility.sql` adds `restaurants.logo_enabled`. It defaults to `true`; setting it to `false` hides the logo in the POS but preserves `logo_path` and the Storage object. The General settings drag-and-drop control is disabled while hidden. Deploy the migration before the matching web bundle.

Migration `202611100001_restaurant_catalog.sql` adds a tenant-scoped catalog and legacy receipt-format storage with RLS. The POS interface treats `is_active` on products, variants, and addons as sellable availability: out-of-stock entries remain visible and cannot be added. `set_catalog_stock_availability` lets accounts with the catalog-stock permission update only availability through a server-side function. Migration `202611130007_printing_systems.sql` adds the new printing configuration and event queue; each prior single-template record is copied to `printing_ticket_templates`.

Migration `202611130008_repair_printing_needs.sql` can safely be run after 007 to migrate legacy need values, synchronize roles and correct tenant-scoped printing RLS policies. Deactivating a need hides its UI and stops event enqueuing, but does not revoke tenant access to the stored configuration.

Migration `202611130009_remove_needs_check_constraints.sql` supersedes that check-constraint behavior: it removes all CHECK constraints whose definition mentions `restaurants.needs`, so need changes from POS are not blocked at the database layer. Setter still validates the fixed need list when creating a restaurant.

Migration `202611130010_printing_output_modes.sql` adds each point's supported manual/automatic output modes. Migration `202611130011_save_printing_flow_rpc.sql` provides an admin-only atomic save for a flow and its routes, validating event keys, active points, supported modes and active ticket formats while retaining retired routes for historical jobs.

Migration `202611110002_restaurant_logo_storage.sql` makes the private logo bucket configuration repeatable and adds tenant/admin-scoped delete access so restaurant admins can replace or remove their own logo. It is applied to the linked Supabase project.

Migration `202611110003_setter_restaurant_service_access.sql` grants the Setter Edge Function's service role the specific `SELECT` and `UPDATE` table privileges it needs to read and change restaurant metadata. RLS bypass does not itself grant PostgreSQL table privileges.

Migration `202611120001_accounts_roles_attendance.sql` implements the global role catalog, `restaurants.available_role_ids`, multi-role `accounts.role_ids`, reusable schedule blocks with account `schedule_ids`, required `assistance_id`, attendance objects/records, and permission checks used by workspaces and catalog stock. Roles are derived when needs or the separate-bar setting changes: Cocina → Cocinero; separate bar → Barista/Bartender and Barra; Salón → Mesero/Portero; CRM → Social Manager; Delivery → Repartidor; Cajero is included when any need other than Sistemas de Impresión is active. Administrador and Empleado are always available. Empleado receives the union of enabled non-admin role permissions and is exclusive. The admin can change needs in POS Configuración; removing a need immediately removes its roles from the available-role array without deleting operational data. The migration has been applied to production and confirmed in remote migration history on 2026-11-12. If account creation or role authorization fails, verify deployed `staff-admin` and Setter Edge Functions against this schema.

Migration `202612130001_account_location_shift_assignments.sql` adds `account_shift_assignments`, which binds employee work schedules to actual open `location_hours` periods for that account's assigned location. Migration `202612140001_employee_shift_work_window_and_no_show.sql` adds an explicit employee work start within each location period, freezes the copied work end instead of dynamically tracking the location closing time, and rejects location-hour edits that would invalidate an assigned employee window. The account form requires at least one configured period, stores start minute plus duration, and validates the full window including overnight hours. Buttons to copy opening/closing times only copy their current values. Removing a period removes its assignments; unchanged period IDs are preserved when saving location hours. The `staff-admin` Edge Function saves these assignments through a service-role-only RPC. The same migration seals an expired required-entry occurrence without a check-in as `no_show`; it does not create fictitious attendance records. `attendance_account_statuses` presents the historical result as **No asistió** and returns to **Sin turno** in the live list after the planned window ends. Migration `202612140001` and `staff-admin` version 17 were applied/deployed in Supabase production on 2026-12-14. The browser app publishes as GitHub Pages from `main` with cache key `20261214-attendance-window-v1`.

Migration `202611120002_account_locations_and_active_usernames.sql` was applied to production on 2026-11-12. It creates a **Sede principal** for existing restaurants that have no active site, requires a primary site when the restaurant-creation RPC receives a new request (with a backwards-compatible default), and changes username uniqueness to active accounts only. The staff and Setter account-creation functions archive the Auth email of prior inactive accounts so that the same username can be reused without deleting the historical account. Account deactivation is not reversible through the app.

Migration `202611120003_paid_orders_and_statistics.sql` creates tenant-scoped `orders`, `order_items`, `order_item_addons`, `order_correction_events` and `open_orders`, payment snapshots, correction RPCs and open-order RPCs. Migration `202611130001_required_special_products_and_payment_rules.sql` backfills and seeds one protected Ingreso and Egreso product per restaurant, ensures the variable-amount variant, forces cash as enabled/manual for every restaurant, and makes payment corrections reason-free while retaining the correction actor/time. The application UI lists only currently enabled manual payment methods. The owner confirmed the latest changes are deployed and working as of 2026-11-13; check the remote migration history before any follow-up SQL.

Attendance stores entry/exit events in `attendance_objects` and `attendance_records`. Migration `202612130002_attendance_shift_workflow.sql` links new marks to daily `attendance_shift_occurrences`, adds immutable per-shift notes and per-account hourly rates, bounds reads through monthly RPCs, blocks direct mark RPC use, and schedules server reconciliation every 10 seconds. Migration `202612130003_fix_attendance_status_account_ambiguity.sql` qualifies the actor account lookup in `attendance_account_statuses`, preventing the `auth_user_id` ambiguity that caused HTTP 400 responses. The `attendance-action` Edge Function reauthenticates the actor's password for manual marks. Historical rows remain intact and are shown as unlinked legacy marks because their shifts cannot be reconstructed reliably. These attendance migrations and functions `attendance-action` and `staff-admin` are deployed to production; complete the integrated workflow verification before relying on it with staff. See [Cuentas](../specs/Cuentas/spec_001.md#asistencia-turnos-y-mapa-de-calor).

Migration `202701020005_cancel_active_shift_on_unassignment.sql` makes deleting an assignment cancel its pending or working occurrences immediately. A cancelled active occurrence stops granting operational permissions, keeps all existing attendance marks, and uses `cancelled_at` as the measured-work endpoint without adding a checkout or completing the shift. It also repairs currently running orphan occurrences left by the older preserve-active trigger. CRM permission checks distinguish role access from a genuinely empty location list. The browser refreshes employee attendance every five seconds so a removed employee is returned to Account promptly; server-side permission checks revoke access in the deletion transaction.

**Product direction revised after this migration:** Setter will manage needs and restaurants only; it will not manage operational settings or a generic configuration catalog. Restaurant needs determine which settings the POS app shows to its administrator. Settings will persist in explicit restaurant columns or domain-specific tables (for example, payment methods), not a generic key/value catalog. The current `architectures`, `architecture_versions`, `architecture_needs`, `architecture_configurations`, `configuration_catalog`, and `restaurants.configuration` JSONB model is legacy for this target. A follow-up database redesign must map existing values before removing it.

Migration `202611150001_printing_devices_and_operations.sql` prepares printer operations: `printing_devices` holds immutable hardware identity, a server-provisioned token hash, tenant link and heartbeat; printing points link to at most one device; `printing_flow_runs` groups reportable executions; jobs use `published`, `taken`, `failed`, `success`. The authenticated web RPC `operate_printing_web` runs every five seconds, applies 7-second active-job / 15-second idle timeouts, and returns completed reports only to the motor account. `acknowledge_printing_flow_run` deletes task rows for an accepted run while preserving its summary. The WPF agent BPrint uses `operate_printing_batch`, added by `202611240001_printing_agent_leases.sql`. The user confirmed the lease migration and successful end-to-end virtual-printer output. The distributable setup is intentionally unsigned; Authenticode signing is not a release prerequisite. The remaining printing check is physical printer QA, not browser printing or a second virtual-flow test; see `specs/Impresión/spec_001.md`.

Migration `202612080001_catalog_promotions.sql` adds explicit promotional prices by product variant, tenant-scoped promotion records, admin RPCs and a server-side validity check before a paid order can include a promotional variant. The POS frontend must be deployed with that migration. Promotions are available only when `catalog_promotions_enabled` is on.
- Account profile photos use the private `restaurant-assets` bucket. Setter uploads PNG/JPEG/WebP files through `setter-admin`; the database stores only the restaurant/account-scoped path and Setter displays a short-lived signed URL.
- Password changes are audited by an `auth.users.encrypted_password` trigger. The event stores account snapshots and timestamp only, never the password or its hash. Only the platform-operator Edge Function can list pending events or mark one reviewed.

Migration `202612070002_setter_account_photos_and_password_audit.sql` adds the account photo object path and a password-change audit log. The Auth trigger writes only account identity snapshots and timestamp when the encrypted password changes. The log has no client RLS access; Setter reads and acknowledges pending events through `setter-admin`. Account photos remain in private `restaurant-assets` and are served with short-lived signed URLs. Apply this migration before using the new Setter controls.

Migration `202612210002_setter_account_lifecycle_audit.sql` adds server-only audit events for account creation and deactivation. Setter displays pending `Cuenta recién creada` and `Cuenta eliminada` notices and records the operator/time when each is audited. A confirmed password change automatically clears the pending creation notice and continues through the existing password-change audit. The migration and matching `setter-admin` action must be deployed together before the Setter audit panel is used.
