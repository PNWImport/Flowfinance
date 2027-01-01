# FlowFinance AI Worker

Cloudflare Worker that provides AI-powered financial insights using Workers AI (free tier).

## Security Model

```
┌─────────────────┐      ┌──────────────────┐      ┌─────────────────┐
│  FlowFinance    │ ───► │  CF Worker       │ ───► │  Workers AI     │
│  (HTML Client)  │      │  (Secure Edge)   │      │  (Llama 3.3 70B)│
│                 │      │                  │      │                 │
│  No secrets!    │      │  ✓ CORS          │      │  No API key     │
│  Public code    │      │  ✓ Rate limit    │      │  needed - it's  │
│                 │      │  ✓ Validation    │      │  auto-bound     │
└─────────────────┘      └──────────────────┘      └─────────────────┘
```

**Security properties** (each is covered by `test/worker/worker.test.mjs`; run `npm run test:worker`):

1. **No API keys in the client.** The Workers AI binding is server-side.
2. **Origin allowlist that fails closed.** `ALLOWED_ORIGIN` must be set; unset refuses everything.
   Subdomain wildcards (`https://*.example.com`) match on a dot boundary, so `evilexample.com` does not.
3. **Optional bearer token** (`AUTH_TOKEN` secret), compared in constant time.
4. **Distributed rate limiting** through the `RATE_LIMITER` binding (10/min per IP across all edge
   locations). Without the binding, a bounded per-isolate fallback applies (best effort).
5. **Strict input schema**: finite numbers only, at most 20 categories and 200 subscriptions,
   16 KB body cap, `application/json` required. Free text is reduced to letters, numbers and light
   punctuation (60 characters) and passed to the model as quoted data, not instructions.
6. **Plain-text output**: markup is stripped and stray angle brackets replaced, so even clients that
   render with `innerHTML` are not handed HTML. Clients should still render it as text.
7. **No internal details in errors.** Every response has a `requestId` (also in `X-Request-Id`) that
   matches the structured log line for that request. The AI call times out after 20 s (HTTP 504).

| Status          | Meaning                                                      |
| --------------- | ------------------------------------------------------------ |
| 200             | Insights returned                                            |
| 400 / 413 / 415 | Invalid body, body over 16 KB, wrong content type            |
| 401             | `AUTH_TOKEN` is set and the bearer token is missing or wrong |
| 403             | Origin not in `ALLOWED_ORIGIN`                               |
| 405             | Only `POST` (and `OPTIONS` preflight)                        |
| 429             | Rate limited                                                 |
| 502 / 504       | Model failed / timed out                                     |

`GET /health` returns `{"ok":true}` without an origin, for uptime monitoring.

**Same-origin requirement for V2:** the V2 app's CSP is `connect-src 'self'`, so the browser only lets
it call a worker on the app's own origin (for example a Cloudflare route such as
`flowfinance.app/api/insights*`). A `*.workers.dev` URL on another origin is blocked by the app's CSP.

## Setup

### 1. Install Wrangler CLI

```bash
npm install -g wrangler
wrangler login
```

### 2. Configure your domain

Edit `wrangler.toml`:

```toml
[vars]
ALLOWED_ORIGIN = "https://your-domain.com"
```

Keep the `[[ratelimits]]` block: it is what makes the rate limit hold across edge locations.
To require a token as well: `wrangler secret put AUTH_TOKEN`.

### 3. Deploy

```bash
cd worker
wrangler deploy
```

You'll get a URL like: `https://flowfinance-ai.YOUR-SUBDOMAIN.workers.dev`

### 4. Update FlowFinance App

Add your Worker URL to the app (see client integration below).

## Free Tier Limits

- **10,000 neurons a day at no charge**, on the free and the paid Workers plan
- How many requests that covers depends on the model and on how much text goes in and out. Each answer is capped at 400
  tokens (`max_tokens` in `src/index.js`).

## API Usage

### Request

```bash
POST https://flowfinance-ai.YOUR-SUBDOMAIN.workers.dev

Content-Type: application/json

{
  "income": 5000,
  "expenses": 3500,
  "budget": 4000,
  "monthLabel": "December 2024",
  "categories": [
    { "name": "Food", "amount": 800 },
    { "name": "Housing", "amount": 1500 },
    { "name": "Transport", "amount": 400 }
  ],
  "subscriptions": [
    { "name": "Netflix", "amount": 15.99 },
    { "name": "Spotify", "amount": 9.99 }
  ]
}
```

### Response

```json
{
  "success": true,
  "insights": "Based on your December finances:\n\n1. **Strong savings rate** - You're saving 30% of income ($1,500). This exceeds the recommended 20%.\n\n2. **Food spending is high** - At $800 (23% of expenses), consider meal prepping to reduce by $200/month.\n\n3. **Subscription audit** - Your $26/month in subscriptions is reasonable, but review if you use both streaming services equally.",
  "usage": {
    "model": "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    "timestamp": "2024-12-31T10:30:00.000Z"
  },
  "requestId": "6f1c2a7e-0d4b-4e8a-9b51-2c7f3e9a1d40"
}
```

## Client Integration

Add this to your FlowFinance app:

```javascript
async function getAIInsights() {
  const response = await fetch('https://flowfinance-ai.YOUR-SUBDOMAIN.workers.dev', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      income: this.analytics.totalIncome,
      expenses: this.analytics.totalExpenses,
      budget: this.budget,
      monthLabel: this.currentMonth,
      categories: this.analytics.getTopCategories(5),
      subscriptions: this.analytics.getSubscriptions(),
    }),
  });

  const data = await response.json();
  if (data.success) {
    // Render as text: model output is shaped by user-supplied names.
    document.getElementById('ai-insights').textContent = data.insights;
  }
}
```

## Local Development

```bash
wrangler dev
# Opens local server at http://localhost:8787
```

For local testing, set `ALLOWED_ORIGIN = "*"` in wrangler.toml.

## Cost

Nothing within the free allowance. Beyond it, Workers AI needs the paid Workers plan and costs $0.011 per 1,000 neurons.
Cloudflare lists the rate of each model under [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/).
