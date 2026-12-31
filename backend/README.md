# WaziPOS backend

This is a Django REST Framework API backed by PostGIS. It also runs Channels (websockets, served by Daphne) and Celery (workers and beat, with Redis as the broker). The API is served under `/api/v1/`, and the production host is `api.wazipos.co.ke`.

## Layout

| Path | Purpose |
| --- | --- |
| `wazi/` | Project package: `settings/` (`base`, `development`, `production`, `routers`), `urls.py`, `asgi.py`, `celery.py`. |
| `core/` | Shared building blocks: base models, permissions (`app_permissions.py`), and the tax switch (`tax.py`). |
| `authentication/` | Users, entities (businesses), roles, sign-in, JWT claims, PII encryption (`pii.py`) and access logs. |
| `payments/` | JamboPay and M-Pesa. Every payout goes through `utils/payout_core.py`. |
| `billing/` | WaziPOS Tokens, the pay-per-use billing that replaced subscriptions (`subscriptions/` is legacy). |
| `notifications/` | Email, SMS and push for orders, pay-ins and payouts, driven by signals (`signals.py`). |
| `onboarding/` | Approval of self-signed-up businesses: an admin approves the business, and the free month then starts. |
| `network/` | The agent network (super agents, agents and field assistants, with their commissions) and express staff onboarding. |

### Business domains

| Area | Apps |
| --- | --- |
| Supply chain | `manufacturers` → `distributors` → `wholesalers` → `retailers`, with `products` (SKUs and unit ladders) and `drugs` |
| Hospitality | `restaurants` (bars, restaurants and hotels), `salons` |
| Delivery and transport | `logistics`, `transport`, `saccos`, `parking` |
| Money services | `credit` (shelved 2026-12-30: only existing loans can still be repaid), `insurance` (WaziPOS Cover), `charities`, `stocktakes` |
| People and community | `employees` (staff, jobs board, CVs, job conversations), `events`, `broadcasts`, `churches` (hidden), `loyalty`, `chats`, `messaging` |
| Other | `hospitals`, `properties`, `expenses`, `shopguard`, `wifi` (hotspots, RADIUS on its own database through `settings/routers.py`), `ussd`, `analytics`, `stats`, `taxes` (dormant) |

## Conventions

- **Secrets and settings** come from `backend/.env` through `decouple.config(...)`. JamboPay values have no defaults. Do not log or store PINs anywhere; refer to `WAZIPOS_SYSTEM_TILL_PIN` by name only.
- **Payouts**: call `payments/utils/payout_core.py`. Never call JamboPay's payout endpoints directly. Every payout needs an OTP.
- **Personal data**: names, phones and emails are encrypted fields with `_hash`/`_tokens` companion fields. Filter on the hash and never `order_by` an encrypted field. After adding encrypted fields, run `encrypt_pii` on existing data.
- **JWT claims**: the app reads facts about the signed-in user from the token. When you add one, also add it to the claims, and make sure tokens are refreshed when it changes.
- **Permissions**: the `core/app_permissions.py` classes check role names only. Views must still limit their querysets to `request.user.entity`.
- **Notifications**: email entity admins about every order, payment and payout. Send SMS only when someone needs to act.
- **Taxes** stay off while `core.tax.ACTIVE = False`. Prices are tax-inclusive.

## Settings modules

`manage.py` defaults to `wazi.settings.development`. `wsgi.py`, `asgi.py` and `celery.py` default to `wazi.settings.production`, which adds HTTPS and HSTS on top of `base`.

The environment variables, by group (values live only in `.env`):

