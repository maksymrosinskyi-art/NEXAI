# NEXAI — Telegram AI assistant

NEXAI is a Telegram bot MVP powered by **Cloudflare Workers AI**. It is designed to start on free tiers without an OpenAI API key or paid AI subscription.

## What is included

- Telegram webhook with a secret-token check
- Multilingual AI chat (answers in the language of the user's message)
- 15 starter requests per Telegram user
- D1 storage for credits and recent conversation context
- `/start`, `/help`, `/balance`, and `/reset`
- Cloudflare Workers AI model: `@cf/google/gemma-4-26b-a4b-it`

## Free-tier note

Cloudflare currently lists 10,000 Workers AI Neurons per day on its Free plan. This is a usage allowance, not unlimited AI. If the daily allowance or a model-specific limit is reached, requests may fail until the limit resets. Check the current [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) before launch.

## Setup

### 1. Create a D1 database

Install Node.js, then run:

```bash
npm install -g wrangler
wrangler login
wrangler d1 create nexai-db
```

Copy the returned `database_id` into `wrangler.toml`, replacing `REPLACE_WITH_D1_DATABASE_ID`.

Apply the schema:

```bash
wrangler d1 migrations apply nexai-db --remote
```

### 2. Add secrets

Create a bot with Telegram's `@BotFather`. Then add these secrets locally:

```bash
wrangler secret put TELEGRAM_BOT_TOKEN
wrangler secret put TELEGRAM_WEBHOOK_SECRET
```

Use a long random webhook secret containing only letters, numbers, underscores, or hyphens. Never commit secrets or send them in chat.

### 3. Deploy

```bash
wrangler deploy
```

Copy the Worker URL, such as `https://nexai.<your-subdomain>.workers.dev`.

### 4. Set the Telegram webhook

Replace the placeholders and run:

```bash
curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -d "url=https://<YOUR_WORKER_URL>/telegram/webhook" \
  -d "secret_token=<YOUR_TELEGRAM_WEBHOOK_SECRET>"
```

Check the Worker at `https://<YOUR_WORKER_URL>/health`. Then open your Telegram bot and send `/start`.

## Important

This is an early MVP, not ready for a public launch. Before inviting users, add stronger abuse protection, Telegram update deduplication, privacy and retention controls, monitoring, robust long-message splitting, and proper terms/privacy pages. Test the actual model response shape and account limits in your Cloudflare account.

No OpenAI API key is required by this version.
