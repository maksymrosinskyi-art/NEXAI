# NEXAI Commercial Plan

Last updated: 2026-12-05

NEXAI is being prepared for two distinct commercial offers:

1. Hosted access: end users use the operator's official NEXAI Telegram bot and purchase usage/subscription entitlements.
2. White-label bot license: a buyer receives a separately deployed bot instance, with their own Telegram bot token, Cloudflare resources, branding, plans, and customer data.

## Product A — Hosted NEXAI access

Planned capabilities:
- Free trial allowance.
- Paid usage bundles and recurring subscription tiers.
- Entitlement checks performed server-side for every billable AI operation.
- Payment ledger with unique Telegram charge IDs and idempotent fulfillment.
- Customer commands: /terms, /support, /paysupport, /balance.
- Payment history, refund handling, cancellation/expiry, and support workflow.
- Admin controls for account status, credit adjustments, and support.

Payment rule:
- Digital goods and services sold inside Telegram must use Telegram Stars (currency XTR). Implement invoice creation, pre-checkout validation, and entitlement delivery only after a successful_payment update.
- Store telegram_payment_charge_id for refunds and reconciliation.
- Implement /paysupport and publish clear terms before production.
- Verify current Telegram requirements before launch.

## Product B — White-label bot license

Each customer deployment must be isolated:
- Separate Telegram bot token and webhook secret.
- Separate Cloudflare Worker and D1 database (or another explicitly isolated data store).
- Separate AI usage/billing account and limits.
- Customer-controlled bot name, description, welcome text, logo, support contact, and plan configuration.
- No shared end-user history, credentials, payment records, or admin access between licensees.
- Versioned releases, deployment guide, upgrade policy, backup/restore procedure, and support scope.
- Written license terms defining permitted use, redistribution, ownership, updates, support, and termination.

A white-label sale is not complete merely by handing over a source-code archive. The deployment and credential-rotation process must be documented and tested. If a digital license is sold inside Telegram, apply Telegram's digital-goods payment rules.

## Architecture milestones

### Phase 1 — Commercial foundation
- Remove personal account IDs from source code; configure privileged IDs through deployment variables.
- Keep secrets out of Git.
- Document hosted and white-label deployment models.
- Add a tenant/instance configuration contract before attempting a shared multi-tenant database.
- Keep the current single-instance bot operational during development.

### Phase 2 — Billing and entitlements
- Define plans and product IDs.
- Add payment/order tables and migration scripts.
- Implement Telegram Stars invoice, pre-checkout, successful-payment, refund, and idempotency handling.
- Implement subscription expiry/renewal and credit grants.
- Add admin audit trail and support commands.
- Test duplicate updates, failed payments, refunds, and concurrent requests.

### Phase 3 — White-label packaging
- Create a sanitized template repository/release.
- Add first-run configuration and deployment checklist.
- Add brand/configuration settings without embedding customer secrets.
- Test two separate demo installations and prove that data and tokens cannot cross between them.
- Publish license and maintenance terms.

### Phase 4 — Production readiness
- Privacy policy, terms, support and refund policy.
- Data minimization, retention, export/deletion process, and backups.
- Abuse controls, per-user/per-instance quotas, monitoring, alerts, and cost controls.
- Load/failure testing and model/quota verification.
- Operational runbook and incident response.

## Explicit non-goals until approved
- Do not enable live payments before test purchases, refunds, and entitlement delivery pass.
- Do not sell the current MVP as production-ready.
- Do not put customer bot tokens or payment credentials in the repository.
- Do not share one database across white-label customers without enforced tenant isolation.

## Current implementation notes
- Current app is a single-instance Cloudflare Worker + D1 Telegram bot.
- The image search feature has been removed; image generation remains.
- Privileged Telegram IDs are read from the Worker variable `UNLIMITED_USER_IDS` as a comma-separated list.
- Premium/payment UI is informational only until billing is implemented.
