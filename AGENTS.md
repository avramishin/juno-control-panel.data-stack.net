# Juno Control Panel

Juno Control Panel operates a single exchange trader account through explicit, server-side GraphQL operations.

Write all project documentation, instructions, and code comments in English.

## NestJS

- Organize code by feature or domain. Each feature module owns its HTTP controllers, WebSocket gateways, MCP entry points, services, and Commands. Place shared database row types in the owning module's `entity/` directory.
- Keep audience-specific backend files under `admin/`, `trader/`, or `public/` in their owning module. This includes controllers, gateways, MCP entry points, services, guards, helpers, and types. Put audience-specific database row types in the audience's `entity/` directory, such as `admin/entity/`. Keep shared domain models and infrastructure at the module level. Feature modules compose the audience-specific resources from their module entry point.
- Keep shared modules focused on reusable infrastructure such as authentication and database access. Scope `LivenessModule` to process liveness checks.
- Use the `.admin`, `.trader`, and `.public` suffixes in transport filenames to identify their audience. Transport handlers authenticate callers, validate input, and format responses. Keep business operations in Commands and reusable infrastructure in services.
- Declare response types, use snake_case for JSON fields and database columns, and return timestamps in ISO 8601 UTC.
- Paginate list endpoints using the one-based `page` and `limit` parameters. Use the same filters for the page query and the numeric `total`, and keep the ordering deterministic. Run ordinary pagination reads without an explicit transaction. Return an empty `items` array with the filtered total for pages beyond the last one.
- Use structured logs with a stable `event` field and operation context. Keep tokens, cookies, secrets, and request bodies containing credentials out of logs.

## DTOs and validation

- Define DTOs in separate `*.dto.ts` files. Put audience-specific DTOs in `admin/dto/`, `trader/dto/`, or `public/dto/` in the owning module. Keep DTOs used by multiple audiences in the module's `dto/` directory.
- Use NestJS `ValidationPipe` with `class-transformer` to transform input into DTO class instances and `class-validator` decorators to declare field constraints. Bind request bodies, query parameters, route parameters, and message payloads to DTO classes when they carry structured input.
- Keep `transform`, `whitelist`, and `forbidNonWhitelisted` enabled so unexpected fields are rejected. Apply the same validation settings to any transport that requires its own pipe.

## Code readability

- Choose the simplest implementation that meets current requirements and preserves established behavior. Add safeguards or abstractions only for a concrete requirement or failure mode.
- Write a short English comment for every function and method in frontend and backend code, including constructors, private helpers, and callbacks. Explain the purpose or the relevant business rule.
- Keep each function and method focused on one responsibility. Extract a named helper when a distinct step, deep nesting, or multiple branches make the main flow difficult to follow.
- Always use curly braces for the bodies of `if`, `else if`, and `else` branches, including single-statement branches.
- Always use curly braces for loop bodies, including single-statement `for`, `for...in`, `for...of`, `while`, and `do...while` loops.

## Commands

- Implement each business operation as a dedicated `<Action>Command` class. This includes domain reads such as retrieving audit history and operations that change state. Put audience-specific Commands in `admin/commands/`, `trader/commands/`, or `public/commands/` in the owning domain module. Keep Commands used by multiple audiences in the module's `commands/` directory.
- Pass dependencies and the action's arguments through the constructor. Expose a public `exec()` method that performs the action and returns its typed result.
- Construct business queries in the Command that uses them. Pass the shared Knex connection or an existing transaction to the Command. Keep the table selection, joins, predicates, sorting, aggregation, and pagination together in that Command, including queries that span multiple modules' tables.
- Keep Commands independent of transport. HTTP controllers, WebSocket gateways, and MCP controllers collect the dependencies and validated arguments, then call `new UpdateConfigurationCommand(configurations, actor, input).exec()`. The handler maps the result to its transport response.
- Enforce business rules and resource permissions in the Command or a domain service it calls. Pass domain values to the Command and keep request, response, socket, and MCP context objects in the transport layer.

## Administrator audit

- Record every successful administrator action that changes application state, regardless of the transport that invokes it. Use `AuditService.recordChange()` in the Command and pass its transaction to every database write for the change. Roll back the change if the audit entry cannot be saved.
- Record the verified administrator identity, session ID, observed client IP address, action, and a concise description of what changed. The audit service records the time in UTC. Include affected record identifiers and relevant before-and-after values in `details` when they help explain a configuration change.
- Make every new Audit History Change cell a readable account of what happened and to which record or operation. Show the event timestamp in Time (UTC) and the actor's email in Administrator. Include the affected administrator's email and role or access change for membership actions. For conversions, include both currencies and amounts, the quoted price, the wallet when known, and the submission outcome when applicable. Write plain text that wraps visibly in the cell and carries the important facts without opening the details dialog.
- Include only explicitly selected, non-sensitive fields in audit details. Omit credentials, tokens, cookies, secrets, and raw request payloads.
- Keep audit history append-only. Read it through the administrator access boundary. Read-only requests and idempotent retries that make no change leave the audit history untouched.

