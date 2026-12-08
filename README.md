<div align="center">

# CortexRAG
### Multi-Tenant Enterprise Knowledge Assistant & Grounded RAG Platform

[![Live App](https://img.shields.io/badge/Live_Demo-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://enterprise-rag-saas.vercel.app)
[![Backend API](https://img.shields.io/badge/API_Status-Render_US--West-46E3B7?style=for-the-badge&logo=render&logoColor=000000)](https://cortexrag-api-us.onrender.com/api/v1)
[![License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)](https://github.com/raikerrr/enterprise-rag-saas)

[![Next.js](https://img.shields.io/badge/Next.js-App_Router-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-Express-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![MongoDB Atlas](https://img.shields.io/badge/MongoDB_Atlas-Vector_Search-47A248?style=flat-square&logo=mongodb&logoColor=white)](https://www.mongodb.com/atlas)
[![Redis](https://img.shields.io/badge/Upstash_Redis-BullMQ_%26_Cache-DC382D?style=flat-square&logo=redis&logoColor=white)](https://redis.io/)
[![Gemini AI](https://img.shields.io/badge/Google_Gemini-768d_Embeddings-8E75B2?style=flat-square&logo=googlegemini&logoColor=white)](https://ai.google.dev/)

<p align="center">
  <strong>Ingest private PDFs • Enforce strict <code>orgId</code> tenant isolation • Stream source-cited answers in real time</strong>
</p>

[Live Application](https://enterprise-rag-saas.vercel.app) · [System Architecture](#-system-architecture) · [Local 4-Terminal Setup](#-local-development-4-terminal-setup) · [Interview Deep-Dive](#-architecture--interview-walkthrough)

</div>

---

## Overview

**CortexRAG** is a production-deployed, multi-tenant Retrieval-Augmented Generation (RAG) SaaS application engineered to solve real enterprise knowledge-retrieval constraints: **tenant data isolation**, **non-blocking document ingestion**, **sub-second semantic caching**, and **verifiable `[Source N]` citations**.

> **Live Deployment Links**
> - **Web Workspace:** https://enterprise-rag-saas.vercel.app
> - **REST & Streaming API (US-West):** https://cortexrag-api-us.onrender.com/api/v1
> - **GitHub Repository:** https://github.com/raikerrr/enterprise-rag-saas

---

## Core Capabilities

| Capability | Engineering Implementation |
| :--- | :--- |
| **Strict Tenant Isolation** | Every workspace operates inside an isolated `orgId` boundary enforced across JWT middleware, S3 key prefixes, Redis cache namespaces (`semcache:${orgId}`), and MongoDB `$vectorSearch` pre-filters. |
| **Async PDF Ingestion** | Uploads stream to S3-compatible object storage (`Supabase Storage` / `MinIO`) and enqueue background jobs in **BullMQ**, decoupling PDF parsing and embedding latency from HTTP responses. |
| **768-Dim Vector Search** | Generates L2-normalized embeddings via `gemini-embedding-001` (`RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`) and retrieves top-k chunks (`score >= 0.50`) using cosine similarity. |
| **Semantic Response Cache** | Caches first-turn query vectors and grounded answers in Redis (`1h` TTL) using dot-product similarity (`>= 0.94`), automatically invalidating entries when an org indexed document count changes. |
| **Streaming + Citations** | Streams tokens over Server-Sent Events (SSE) via the Vercel AI SDK (`createUIMessageStream`) with inline `[Source N]` badges and expandable document chunk previews. |

---

## System Architecture

### 1. Asynchronous Ingestion Pipeline
```text
Client (Next.js)
  |  POST /api/v1/documents/upload (JWT + multipart PDF)
  v
Express API (Node.js / TypeScript)
  |-- S3 Object Storage (Supabase Storage / Local MinIO)
  |-- MongoDB (knowledgedocuments: status = "pending")
  +-- BullMQ Queue ("ingestion-queue" on Redis)
        |
        v
BullMQ Ingestion Worker
  |-- Downloads PDF from S3 & extracts text (pdf-parse)
  |-- Splits into 800-char chunks (150-char overlap)
  |-- Embeds each chunk via gemini-embedding-001 (768-dim, L2-normalized)
  +-- Bulk inserts into rag_saas.documentchunks & sets status = "indexed"
```

### 2. Low-Latency Query & Semantic Cache Pipeline
```text
Client (Next.js)
  |  POST /api/v1/chat (JWT + sessionId + messages)
  v
Express API
  |-- Embeds query via gemini-embedding-001 (768-dim, L2-normalized)
  |-- Checks Redis Semantic Cache (semcache:${orgId}, dotProduct >= 0.94, matching docCount)
  |     |-- HIT  --> Streams cached answer + X-Citations header immediately
  |     +-- MISS --> MongoDB $vectorSearch on rag_saas.documentchunks (filter: orgId)
  |                    +--> Streams grounded Gemini response + [Source N] citations & updates cache
  v
MongoDB (chatmessages: persists user & assistant turns)
```

---

## Tech Stack

| Layer | Technologies | Responsibility |
| :--- | :--- | :--- |
| **Frontend** | `Next.js` · `TypeScript` · `Tailwind CSS` · `Vercel AI SDK` | Authentication workspace, PDF uploader, real-time SSE chat, citation drawer |
| **Backend API** | `Node.js` · `Express` · `TypeScript` · `Zod` | REST routes, JWT RBAC (`owner` / `admin` / `member`), Redis rate limiting |
| **Job Queue** | `BullMQ` · `ioredis` · `pdf-parse` | Reliable background PDF parsing, overlapping chunking, and batch embedding |
| **Vector DB** | `MongoDB Atlas (rag_saas)` · `Mongoose` | Multi-tenant document/chat collections & 768-dim cosine `$vectorSearch` |
| **Cache & Broker** | `Upstash Redis (TLS)` / `Docker Redis` | BullMQ queue transport, sliding-window rate limits, semantic response cache |
| **Object Storage** | `Supabase Storage (S3)` / `MinIO` | Tenant-isolated binary PDF storage |
| **AI Models** | `Google GenAI SDK` (`gemini-embedding-001`, `Gemini Flash`) | 768-dim document/query embeddings & strict source-grounded synthesis |
| **Cloud Infra** | `Vercel` · `Render (Oregon, US-West Docker)` | Edge frontend hosting & containerized API/worker deployment |

---

## Database & Vector Index Schema

### MongoDB Collections (`rag_saas`)
- **`organizations`** — Tenant workspace records and subscription plans (`free` | `pro` | `enterprise`).
- **`users`** — Hashed credentials, workspace roles, and `orgId` references.
- **`knowledgedocuments`** — File metadata, S3 keys, lifecycle states (`pending` -> `processing` -> `indexed` | `failed`), and `chunkCount`.
- **`documentchunks`** — Text chunks (`chunkIndex`, `content`) paired with `768`-dimension L2-normalized `embedding` vectors and indexed `orgId`.
- **`chatmessages`** — Persistent multi-turn conversation logs (`sessionId`, `role`, `content`, `citations`).

### Atlas Vector Search Index (`vector_index` on `rag_saas.documentchunks`)
```json
{
  "fields": [
    {
      "type": "vector",
      "path": "embedding",
      "numDimensions": 768,
      "similarity": "cosine"
    },
    {
      "type": "filter",
      "path": "orgId"
    }
  ]
}
```

---

## Local Development (4-Terminal Setup)

### 1. Clone & Install
```bash
git clone [https://github.com/raikerrr/enterprise-rag-saas.git](https://github.com/raikerrr/enterprise-rag-saas.git)
cd enterprise-rag-saas
npm install
```

### 2. Configure Environment Files
Create **`apps/api/.env`**:
```env
PORT=4000
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/rag_saas?retryWrites=true&w=majority
JWT_SECRET=your-strong-jwt-secret
GEMINI_API_KEY=your-gemini-api-key
CLIENT_URL=http://localhost:3000

# Redis (Local Docker or Upstash TLS)
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
REDIS_PASSWORD=
REDIS_TLS=false

# S3 Storage (Local MinIO or Supabase S3)
MINIO_ENDPOINT=[http://127.0.0.1:9000](http://127.0.0.1:9000)
MINIO_REGION=us-east-1
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=minioadmin
MINIO_BUCKET=rag-documents
```

Create **`apps/web/.env.local`**:
```env
NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1
```

### 3. Start All 4 Services
```bash
# Terminal 1 — Local Redis & MinIO containers
docker compose up

# Terminal 2 — Express REST & Streaming API (http://localhost:4000)
npm --prefix apps/api run dev

# Terminal 3 — BullMQ PDF Ingestion Worker
npm --prefix apps/api run worker

# Terminal 4 — Next.js Frontend (http://localhost:3000)
npm --prefix apps/web run dev
```

---

## Architecture & Interview Walkthrough

<details>
<summary><strong>Click to expand: 60-Second Pitch & Production Engineering Decisions</strong></summary>
<br>

### Elevator Pitch
> *"CortexRAG is a multi-tenant enterprise RAG SaaS deployed on Vercel and Render. Instead of blocking HTTP requests during heavy PDF processing, uploads stream to S3 storage and enqueue an asynchronous BullMQ job on Redis. A background worker extracts text, creates overlapping chunks, generates 768-dimensional L2-normalized Gemini embeddings, and writes them to MongoDB Atlas.*
>
> *At query time, the API embeds the user question and checks a tenant-scoped semantic cache in Redis (`semcache:${orgId}`) using vector dot-product similarity (`>= 0.94`), keyed to the organization indexed document count so new uploads invalidate stale answers immediately. On a cache miss, MongoDB `$vectorSearch` retrieves top-k chunks pre-filtered by `orgId` and streams a strictly grounded response with `[Source N]` citations over SSE."*

### Key Design Trade-Offs & Production Fixes
1. **Pre-Filtered `$vectorSearch` over Application Post-Filtering:** Indexing `orgId` as a `filter` field inside Atlas `vector_index` prevents cross-tenant data leakage while avoiding top-k recall degradation when large tenants share a cluster with smaller tenants.
2. **L2 Vector Normalization at Write & Query Time:** Normalizing 768-dim embeddings upon ingestion and query embedding allows Redis to compute exact cosine similarity via a lightweight dot product (`>= 0.94`) without extra magnitude calculations.
3. **Cloud Production Hardening:**
   - **US-West Region Routing:** Deployed the Docker backend to **Render Oregon (US-West)** to ensure low-latency, regionally supported access to Google Gemini embedding and generation endpoints.
   - **Database Namespace Alignment:** Explicitly scoped `MONGODB_URI` to `/rag_saas` so Mongoose chunk writes and Atlas `$vectorSearch` index queries resolve against the exact same database collection.

</details>

---

<div align="center">
  <sub>Built by <a href="https://github.com/raikerrr">Shashank N Raiker</a> • Deployed on Vercel & Render</sub>
</div>
