# CortexRAG — Enterprise Multi-Tenant RAG SaaS

Multi-tenant Retrieval-Augmented Generation (RAG) knowledge workspace built with **Next.js 16**, **Node.js / Express**, **MongoDB Atlas Vector Search**, **MinIO (S3)**, **BullMQ / Redis**, and **Google Gemini**.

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

## Key Engineering Highlights

- **Strict Multi-Tenant Isolation:** JWT-enforced `orgId` pre-filtering in MongoDB `$vectorSearch` and namespaced MinIO S3 object keys (`{orgId}/{timestamp}-{file}`).
- **Direct-to-S3 Pre-Signed Uploads:** Zero-bottleneck PDF uploads directly to MinIO with BullMQ background chunking (`800` chars / `150` overlap) and batch embedding (`gemini-embedding-001`).
- **Redis Rate Limiting & Semantic Caching:** Sliding-window per-tenant rate limiting (`20 req/min`) via Redis sorted sets and cosine-similarity query caching (`>= 0.94`).
- **Verifiable Citations & Document Scoping:** Real-time SSE streaming (`gemini-3.5-flash-lite`) with inline `[Source N]` citations, similarity scores, and single-PDF filtering.

## Quick Start

1. Start infrastructure: `docker compose up -d`
2. Start API & Worker: `cd apps/api && cp .env.example .env && pnpm install && pnpm dev` (and `pnpm worker` in a second terminal)
3. Start Frontend: `cd apps/web && pnpm install && pnpm dev` then open `http://localhost:3000`
