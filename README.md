# DocVault RAG — Chat With Your Documents

A full-stack, multi-tenant Retrieval-Augmented Generation (RAG) web application built from scratch in TypeScript (**Next.js + Tailwind CSS** frontend, **Express** backend, **PostgreSQL + `pgvector`** database, and **Google Gemini** models).

- **Live Deployed App:** https://docvault-rag.vercel.app *(Note: the backend runs on Render's free tier, so the very first request after 15 minutes of inactivity may take ~30 seconds to wake up.)*
- **Demo Video:** https://drive.google.com/drive/folders/1qcpFVwICK1UoGFlPuZ12QBrULOmZYND6
- **AI Setup & Caught Mistakes:** See [`AI_SETUP.md`](./AI_SETUP.md)

---

## How It Solves Each User Requirement

| User Need | Implementation |
| :--- | :--- |
| **"A wrong answer is worse than no answer, and I need to see where each answer came from."** | Two-layer abstention gate: (1) a cosine similarity floor (`0.42`) + keyword check short-circuits before LLM generation if no relevant chunks exist, and (2) strict JSON-grounded generation at `temperature: 0` refuses to answer if evidence is insufficient. Every claim includes clickable inline citations (`[1]`) opening a Source Inspector drawer with document title, active version, page number, chunk type (`text`/`table`), and verbatim excerpt. |
| **"My documents are private."** | HTTP-only JWT cookie authentication (`SameSite=Lax`) proxied on the same origin through Next.js rewrites. Every Express route validates `req.userId` from the verified token, and tenant filtering (`WHERE dc.user_id = $2`) runs **inside** the vector and full-text SQL CTEs—never post-filtered after top-$k$ retrieval. |
| **"I often upload a newer version of a document."** | Supports both explicit **Replace (Upload New Version)** and automatic filename-collision detection. Inside a single PostgreSQL transaction (`BEGIN ... COMMIT`), previous versions are marked `is_active = FALSE` and the new version is inserted with `is_active = TRUE`. Retrieval queries exclusively join `dv.is_active = TRUE`. |
| **"My files are long PDFs full of tables, not neat text."** | PDFs are parsed using Gemini's native multimodal vision (`gemini-3.5-flash-lite`, `temperature: 0`) into page-numbered GitHub-Flavored Markdown tables. A custom structure-aware chunker (`chunker.ts`) isolates Markdown table blocks from prose and repeats table headers on every chunk if a large table must be split by rows. Tables render cleanly in both answers and citations via `remark-gfm`. |
| **"Half my documents were written by other people."** | Prompt-injection defense at two stages: (1) ingestion prompts instruct the transcriber to treat PDF text purely as inert data, and (2) chat prompts wrap retrieved chunks in `<source>` XML boundaries treated strictly as untrusted data. Each document also gets a 2-sentence auto-summary on upload so users can inspect unfamiliar files at a glance. |
| **"When I delete something, I expect it to be gone."** | Uploads are processed in memory (`multer.memoryStorage()`) so no raw files linger on disk. Deleting a document executes a single `DELETE FROM documents WHERE id = $1 AND user_id = $2` backed by `ON DELETE CASCADE` foreign keys, atomically removing the document, all versions, and every vector chunk in PostgreSQL. |

---

## How It Works (Architecture)

```text
Next.js + Tailwind (Vercel)
  │  Same-origin requests (/api/*) via next.config.ts rewrites
  ▼
Express + TypeScript API (Render)
  ├── Auth (/api/auth): bcryptjs + HTTP-only JWT cookies
  ├── Ingestion (/api/documents/upload):
  │     PDF/TXT/MD → Gemini Multimodal Markdown Extractor
  │     → Table-Safe Chunker (header preservation + page numbers)
  │     → gemini-embedding-001 (768 dims, L2-normalized)
  │     → Atomic PostgreSQL transaction (documents + versions + chunks)
  └── Grounded Chat (/api/chat):
        Query → RETRIEVAL_QUERY embedding
        → Postgres Hybrid Search (pgvector cosine + tsvector full-text + RRF)
        → Similarity/Keyword Abstention Gate
        → Prompt-injection-hardened Gemini JSON response + verified citations
  ▼
PostgreSQL + pgvector (Supabase)
  └── Single ACID store: users, documents, document_versions, document_chunks
```

---

## How to Run Locally (One Command)

### Prerequisites
- Node.js 20+
- A PostgreSQL database with the `pgvector` extension (e.g., Supabase or local Postgres)
- A Google Gemini API key

