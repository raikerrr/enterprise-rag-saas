# CortexRAG — Enterprise Multi-Tenant RAG SaaS

A production-grade, multi-tenant Retrieval-Augmented Generation (RAG) knowledge workspace built with **Next.js 16**, **Node.js / Express**, **MongoDB Atlas Vector Search**, **MinIO (S3)**, **BullMQ / Redis**, and **Google Gemini**.

Organizations can create isolated workspaces, upload proprietary PDFs directly to S3-compatible object storage via pre-signed URLs, asynchronously parse and embed document chunks, scope queries to the full workspace or a single PDF, and inspect verifiable inline citations across persistent chat sessions.

---

## System Architecture

```mermaid
flowchart TD
    Client[Next.js 16 Frontend] -->|1. Presigned URL & Chat| API[Express API - JWT & Tenant RBAC]
    Client -->|2. Direct S3 PUT| MinIO[MinIO S3 Object Storage]
    API -->|3. Enqueue Job| Redis[Redis - BullMQ, Rate Limit & Semantic Cache]
    Redis -->|4. Async PDF Job| Worker[BullMQ Ingestion Worker]
    Worker -->|5. Fetch PDF| MinIO
    Worker -->|6. Batch Embed 768-dim| Gemini[Google Gemini API]
    Worker -->|7. Store Vectors| Mongo[MongoDB Atlas Vector Search]
    API -->|8. Filtered Vector Search| Mongo
    API -->|9. Stream Grounded Answer| Gemini
```

---

## Key Engineering Features

- **Strict Multi-Tenant Isolation:** Every organization receives a unique `orgId` embedded in signed JWTs. Object storage keys are namespaced (`{orgId}/{timestamp}-{file}`), and MongoDB `$vectorSearch` enforces index-level pre-filtering on `orgId` across 768-dimensional normalized embeddings.
- **Direct-to-S3 Pre-Signed Uploads:** Clients stream PDFs directly to MinIO using short-lived AWS S3 pre-signed `PUT` URLs (`s3PublicClient`), keeping binary file I/O off the Node.js event loop.
- **Asynchronous BullMQ Ingestion Pipeline:** Redis-backed workers process uploaded PDFs out-of-band with exponential backoff retries, overlapping text chunking (`800` chars / `150` overlap), and batch vector generation via `gemini-embedding-001`.
- **Single-Document Search Scoping:** Users can query across their entire organization knowledge base or scope `$vectorSearch` (`filter: { orgId, documentId }`) to a single selected PDF in real time.
- **Cascading Document Deletion:** Deleting a document removes its binary object from MinIO S3, purges all associated vector chunks in MongoDB, removes the document record, and invalidates tenant semantic cache keys in Redis.
- **Redis Sliding-Window Rate Limiting & Semantic Caching:** Uses Redis sorted sets (`ZREMRANGEBYSCORE` / `ZADD`) for per-tenant rate limiting (`20 req/min`) and caches normalized query embeddings (`cosine >= 0.94`) per tenant/document scope.
- **Executive Markdown Streaming & Verifiable Citations:** Streams responses over SSE (`gemini-3.5-flash-lite`) rendered with GitHub-Flavored Markdown tables, clickable inline `[Source N]` badges, similarity scores, latency/cache telemetry (`X-Cache`), and an interactive citation passage drawer.
- **Persistent Chat Session History:** Stores conversation threads and retrieved citations in MongoDB (`ChatMessage`), enabling users to browse, reload, or delete past sessions from the workspace header.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Next.js 16 (App Router), React, TypeScript, Tailwind CSS, Vercel AI SDK (`@ai-sdk/react`), `react-markdown`, `remark-gfm`, Lucide Icons |
| **Backend API** | Node.js, Express, TypeScript, Zod, JWT (`jsonwebtoken`), `bcryptjs` |
| **AI & Vector Search** | Google Gemini (`gemini-3.5-flash-lite`, `gemini-embedding-001`), MongoDB Atlas Local (`$vectorSearch`) |
| **Storage & Caching** | MinIO (`cgr.dev/chainguard/minio`), Redis (`ioredis`), BullMQ |
| **Containerization** | Multi-stage `node:22-alpine` Dockerfiles (`apps/api`, `apps/web`) & Docker Compose |

---

## Core API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` & `/login` | Create organization workspace or authenticate tenant user (JWT) |
| `POST` | `/api/v1/documents/presign` | Generate scoped S3 pre-signed `PUT` URL for direct PDF upload |
| `POST` | `/api/v1/documents/:id/ingest` | Enqueue asynchronous BullMQ PDF chunking and embedding job |
| `DELETE` | `/api/v1/documents/:id` | Cascading delete across MinIO S3, MongoDB vectors, and Redis cache |
| `POST` | `/api/v1/chat` | Rate-limited, semantically cached RAG query with SSE streaming & `X-Citations` |
| `GET` | `/api/v1/chat/sessions` | List recent chat threads for the authenticated workspace user |
| `GET` | `/api/v1/chat/history/:sessionId` | Restore full message and citation history for a saved session |

---

## Quick Start

### Prerequisites
- Docker Desktop (with Compose v2)
- Node.js 22+ and `pnpm` (for local hybrid development)
- A Google AI Studio API key (`GEMINI_API_KEY`)

### Option A: One-Command Full-Stack Docker Deployment
1. Configure environment variables:
   ```bash
   cp apps/api/.env.example apps/api/.env
   # Add your GEMINI_API_KEY and a strong JWT_SECRET inside apps/api/.env
   ```
2. Build and launch all 6 services (`rag-mongo`, `rag-redis`, `rag-minio`, `rag-api`, `rag-worker`, `rag-web`):
   ```bash
   docker compose up -d --build
   ```
3. Open **`http://localhost:3000`** in your browser.

### Option B: Hybrid Local Development (Hot-Reload)
1. Start infrastructure containers (`mongodb`, `redis`, `minio`):
   ```bash
   docker compose up -d rag-mongo rag-redis rag-minio
   ```
2. Start the Express API server (`Terminal 1`):
   ```bash
   cd apps/api && cp .env.example .env && pnpm install && pnpm dev
   ```
3. Start the BullMQ ingestion worker (`Terminal 2`):
   ```bash
   cd apps/api && pnpm worker
   ```
4. Start the Next.js frontend (`Terminal 3`):
   ```bash
   cd apps/web && pnpm install && pnpm dev
   ```
5. Open **`http://localhost:3000`** in your browser.