- **Core**: `SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `CORS_ALLOW_ALL`, `DOMAIN`, `WEB_APP_URL`, `API_URL`, `MEDIA_ROOT`, `MEDIA_URL`, `PRIVATE_MEDIA_ROOT`
- **Database and queue**: `DB_NAME`, `DB_USER`, `DB_PASS`, `DB_HOST`, `PG_PORT`, `CELERY_BROKER_URL`
- **Encryption**: `FIELD_ENCRYPTION_KEY`, `ENCRYPT_KEY`, `PII_HASH_KEY`
- **Email**: `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DEFAULT_FROM_EMAIL`, `WAZIPOS_ALERT_EMAIL`, `WAZIPOS_SIGNUP_NOTIFY_EMAIL`
- **JamboPay**: `JAMBOPAY_*`, `JAMBOPA_GRANT_TYPE`, `JAMBOPAY_SWIFT_*` (SMS), `WAZIPOS_JAMBOPAY_PAYOUT_ACCOUNT`, `WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT`, `WAZIPOS_SYSTEM_TILL_PHONE`, `WAZIPOS_SYSTEM_TILL_PIN`, `PAYOUT_SWEEP_FROM`, `PEER_TO_PEER_TRANSFER_CALLBACK`
- **M-Pesa**: `MPESA_*`, `WAZIPOS_MPESA_PAYBILL`
- **Social sign-in**: `GOOGLE_OAUTH_*`, `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`
- **Feature switches**: `CV_AI_ENABLED`, `CV_AI_DAILY_LIMIT`, `ANTHROPIC_API_KEY`, `INSURANCE_SALES_ENABLED`, `INSURANCE_UNDERWRITER`, `TOKEN_TEST_DISCOUNT_PCT`, `ACCESS_LOG_ENABLED`, `ACCESS_LOG_RETENTION_DAYS`
- **USSD**: `USSD_SHARED_SECRET`, `USSD_ALLOWED_IPS`, `USSD_TRUST_FORWARDED`, `USSD_MAX_REQUESTS_PER_MINUTE`
- **Platform admin**: `WAZIPOS_SUPER_ADMIN_EMAIL`, `WAZIPOS_SUPER_ADMIN_PHONE`

## Migrations and tests

- Migrations are git-ignored. Generate them on the server with `python manage.py makemigrations && python manage.py migrate`.
- Tests use pytest (`pytest.ini`), which collects only `retailers/` by default. Name a path to run others, for example `pytest employees/tests.py`.
- On a machine without the Linux virtualenv, check edits at least with `python -m py_compile <file>`.

## Management commands

Run these from `backend/` with `python manage.py <command>`. Some are one-off backfills for a feature's first deploy.

| Command | What it does |
| --- | --- |
| `platform_entity` | Show the platform business (entity type `Default`) or set its owner. The owner must be a system superuser. |
| `encrypt_pii` / `encrypt_user_pii` | Encrypt people's details at rest and fill their lookup columns. |
| `prune_access_logs` | Delete API access logs older than the retention period. |
| `schedule_notifications` | Register the daily summary email and booking reminder SMS with Celery beat. |
| `setup_job_tokens` | Jobs tokens backfill: mark live adverts as posted and existing CVs as open, without taking tokens. |
| `backfill_skus` | Link existing stock lines to SKUs. |
| `build_unit_ladders` | Build unit ladders from products' "sold in parts" fields. |
| `unify_inventory` | Link bar, kitchen and salon stock to the unified inventory. |
| `seed_stock_movements` | Opening balances for the stock movement log. |
| `disconnect_foreign_collection_wallets` | Disconnect business collection wallets not held by the owner, and notify owners. |
| `transport_open_collection_accounts` | Open missing vehicle collection wallets. |
| `link_sacco_people` | Link boda riders to deliveries and sacco members to Community. |
| `network_migrate_agents` | Move existing agents and onboarders under the house super agent. |
| `move_id_photos_private` | Move ID photos from public media to private storage. |
| `ussd_scrub_dials` | Wipe stored USSD inputs, which may contain wallet PINs. |
| `check_wifi_payout` | Show JamboPay's raw status for a WiFi payment and its payout. |
| `run_analytics` | Run the inventory analytics pipeline. |
| `setup_taxes` | Create tax profiles and invoices. Dormant until taxes are switched on. |
| `fix_subscription_stacking` | Legacy: re-chain overlapping subscriptions. |
| `create_test_entity`, `load_demo_data`, `load_sample_types`, `load_denomination`, `uppercase_category_titles` | Test, demo and data-loading helpers. |