## API access

| Audience | REST | WebSocket | Authentication |
| --- | --- | --- | --- |
| Administrator | `/admin/v1/*` | `/admin/ws` | Server-side administrator session |
| Account onboarding | `/admin/auth/*`, `/admin/setup/*`, `/admin/invite/*` | — | Route-specific authorization |

- Use the global session guard and explicit access metadata. Check permissions on the server when serving standalone dashboard pages and accepting WebSocket connections.
- Recheck sessions on existing private WebSocket connections and release resources on disconnect. Use `WsAdapter`, exchange JSON messages in the `{ event, data }` format, and limit inbound message size.
- Keep exchange credentials and request signing on the server. Keep each GraphQL document owned by the service and map its inputs through a strict DTO.

## Database and configuration

- Inject the shared Knex pool through the `DATABASE` token, use the `mysql2` driver, and type queries.
- Use explicit transactions and locks only when needed to preserve data integrity or audit correctness. Commit an audited change and its audit entry together. Keep the scope of each transaction and lock as small as correctness allows. Run ordinary reads without explicit transactions or locks.
- Prefer an integer primary key for tables that use an internal row identifier. Use a different key type when the table's access pattern or identifier semantics justify it.
- Keep relationships and referential integrity in application code. Omit database foreign keys, referential constraints, and foreign-key cascades.
- Plan indexes when designing or changing tables and queries. Check application-managed relationship columns such as `jurisdiction_id`, join keys, and fields used for equality filters, lookups, and paginated lists. Verify that an existing index covers each access path or include an index in the feature migration where the plan benefits. Consider the leading column order for combined filters and sorting, and check whether predicates can use the index.
- Add query indexes only for SQL statements the application runs. Compare MySQL `EXPLAIN` plans before and after the change on representative data. Keep the index only if the comparison shows that the query scans fewer rows or index entries.
- Add numbered migrations under `src/database/migrations/`. Record applied migrations and serialize migration runs. Ensure migrations can be retried after partially applied MySQL DDL.
- Annotate every column created or changed by a migration with a Knex `.comment()` that explains what the field stores. Include primary keys, timestamps, and migration bookkeeping columns.
- Store derived counters used by dashboard lists in a companion `<registry>_metrics` table keyed by the registry row ID. Backfill existing rows from the source records in the migration. Initialize and remove metric rows with their parent, and update counters in the same transaction as the source change and audit entry. Apply deltas only when the underlying records change.
- Read infrastructure settings from the environment. Document keys in `.env.example` and provide real values through the deployment environment. Model client configuration according to the agreed domain contract.
- Encrypt every secret that the application persists in the database for later use. Use `AESUtils` with the startup-configured `DATA_ENCRYPTION_KEY` and store only ciphertext in a `*_encrypted` column. Decrypt secrets only in server-side code that needs them. Keep plaintext secrets and ciphertext out of API responses, logs, and audit details.

## Enumerations and fixed sets

- Store enum fields and other fixed-set values as integer codes in the database. For persisted lists, store each item as its integer code. Keep the assigned codes stable across releases. Give each new value its own explicit code and reserve retired codes.
- Define named, typed constants and one mapping between their symbolic values and stored codes in the owning module. Use those constants throughout application code and convert values when reading or writing database rows.
- Use the symbolic names in API requests and responses. Validate incoming names against the same constants with `class-validator`. Handle unrecognized database codes as data errors.

## Admin dashboard

