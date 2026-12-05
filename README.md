# NEXAI — Telegram AI assistant

NEXAI is a multilingual Telegram AI assistant built on Cloudflare Workers, Workers AI, and D1.

## Current features

- Multilingual AI chat that replies in the user's language
- Conversation context stored in Cloudflare D1
- 15 starter AI requests per Telegram user
- Unlimited access for Telegram IDs configured in the Worker variable `UNLIMITED_USER_IDS`
- Dedicated modes: writing, translation, ideas, programming, and learning
- AI image generation
- Telegram menu, profile, balance, help, and chat reset
- Webhook secret validation and a `/health` endpoint

Photo search and photo editing are not included.

## Commercial status

This repository is a working MVP, not a finished paid service. Before accepting paying users, complete and test:

1. End-to-end test of Telegram Stars invoices, pre-checkout validation, successful payments, renewals, cancellation, refunds, and duplicate webhook delivery.
2. Review and test server-side Premium entitlements and credit top-ups.
3. Configure and test admin-only refund controls and a real support contact.
4. Add rate limits, abuse protection, duplicate Telegram update handling, and operational alerts.
5. Publish final privacy policy, terms of service, data retention/deletion process, and a real support contact.
6. Load, failure, and billing tests; verify current Cloudflare model availability, quotas, and costs.
7. Remove test data and verify that no personal IDs, tokens, or private configuration are included in the repository.

Do not advertise Premium payments as available until the full payment flow has been implemented and tested.

## Configuration

Cloudflare Worker bindings:
- `AI` — Workers AI
- `DB` — D1 database

Worker secrets:
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`

Worker variables:
- `UNLIMITED_USER_IDS` — comma-separated Telegram user IDs that should have complimentary unlimited access, e.g. `123456789,987654321`. Leave empty for no unlimited accounts.
- `ADMIN_USER_IDS` — comma-separated Telegram user IDs allowed to issue the `/refund CHARGE_ID` admin command.
- `SUPPORT_USERNAME` — optional Telegram username (without @) shown by `/paysupport`.

## Telegram Stars pricing
- NEXAI Premium: 299 XTR every 30 days (recurring subscription).
- 100 additional requests: 99 XTR (one-time).
- 500 additional requests: 399 XTR (one-time).

## Payment logic tests

Run the isolated payment-validation regression tests locally with Node.js:

```bash
node --experimental-default-type=module --test tests/payment-logic.test.mjs
```

These tests cover pre-checkout ownership/currency/amount validation, successful-payment product validation, recurring Premium renewal lookup, duplicate charge detection, and Premium refund-period logic. They are unit tests only: they do not contact Telegram, modify D1, or replace a Telegram Test Environment end-to-end payment test.

## Database migration
Before using the payment features, apply `migrations/0002_payments.sql` to the remote D1 database. In Cloudflare D1 Console, select `nexai-db`, open the Console, paste the migration SQL, and run it once. Do not run it twice because it contains `ALTER TABLE` statements.

Never commit secrets or send them in chat.

## Deploy

The repository is connected to Cloudflare Workers Builds. Pushes to the deployment branch trigger a deployment automatically. A manual deployment can be performed with:

```bash
npx wrangler deploy
```

Check the service:

```
GET https://<YOUR_WORKER_URL>/health
```

Configure the Telegram webhook:

```bash
curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -d "url=https://<YOUR_WORKER_URL>/telegram/webhook" \
  -d "secret_token=<YOUR_TELEGRAM_WEBHOOK_SECRET>"
```

## Database

The D1 schema is in `migrations/`. Apply migrations with:

```bash
npx wrangler d1 migrations apply nexai-db --remote
```

## Cost and quota notes

Workers AI usage is subject to Cloudflare plan limits, model availability, and pricing. Free-tier allowances are not unlimited and may change. Check the current Cloudflare Workers AI pricing and model documentation before launch.
