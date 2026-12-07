# CortexRAG — Enterprise Multi-Tenant RAG SaaS

Production-grade multi-tenant Retrieval-Augmented Generation (RAG) workspace built with **Next.js 16**, **Node.js / Express**, **MongoDB Atlas Vector Search**, **MinIO (S3)**, **BullMQ / Redis**, and **Google Gemini**.

## System Architecture

```mermaid
flowchart TD
    Client["Next.js 16 Frontend"] --> API["Express API (JWT + Tenant RBAC)"]
    Client -- "Direct S3 PUT" --> MinIO["MinIO Object Storage"]
    API -- "Enqueue" --> Redis["Redis (BullMQ + Rate Limit + Semantic Cache)"]
    Redis --> Worker["BullMQ Ingestion Worker"]
    Worker --> Mongo["MongoDB Atlas Vector Search (768-dim)"]
    API -- "$vectorSearch (orgId filter)" --> Mongo
    API -- "Stream + X-Citations" --> Gemini["Google Gemini API"]
```

## Key Features
- **Multi-Tenant Isolation:** JWT-enforced `orgId` pre-filtering in MongoDB `$vectorSearch` and namespaced MinIO S3 object keys.
- **Direct-to-S3 Pre-Signed Uploads:** Zero-bottleneck PDF uploads directly to MinIO with BullMQ background chunking and batch embedding (`gemini-embedding-001`).
- **Redis Rate Limiting & Semantic Caching:** Sliding-window per-tenant rate limiting (`20 req/min`) and cosine-similarity query caching (`>= 0.94`).
- **Verifiable Citations & Document Scoping:** Real-time SSE streaming (`gemini-3.5-flash-lite`) with inline `[Source N]` citations, similarity scores, and single-PDF filtering.

## Quick Start
1. `docker compose up -d`
2. `cd apps/api && cp .env.example .env && pnpm install && pnpm dev` (and `pnpm worker` in a second terminal)
3. `cd apps/web && pnpm install && pnpm dev` -> open `http://localhost:3000`