- Design the admin dashboard as a desktop enterprise application. Prioritize desktop layouts, keyboard and mouse workflows, and testing at desktop viewport sizes.
- Treat phone layouts as best-effort. Reuse existing responsive behavior where practical. Reserve dedicated mobile layouts and extensive mobile testing for explicit requirements.
- Follow the light Shiftmarkets theme. Reuse the dashboard's colors, typography, icons, top bar, footer, and form state patterns.
- Include icons in window, section, and panel headings, buttons, and menu items. Give icon-only controls an accessible name.
- Use `public/js/icon-select.js` for dropdowns with a fixed set of choices and for registry dropdowns with icons. Give each option a meaningful icon from the shared icon set and show the selected icon beside its text in the closed control. Keep the native select for form values and preserve visible labels and keyboard navigation.
- Size fixed-choice dropdowns so the closed control fits the longest option label in full, together with its icon and the dropdown chevron.
- Give each table a filter toolbar above it and pagination controls below it.
- Size table columns with predictable content, such as timestamps, counts, and row actions, to the smallest width that fits their headers and expected values. Give the remaining width to columns that carry more or variable-length content, such as names and change summaries.
- Keep filter toolbar fields with predictable input widths, including each From and To field in a date range, only as wide as needed to show the full format, label, and control affordances. Let variable-length filters such as free-text search use the remaining space.
- If the total changes while the user is paging, display the returned rows and let the user navigate with the pager. Avoid automatic follow-up requests solely to reconcile a changed total.
- Apply dashboard filters automatically after a short debounce of about 250 ms whenever a filter value changes. Validate the current values before requesting results, start from the first page, and discard results from superseded requests. Omit Apply filters buttons. Forms that create, edit, or delete data require explicit submission.
- Use an icon-only refresh button and a plus-only create button in each window toolbar. Give both an accessible name and a tooltip specific to their action.
- Put row actions at the far right of the table in a right-aligned column with a visually empty header and an accessible name. Use `public/js/table-actions.js` to show one gear button per row and list each available action as an icon-labeled menu item.
- Use `public/js/dashboard-toast.js` for dashboard feedback. Show errors from reads and actions in red toasts at the bottom right. Display the exchange's message after redacting credentials and sensitive input. Toasts dismiss automatically after five seconds, including when a modal is open.
- Use `YYYY-MM-DD HH:MM:SS` for timestamps in dashboard tables and masked From and To fields. Use `public/js/date-range.js` to display table timestamps in UTC and date-range fields in browser-local time. Send populated bounds to the API as UTC ISO 8601 timestamps.
- Use plain HTML, CSS, and JavaScript with `defer`. Keep shared markup in `public/partials/` and scripts in `public/js/`.
- Store protected administrator HTML pages in `dashboard/` outside the `public/` static asset directory. Serve each protected page through a controller only after it verifies the administrator's server-side session.
- Wait for `window.AdminSession.ready` before calling protected endpoints through `AdminSession.api`. Render API values with `textContent`.
- Administrators sign in with email, a password, and TOTP. Setup and invitation enrollment require a verified TOTP code. The application issues an HttpOnly cookie and stores the session token hash and expiration time in the database. Handle session expiration, sign-out, and safe redirects back to the original page.

### Dashboard work windows

- Use the Countries window in `dashboard/countries.html` as the reference for desktop work windows. Reuse `public/js/dashboard-window.js` for opening, focus, stacking, and closing, and `public/js/dashboard-window-movement.js` for moving the window by its title bar or by arrow keys when the title has focus.
- Give each work window a stable, unique key. Mark its menu link with `data-open-window="<key>"` and keep its `href` pointed at the protected standalone page. Use that page as the single source of markup for both entry points. Opening or focusing a work window from the dashboard keeps the current page in place.
- Use `.dashboard-workspace[data-dashboard-window="<key>"]` as the root, with a `.dashboard-window` panel, a `.dashboard-window-header`, and a `.dashboard-window-content` body. Associate the panel with its focusable `data-window-title` and give the `data-close-window` control an accessible name. The floating window can be closed with Escape after active dialogs and dropdowns have handled it.
- Mount feature behavior through a module referenced by `data-window-module` that exports `mountWindowContent(workspace)`. Reuse `public/js/asset-registry-window.js` for asset lists. Keep DOM queries and feature state within the supplied workspace. Prefix IDs and their HTML and ARIA references with the window key so several windows can coexist.
- Use non-modal windows for create and edit forms. Let operators move them by the title bar or by arrow keys with the title focused. Use native modal dialogs for delete confirmations. After a successful mutation, refresh only the originating window's current list page with its active filters and page size. Preserve its scroll position and restore focus to the relevant control when possible. Cancellation leaves the list as it stands. On failure, leave the editor open with its input intact.
- Put editor and confirmation actions in the bottom toolbar. Place the primary action at the far right, with Close immediately to its left. Keep secondary actions on the left and associate footer submit buttons with their form.
- Keep each window's filters, pagination, and position when the operator closes and reopens it during the same page visit. Check new windows through their menu and direct link on a desktop viewport. Exercise opening alongside another window, keyboard and mouse movement, dropdowns near viewport edges, and pagination after a modal save.

Run `npm run check` before completing changes.
