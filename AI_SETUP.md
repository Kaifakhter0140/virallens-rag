# AI Setup, Workflow Rules & Caught Mistakes

## Tools Used
- **Google Gemini** (used as an interactive engineering collaborator for architecture design, incremental step-by-step TypeScript implementation, SQL schema design, and debugging).

---

## Project Rules & Guardrails Used (Equivalent to `CLAUDE.md`)

Throughout development, every prompt and generated file was constrained to the following architectural rules:

1. **Strict TypeScript Monorepo:** Next.js (App Router) + Tailwind CSS in `apps/web`, Express + TypeScript in `apps/api`. Zero ready-made RAG templates or chat-with-docs boilerplates.
2. **Single Source of Truth:** All users, documents, versions, and `pgvector` embeddings live in one PostgreSQL database (`schema.sql`) to guarantee ACID versioning and cascading hard deletes.
3. **SQL-Level Tenant Isolation:** Never trust client-supplied `userId`. Always derive `req.userId` from verified HTTP-only JWT cookies and apply `WHERE user_id = \$2 AND dv.is_active = TRUE` **inside** vector and full-text CTEs—never post-filter results in JavaScript.
4. **Table-Preserving Ingestion:** Never use naive raw-text PDF dumpers (`pdf-parse`) that scramble tables. Extract page-numbered Markdown tables and repeat table headers when chunking large tables.
5. **Defense Against Hallucination & Prompt Injection:** Enforce a relevance floor before LLM generation, wrap retrieved excerpts in `<source>` XML tags treated strictly as untrusted data, require inline `[N]` citations, and return structured JSON with an explicit `abstained` boolean.
6. **Incremental Verification:** Type-check (`npx tsc --noEmit`) and commit after every milestone; verify all 6 user scenarios end-to-end before shipping.

### Key Prompting Pattern Used
- Started by mapping each of the 6 early-user quotes in the brief to concrete database constraints, API contracts, and adversarial test cases before writing any code.
- Built vertically in small, testable layers: (1) DB schema + health check + auth → (2) multimodal PDF parser + table-safe chunker → (3) atomic upload/versioning/delete → (4) hybrid RRF retrieval + abstention + citations → (5) Next.js UI → (6) 6-scenario QA + production deployment.

---

## Real Places Where the AI Was Wrong — and How I Caught Them

### 1. Removed TypeScript 7 Compiler Option (`moduleResolution: "node"`)
- **What the AI generated:** When scaffolding `apps/api/tsconfig.json`, the AI wrote `"moduleResolution": "node"` and omitted explicit `"types"` entries.
- **How I caught it:** Running `npx tsc --noEmit` locally immediately failed with:
  `tsconfig.json:5:25 - error TS5108: Option 'moduleResolution=node10' has been removed.`
  Because `npm install` pulled TypeScript 7, legacy `node10` resolution is no longer supported.
- **How I fixed it:** Updated `apps/api/tsconfig.json` to `"moduleResolution": "bundler"` with explicit `"types": ["node", "multer"]`, then re-ran `npx tsc --noEmit` until it passed with 0 errors.

### 2. Cross-Origin Auth Cookies Across Vercel & Render
- **What the AI initially wrote:** The initial Express auth route set cookies directly from Render (`sameSite: "none"`) and called `NEXT_PUBLIC_API_URL` directly from the browser.
- **How I caught it:** While preparing to deploy on separate domains (`vercel.app` + `onrender.com`) and testing multi-tenant isolation in Incognito mode, modern browsers block third-party cross-site cookies—which would break login for reviewers testing in Incognito/Safari.
- **How I fixed it:** Configured `apps/web/next.config.ts` to proxy `/api/*` to `BACKEND_URL` via Next.js `rewrites()`, pointed the frontend client to same-origin `/api/*`, and tightened cookies to `sameSite: "lax"`.

### 3. Unstyled Production Deployment (Missing Tailwind v4 PostCSS Config)
- **What happened:** After deploying to Vercel, the frontend rendered raw unstyled HTML because `apps/web/postcss.config.mjs` was missing in the repository.
- **How I caught it:** Visual inspection on the live Vercel URL and checking `apps/web/` confirmed `postcss.config.mjs` did not exist, so Next.js skipped compiling Tailwind v4 utility classes.
- **How I fixed it:** Added `apps/web/postcss.config.mjs` with `"@tailwindcss/postcss"`, verified a clean local `npm run build`, pushed to GitHub, and confirmed full dark-mode styling on Vercel.
