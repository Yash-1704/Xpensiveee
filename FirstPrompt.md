# BUILD A PERSONAL EXPENSE TRACKER — IMPLEMENTATION TASK

You are the primary full-stack developer responsible for building a complete, working personal expense tracking application.

## 1. Your mission

Build a lightweight, modern, mobile-first expense tracker that I can deploy tonight and start using tomorrow.

This is a personal utility, not an enterprise application or a college-project prototype.

**Your priority is to deliver a working application as quickly as possible.**

Do not spend excessive time planning, researching alternative technologies, creating architecture documents or introducing unnecessary dependencies.

Make sensible engineering decisions independently and start implementation immediately.

## 2. Technology stack — STRICT

Use the following stack:

- React
- Vite
- JavaScript (not TypeScript)
- Tailwind CSS
- Node.js
- Vercel serverless API functions
- MongoDB Atlas
- Groq or Gemini API for optional AI extraction
- Browser Web Speech API for voice transcription
- PWA support

Deployment: Vercel.

Repository: Single GitHub repository containing frontend and backend.

Do not introduce:
- Supabase
- Firebase
- Prisma
- PostgreSQL
- React Native
- Flutter
- Capacitor
- Docker
- Redis
- Separate authentication providers
- Unnecessary microservices

Use familiar, stable libraries and keep dependencies minimal.

## 3. Application requirements

Build four primary sections:

### A. Dashboard

Display:
- Total expenses this month.
- Total income this month.
- Remaining balance.
- Today's expenditure.
- Recent transactions.
- Spending by category.
- Monthly spending chart.
- Previous-month comparison.

Use accurate database-derived values, not hardcoded demo statistics.

Provide sensible empty states when no transactions exist.

### B. Transactions

Implement:
- Complete transaction history.
- Search by title and description.
- Date filtering.
- Category filtering.
- Expense/income filtering.
- Edit transaction.
- Delete transaction with confirmation.
- Transaction details.

Use pagination or reasonable limits when necessary.

### C. Analytics

Implement:
- Daily expenditure.
- Weekly expenditure.
- Monthly expenditure.
- Category-wise spending chart.
- Income versus expense comparison.
- Previous-month comparison.
- Spending trends.

Make charts responsive and readable on mobile.

### D. Settings

Include:
- AI provider configuration.
- Currency preference.
- Data export to CSV.
- Theme preference.
- Basic application information.

## 4. Transaction model

Every transaction must contain:

- amountPaise: integer
- type: "expense" or "income"
- title: string
- category: string
- description: optional string
- transactionDate: date
- createdAt: timestamp
- updatedAt: timestamp

Store INR amounts as integer paise.

For example, ₹120.50 should be stored as 12050.

Implement appropriate MongoDB indexes.

Use one personal user identity initially. Do not build a complicated multi-user system.

## 5. Transaction entry

This is the most important interaction in the application.

Provide a prominent floating Add button accessible from the main navigation.

It should open an interface with three options:

### Option 1: Manual entry

Provide a simple form containing:

- Amount
- Expense/income selection
- Category
- Title
- Description
- Date

Make amount entry particularly fast.

Automatically populate the current date and reasonable default category values.

Validate the amount and required fields.

### Option 2: Voice entry

Use the browser Web Speech API where supported.

Expected workflow:

1. User presses the microphone.
2. Browser starts speech recognition.
3. User speaks naturally.
4. Speech is converted into text.
5. Display the transcription.
6. Send transcription to the backend AI extraction endpoint.
7. Receive structured transaction information.
8. Show an editable preview.
9. User confirms and saves.

Example:

"I spent 120 rupees on lunch with my friends."

Expected extraction:

{
  "amount": 120,
  "type": "expense",
  "title": "Lunch",
  "category": "Food & Dining",
  "description": "Lunch with my friends"
}

Handle:
- Different ways of expressing amounts.
- English and commonly used Hinglish.
- Missing categories.
- Ambiguous descriptions.
- Income versus expense.
- Optional dates.

Do not invent missing information.

If speech recognition is unavailable or permission is denied, show a friendly fallback to text-based entry.

### Option 3: Text-based AI entry

Provide a text input where users can describe transactions naturally.

Example:

"Paid 500 rupees to Rahul for movie tickets yesterday."

Extract transaction fields using the same backend AI functionality.

Display an editable preview before saving.

## 6. AI provider integration

Support Groq and Gemini through a configurable backend provider.

Initially, implement one provider as the default and make the second provider straightforward to enable.

Read API keys from environment variables.

Suggested environment variables:

MONGODB_URI=
MONGODB_DB_NAME=
APP_ACCESS_PASSWORD=
AI_PROVIDER=groq
GROQ_API_KEY=
GEMINI_API_KEY=

