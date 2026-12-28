# Xpensivee

A mobile-first personal expense tracker built with React, Vite, Tailwind CSS, MongoDB, Vercel serverless APIs, and optional Groq/Gemini text extraction.

## Local setup

1. Install Node.js 18+ and run `npm install`.
2. Copy `.env.example` to `.env.local`.
3. Create a MongoDB Atlas cluster and database user.
4. Add the Atlas connection string to `MONGODB_URI`, set `MONGODB_DB_NAME`, and set `APP_ACCESS_PASSWORD`.
5. Run `npx vercel dev` for the frontend and serverless APIs.

## MongoDB Atlas

Create a database user with read/write access, allow the required network addresses, and copy the standard `mongodb+srv://` connection string. The app automatically creates indexes for transaction dates and categories.

## Vercel environment variables

- `MONGODB_URI`
- `MONGODB_DB_NAME`
- `APP_ACCESS_PASSWORD`
- `AI_PROVIDER` (`groq` or `gemini`)
- `GROQ_API_KEY`
- `GEMINI_API_KEY`

Deploy by importing the repository in Vercel and adding these variables. Never commit API keys or passwords.
# Xpensiveee