### Setup
1. **Initialize the database schema:** Run `apps/api/schema.sql` against your PostgreSQL database (e.g., via the Supabase SQL Editor).
2. **Configure environment variables:**
   - Copy `apps/api/.env.example` to `apps/api/.env` and fill in `DATABASE_URL`, `JWT_SECRET`, and `GEMINI_API_KEY`.
   - Copy `apps/web/.env.example` to `apps/web/.env.local`.
3. **Install all dependencies and start both servers with one command:**
   ```bash
   npm run install:all
   npm run dev
   ```
4. Open **http://localhost:3000** (Next.js proxies `/api/*` to Express on port `4000`).

---

## Key Decisions & Trade-Offs

1. **Single-store PostgreSQL + `pgvector` instead of a separate vector DB (Pinecone/Qdrant/Chroma):**
   - *Why:* Eliminates distributed sync bugs between relational metadata and vector embeddings. Version swaps, tenant isolation, and cascading hard deletes all execute with PostgreSQL ACID guarantees.
   - *Trade-off:* Scaling past tens of millions of vectors requires dedicated tuning or sharding compared to a managed vector database, which is unnecessary for a v1 product.
2. **Hybrid Search (Vector + `tsvector` with Reciprocal Rank Fusion) over pure vector search:**
   - *Why:* Dense embeddings capture synonyms ("time off" → "PTO") but often miss exact clause numbers, SKUs, or dollar figures inside tables. Combining cosine similarity and Postgres `ts_rank_cd` via RRF (`1 / (60 + rank)`) improves recall on both prose and structured tables.
3. **Multimodal Gemini PDF transcription instead of `pdf-parse`:**
   - *Why:* Naive PDF text extractors flatten multi-column tables into garbled text. Multimodal extraction preserves Markdown tables and handles scanned pages without running a separate Python OCR service.
   - *Trade-off:* Slightly slower ingestion (a few seconds per file) and bounded by LLM context/file limits (capped at 15 MB per file in v1).
4. **Structured JSON answers instead of raw token streaming:**
   - *Why:* Returning `{ answer, usedSourceIds, abstained }` lets the backend deterministically verify citations and guarantee empty citations whenever the model abstains.
   - *Trade-off:* Users wait ~1–2 seconds for the full verified answer instead of seeing tokens stream word by word.
5. **Same-origin Next.js `/api/*` rewrite proxy:**
   - *Why:* Avoids third-party cookie blocking in Safari and Chrome Incognito when deploying the frontend (Vercel) and backend (Render) on separate domains, while keeping `httpOnly` + `SameSite=Lax` cookie security.

---

## What I Chose Not to Build (and Why)

- **Multi-user organizations / shared folders / RBAC:** Early users prioritized strict individual privacy; adding team sharing increases authorization surface area and risk of accidental cross-tenant leakage in v1.
- **Persistent multi-session chat history in the database:** Keeping short-term conversation context in memory lets users ask follow-up questions while keeping deletion semantics clean (no stale quotes surviving inside saved chat logs after a document is deleted).
- **Version rollback / diff UI:** The schema preserves version numbers cleanly, but v1 keeps the UI focused on always answering from the latest active version without clutter.
- **Background job queue (Redis/BullMQ) for huge 200+ page PDFs:** Synchronous ingestion keeps deployment simple (zero extra infrastructure) and handles typical contracts, policies, and reports cleanly within the 15 MB limit.

---

## Biggest Risks in This Product

1. **Complex PDF table layouts:** Merged cells, nested sub-headers, or tables spanning page breaks can still cause occasional mis-alignment during Markdown transcription. Mitigated by showing exact extracted excerpts in the Source Inspector so users can visually verify numbers before acting.
2. **Threshold sensitivity on abstention:** A fixed similarity floor (`0.42`) can occasionally over-abstain on heavily paraphrased queries or pass borderline chunks. Pairing it with keyword search (`tsvector`) and a second LLM-level abstention check reduces both failure modes, though production would benefit from an offline eval benchmark across diverse documents.
3. **Multi-hop questions across many pages:** Retrieving the top 8 chunks works well for targeted lookup and clause verification, but questions like *"List every exception mentioned across all 50 pages"* can miss scattered facts. Solving this robustly requires map-reduce or agentic retrieval loops.
4. **Prompt injection evolution:** XML boundaries and system instructions block standard direct/indirect overrides, but no prompt-only defense is 100% immune to novel adversarial inputs. Because this app executes zero external tools or write actions from chat, the blast radius is strictly limited to text output.
