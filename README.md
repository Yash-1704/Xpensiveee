# Xpensivee

Mobile-first personal expense and income tracker built with React, Vite, Tailwind CSS, MongoDB, Vercel serverless functions, and optional Groq/Gemini extraction.

## Architecture

- Frontend: React and Vite under `src/`
- Private APIs: Vercel functions under `api/`
- Database: MongoDB Atlas, with a cached serverless client
- Authentication: one application password and signed, HTTP-only 24-hour session cookie
- Financial unit: `amountPaise` integer
- Timezone: Asia/Kolkata for month, day, and relative-date boundaries

## Local setup

```bash
npm install
cp .env.example .env.local
npx vercel dev
```

Set a real password and MongoDB URI before using private data. Without `APP_ACCESS_PASSWORD`, local development is permitted in development-only mode.

## Environment variables

Required:

- `MONGODB_URI`
- `MONGODB_DB_NAME`
- `APP_ACCESS_PASSWORD`

Recommended production hardening:

- `APP_SESSION_SECRET` — separate random signing secret
- `APP_ALLOWED_ORIGIN` — deployment origin

Optional AI:

- `AI_PROVIDER` — `groq` or `gemini`
- `GROQ_API_KEY`
- `GEMINI_API_KEY`

Production deployments fail closed if `APP_ACCESS_PASSWORD` is missing. AI extraction will remain unavailable until a provider and key are configured.

## MongoDB Atlas

Create a cluster and a database user with read/write access for the application database. Allow Vercel deployment network access, preferably Atlas network restrictions or an approved integration. Copy the `mongodb+srv://` connection string into `MONGODB_URI`.

Indexes are created for transaction date, type plus date, and category.

## Testing

```bash
npm test
npm run lint
npm run build
npm run preview
```

Tests use Node fixtures and do not modify MongoDB or external production data.

## Deployment

Import the repository into Vercel, set the environment variables, and deploy. The frontend and `api/` serverless routes deploy from the same repository.

No API keys or passwords should be committed. Vercel environment variables remain server-side.

## PWA

The app has a manifest and service worker. Static assets receive cache updates; authenticated API responses are never cached or stored in shared caches.

Installation requires HTTPS and a supported browser. The app shell is available offline after a successful visit, but transaction data and writes require network/database connectivity.

## Security and financial rules

- Monetary amounts are stored as integer paise.
- The API rejects invalid dates, categories, types, IDs, oversized text, and invalid pagination.
- CSV text fields are neutralized against spreadsheet formula execution.
- AI extraction requires authentication and returns an editable preview before saving.
- Date extraction uses Asia/Kolkata; uncertain dates remain unset and the user keeps the current-date default.

## Rate limiting

Authentication and AI endpoints do not claim global protection from in-memory serverless counters. Production deployments should add an external Vercel-compatible persistent limiter or WAF rules. This implementation provides safe fallback behavior rather than unreliable per-instance counters.