Never expose these values in frontend code or commit them to GitHub.

Create a reliable JSON extraction prompt.

The backend must validate AI-generated JSON before returning it.

If the AI provider is unavailable, show an error and allow manual entry.

Do not use AI for ordinary dashboard calculations, category totals or financial arithmetic. Those should be handled using deterministic application logic.

## 7. MongoDB integration

Use MongoDB Atlas.

Create a reusable MongoDB connection helper that works correctly in Vercel serverless functions.

Avoid opening a new database connection for every request when a cached connection can be reused.

Implement API endpoints for:

- Fetch transactions.
- Create transaction.
- Update transaction.
- Delete transaction.
- Fetch dashboard statistics.
- Fetch analytics.
- Extract transaction information using AI.
- Export transactions.

Use proper validation and error handling.

Avoid unnecessary database queries.

The database is the permanent source of truth.

## 8. Access control

This is initially a personal application.

Do not introduce OAuth, complex user management or third-party authentication.

Implement a simple private access mechanism using the configured application password.

Keep the password server-side, and use an appropriate session mechanism for subsequent API requests.

Do not expose MongoDB credentials or AI keys.

Do not allow unauthenticated public database operations.

## 9. PWA and mobile experience

The application must be mobile-first.

Implement:
- PWA manifest.
- App name and icons.
- Installable experience.
- Standalone display mode.
- Service worker.
- Static asset caching.
- Responsive navigation.
- Touch-friendly controls.
- Safe handling of mobile screen dimensions.

Do not cache private transaction API responses in the service worker.

The application should look and feel like a proper mobile application when installed from Chrome.

## 10. Design requirements

Create a polished, modern personal finance interface.

Design direction:
- Dark theme by default.
- Optional light theme.
- Minimal interface.
- Rounded cards.
- Subtle borders.
- Clean typography.
- Attractive charts.
- Consistent spacing.
- Subtle animations.
- Clear empty states.
- No unnecessary decorative elements.

Prioritize the mobile experience.

Avoid generic dashboard templates and excessive cards.

The Add Transaction action must be prominent and accessible.

## 11. Deployment requirements

Prepare the application for Vercel deployment.

Use a single repository.

Keep the structure simple and understandable.

Use Vercel-compatible serverless API functions rather than relying on a permanently running Express process.

Provide:
- Vercel deployment configuration if required.
- Environment variable documentation.
- `.env.example` containing placeholders only.
- `.gitignore`.
- README with concise setup and deployment instructions.

Never include actual API keys, database credentials or passwords in documentation or source control.

## 12. Implementation rules

These rules are extremely important:

1. Do not stop after generating a plan. Implement the application.
2. Do not ask unnecessary questions. Make reasonable decisions.
3. Do not overengineer.
4. Do not add features outside the requested scope.
5. Do not create mock functionality that looks real.
6. Do not hardcode dashboard statistics.
7. Do not leave important buttons non-functional.
8. Do not expose API keys.
9. Do not store transactions only in browser localStorage.
10. Do not introduce unnecessary dependencies.
11. Ensure the app works on an actual Android phone.
12. Prioritize a working MVP over perfect visual polish.

If a feature is taking too long or depends on unavailable services, implement a sensible fallback and continue.

## 13. Testing and verification

Before declaring the application complete:

- Verify the application builds.
- Verify MongoDB connection.
- Test transaction creation.
- Test transaction retrieval.
- Test editing and deletion.
- Test dashboard calculations.
- Test monthly analytics.
- Test AI extraction.
- Test graceful AI failure.
- Test voice recognition where supported.
- Test application installation as a PWA.
- Check mobile responsiveness.
- Check that secrets are not committed.

Do not claim a feature works unless it has actually been tested.

If deployment requires credentials or configuration that you cannot access, tell me precisely what I need to provide.

## 14. Deliverables

At completion, provide:

1. Complete working source code.
2. Application folder structure.
3. `.env.example`.
4. Short README.
5. Exact local run instructions.
6. Exact MongoDB Atlas configuration requirements.
7. Exact Vercel environment variables.
8. Deployment instructions.
9. List of tested features.
10. List of anything still incomplete.

Do not spend time generating lengthy documentation.

## 15. Git instructions

Work in the current repository and preserve existing user work.

Do not overwrite existing files without inspecting them.

Do not push to GitHub or deploy to production without explicit permission.

Suggested commit message:

`feat: build personal voice-enabled expense tracker MVP`

## Final instruction

Start by inspecting the current directory and repository.

Then immediately implement the application.

Your goal is not to demonstrate what could be built.

**Your goal is to deliver an application that I can actually use tomorrow.**