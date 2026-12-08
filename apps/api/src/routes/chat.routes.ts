import { Router } from 'express';
import mongoose from 'mongoose';
import { GoogleGenAI } from '@google/genai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { streamText, createUIMessageStream, pipeUIMessageStreamToResponse, convertToModelMessages, UIMessage } from 'ai';
import { z } from 'zod';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { tenantRateLimit } from '../middleware/rateLimit.js';
import { DocumentChunk } from '../models/Chunk.js';
import { KnowledgeDocument } from '../models/Document.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { redis } from '../config/redis.js';
import { env } from '../config/env.js';

const router = Router();

const genai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
const googleProvider = createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY });

function normalizeVector(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((sum, val) => sum + val * val, 0));
  return norm === 0 ? vec : vec.map((val) => val / norm);
}

function dotProduct(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function extractTextFromUIMessage(msg: any): string {
  if (typeof msg?.content === 'string') return msg.content;
  if (Array.isArray(msg?.parts)) {
    return msg.parts
      .filter((p: any) => p.type === 'text' && typeof p.text === 'string')
      .map((p: any) => p.text)
      .join('');
  }
  return '';
}

interface CacheEntry {
  queryVector: number[];
  answer: string;
  citations: any[];
  docCount: number;
}

const chatSchema = z.object({
  sessionId: z.string().min(1).default('default-session'),
  messages: z.array(z.any()).min(1),
});

router.post('/', requireAuth, tenantRateLimit(20, 60), async (req: AuthRequest, res) => {
  try {
    const { sessionId, messages } = chatSchema.parse(req.body);
    const orgId = req.user!.orgId;
    const userId = req.user!.userId;

    const latestRaw = messages[messages.length - 1];
    const latestUserMessage = extractTextFromUIMessage(latestRaw);

    if (!latestUserMessage.trim()) {
      res.status(400).json({ error: 'Empty user message' });
      return;
    }

    // 1. Embed user query (768-dim normalized)
    const embedRes = await genai.models.embedContent({
      model: 'gemini-embedding-001',
      contents: latestUserMessage,
      config: {
        taskType: 'RETRIEVAL_QUERY',
        outputDimensionality: 768,
      },
    });

    const rawVector = embedRes.embeddings?.[0]?.values;
    if (!rawVector) {
      res.status(500).json({ error: 'Failed to embed query' });
      return;
    }
    const queryVector = normalizeVector(rawVector);

    // 2. Check Tenant-Scoped Semantic Cache (only for standalone/first-turn or high-similarity queries)
    const indexedDocCount = await KnowledgeDocument.countDocuments({ orgId, status: 'indexed' });
    const cacheKey = `semcache:${orgId}`;

    if (messages.length === 1) {
      const cachedRaw = await redis.lrange(cacheKey, 0, 29);
      for (const item of cachedRaw) {
        const entry: CacheEntry = JSON.parse(item);
        if (entry.docCount === indexedDocCount && dotProduct(queryVector, entry.queryVector) >= 0.94) {
          console.log(`? Semantic Cache HIT for org ${orgId}`);

          await ChatMessage.create({ orgId, userId, sessionId, role: 'user', content: latestUserMessage, citations: [] });
          await ChatMessage.create({ orgId, userId, sessionId, role: 'assistant', content: entry.answer, citations: entry.citations });

          res.setHeader('X-Cache', 'HIT');
          res.setHeader('X-Citations', encodeURIComponent(JSON.stringify(entry.citations)));
          res.setHeader('Access-Control-Expose-Headers', 'X-Citations, X-Cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');

          // Stream cached response in AI SDK UIMessage format so frontend works seamlessly
          const stream = createUIMessageStream({
            execute: ({ writer }) => {
              const id = `cached-${Date.now()}`;
              writer.write({ type: 'text-start', id });
              writer.write({ type: 'text-delta', id, delta: entry.answer });
              writer.write({ type: 'text-end', id });
            },
          });
          pipeUIMessageStreamToResponse({ response: res, stream });
          return;
        }
      }
    }

    // 3. Cache MISS -> Multi-tenant MongoDB $vectorSearch
    const results = await DocumentChunk.aggregate([
      {
        $vectorSearch: {
          index: 'vector_index',
          path: 'embedding',
          queryVector,
          numCandidates: 50,
          limit: 5,
          filter: {
            orgId: new mongoose.Types.ObjectId(orgId),
          },
        },
      },
      {
        $project: {
          _id: 1,
          documentId: 1,
          fileName: 1,
          chunkIndex: 1,
          content: 1,
          score: { $meta: 'vectorSearchScore' },
        },
      },
    ]);

    const relevantChunks = results.filter((r) => r.score >= 0.50);

    const citations = relevantChunks.map((chunk) => ({
      documentId: chunk.documentId.toString(),
      fileName: chunk.fileName,
      chunkIndex: chunk.chunkIndex,
      snippet: chunk.content.slice(0, 180) + '...',
      score: Number(chunk.score.toFixed(3)),
    }));

    const contextBlock =
      relevantChunks.length > 0
        ? relevantChunks
            .map(
              (c, idx) =>
                `[Source ${idx + 1}: ${c.fileName} (Chunk #${c.chunkIndex})]\n${c.content}`
            )
            .join('\n\n---\n\n')
        : 'NO RELEVANT DOCUMENTS FOUND.';

    await ChatMessage.create({
      orgId,
      userId,
      sessionId,
      role: 'user',
      content: latestUserMessage,
      citations: [],
    });

    res.setHeader('X-Cache', 'MISS');
    res.setHeader('X-Citations', encodeURIComponent(JSON.stringify(citations)));
    res.setHeader('Access-Control-Expose-Headers', 'X-Citations, X-Cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');

    const modelMessages = await convertToModelMessages(messages as UIMessage[]);

    // 4. Stream grounded answer from Gemini 3.5 Flash Lite
    const result = streamText({
      model: googleProvider('gemini-3.5-flash-lite'),
      system: `You are an Enterprise AI Knowledge Assistant. Answer the user's question STRICTLY using the provided context sources below.
Rules:
1. Cite sources inline like [Source 1] or [Source 2] whenever you state a fact from the context.
2. If the context says "NO RELEVANT DOCUMENTS FOUND." or does not contain the answer, respond: "I don't have enough information in your uploaded documents to answer that."
3. Never invent facts outside the context.

CONTEXT:
${contextBlock}`,
      messages: modelMessages,
      onError: ({ error }) => {
        console.error('? Gemini streamText error:', error);
      },
      onFinish: async ({ text }) => {
        await ChatMessage.create({
          orgId,
          userId,
          sessionId,
          role: 'assistant',
          content: text,
          citations,
        });

        // Save to Redis semantic cache (TTL 1 hour, keep last 30 queries per org)
        if (messages.length === 1 && text.trim()) {
          const entry: CacheEntry = {
            queryVector,
            answer: text,
            citations,
            docCount: indexedDocCount,
          };
          await redis.lpush(cacheKey, JSON.stringify(entry));
          await redis.ltrim(cacheKey, 0, 29);
          await redis.expire(cacheKey, 3600);
        }
      },
    });

    result.pipeUIMessageStreamToResponse(res);
  } catch (err: any) {
    console.error('? Chat route error:', err?.message || err);
    if (!res.headersSent) {
      res.status(400).json({ error: err.message || 'Chat request failed' });
    }
  }
});

router.get('/history/:sessionId', requireAuth, async (req: AuthRequest, res) => {
  const history = await ChatMessage.find({
    orgId: req.user!.orgId,
    sessionId: req.params.sessionId,
  }).sort({ createdAt: 1 });
  res.json({ messages: history });
});

router.get('/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const orgId = new mongoose.Types.ObjectId(req.user!.orgId);
    const sessions = await ChatMessage.aggregate([
      { $match: { orgId } },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: '$sessionId',
          title: { $first: '$content' },
          updatedAt: { $last: '$createdAt' },
          messageCount: { $sum: 1 },
        },
      },
      { $sort: { updatedAt: -1 } },
      {
        $project: {
          _id: 0,
          sessionId: 'import { Router } from 'express';
import mongoose from 'mongoose';
import { GoogleGenAI } from '@google/genai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { streamText, createUIMessageStream, pipeUIMessageStreamToResponse, convertToModelMessages, UIMessage } from 'ai';
import { z } from 'zod';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { tenantRateLimit } from '../middleware/rateLimit.js';
import { DocumentChunk } from '../models/Chunk.js';
import { KnowledgeDocument } from '../models/Document.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { redis } from '../config/redis.js';
import { env } from '../config/env.js';

const router = Router();

const genai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
const googleProvider = createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY });

function normalizeVector(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((sum, val) => sum + val * val, 0));
  return norm === 0 ? vec : vec.map((val) => val / norm);
}

function dotProduct(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function extractTextFromUIMessage(msg: any): string {
  if (typeof msg?.content === 'string') return msg.content;
  if (Array.isArray(msg?.parts)) {
    return msg.parts
      .filter((p: any) => p.type === 'text' && typeof p.text === 'string')
      .map((p: any) => p.text)
      .join('');
  }
  return '';
}

interface CacheEntry {
  queryVector: number[];
  answer: string;
  citations: any[];
  docCount: number;
}

const chatSchema = z.object({
  sessionId: z.string().min(1).default('default-session'),
  messages: z.array(z.any()).min(1),
});

router.post('/', requireAuth, tenantRateLimit(20, 60), async (req: AuthRequest, res) => {
  try {
    const { sessionId, messages } = chatSchema.parse(req.body);
    const orgId = req.user!.orgId;
    const userId = req.user!.userId;

    const latestRaw = messages[messages.length - 1];
    const latestUserMessage = extractTextFromUIMessage(latestRaw);

    if (!latestUserMessage.trim()) {
      res.status(400).json({ error: 'Empty user message' });
      return;
    }

    // 1. Embed user query (768-dim normalized)
    const embedRes = await genai.models.embedContent({
      model: 'gemini-embedding-001',
      contents: latestUserMessage,
      config: {
        taskType: 'RETRIEVAL_QUERY',
        outputDimensionality: 768,
      },
    });

    const rawVector = embedRes.embeddings?.[0]?.values;
    if (!rawVector) {
      res.status(500).json({ error: 'Failed to embed query' });
      return;
    }
    const queryVector = normalizeVector(rawVector);

    // 2. Check Tenant-Scoped Semantic Cache (only for standalone/first-turn or high-similarity queries)
    const indexedDocCount = await KnowledgeDocument.countDocuments({ orgId, status: 'indexed' });
    const cacheKey = `semcache:${orgId}`;

    if (messages.length === 1) {
      const cachedRaw = await redis.lrange(cacheKey, 0, 29);
      for (const item of cachedRaw) {
        const entry: CacheEntry = JSON.parse(item);
        if (entry.docCount === indexedDocCount && dotProduct(queryVector, entry.queryVector) >= 0.94) {
          console.log(`? Semantic Cache HIT for org ${orgId}`);

          await ChatMessage.create({ orgId, userId, sessionId, role: 'user', content: latestUserMessage, citations: [] });
          await ChatMessage.create({ orgId, userId, sessionId, role: 'assistant', content: entry.answer, citations: entry.citations });

          res.setHeader('X-Cache', 'HIT');
          res.setHeader('X-Citations', encodeURIComponent(JSON.stringify(entry.citations)));
          res.setHeader('Access-Control-Expose-Headers', 'X-Citations, X-Cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');

          // Stream cached response in AI SDK UIMessage format so frontend works seamlessly
          const stream = createUIMessageStream({
            execute: ({ writer }) => {
              const id = `cached-${Date.now()}`;
              writer.write({ type: 'text-start', id });
              writer.write({ type: 'text-delta', id, delta: entry.answer });
              writer.write({ type: 'text-end', id });
            },
          });
          pipeUIMessageStreamToResponse({ response: res, stream });
          return;
        }
      }
    }

    // 3. Cache MISS -> Multi-tenant MongoDB $vectorSearch
    const results = await DocumentChunk.aggregate([
      {
        $vectorSearch: {
          index: 'vector_index',
          path: 'embedding',
          queryVector,
          numCandidates: 50,
          limit: 5,
          filter: {
            orgId: new mongoose.Types.ObjectId(orgId),
          },
        },
      },
      {
        $project: {
          _id: 1,
          documentId: 1,
          fileName: 1,
          chunkIndex: 1,
          content: 1,
          score: { $meta: 'vectorSearchScore' },
        },
      },
    ]);

    const relevantChunks = results.filter((r) => r.score >= 0.50);

    const citations = relevantChunks.map((chunk) => ({
      documentId: chunk.documentId.toString(),
      fileName: chunk.fileName,
      chunkIndex: chunk.chunkIndex,
      snippet: chunk.content.slice(0, 180) + '...',
      score: Number(chunk.score.toFixed(3)),
    }));

    const contextBlock =
      relevantChunks.length > 0
        ? relevantChunks
            .map(
              (c, idx) =>
                `[Source ${idx + 1}: ${c.fileName} (Chunk #${c.chunkIndex})]\n${c.content}`
            )
            .join('\n\n---\n\n')
        : 'NO RELEVANT DOCUMENTS FOUND.';

    await ChatMessage.create({
      orgId,
      userId,
      sessionId,
      role: 'user',
      content: latestUserMessage,
      citations: [],
    });

    res.setHeader('X-Cache', 'MISS');
    res.setHeader('X-Citations', encodeURIComponent(JSON.stringify(citations)));
    res.setHeader('Access-Control-Expose-Headers', 'X-Citations, X-Cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');

    const modelMessages = await convertToModelMessages(messages as UIMessage[]);

    // 4. Stream grounded answer from Gemini 3.5 Flash Lite
    const result = streamText({
      model: googleProvider('gemini-3.5-flash-lite'),
      system: `You are an Enterprise AI Knowledge Assistant. Answer the user's question STRICTLY using the provided context sources below.
Rules:
1. Cite sources inline like [Source 1] or [Source 2] whenever you state a fact from the context.
2. If the context says "NO RELEVANT DOCUMENTS FOUND." or does not contain the answer, respond: "I don't have enough information in your uploaded documents to answer that."
3. Never invent facts outside the context.

CONTEXT:
${contextBlock}`,
      messages: modelMessages,
      onError: ({ error }) => {
        console.error('? Gemini streamText error:', error);
      },
      onFinish: async ({ text }) => {
        await ChatMessage.create({
          orgId,
          userId,
          sessionId,
          role: 'assistant',
          content: text,
          citations,
        });

        // Save to Redis semantic cache (TTL 1 hour, keep last 30 queries per org)
        if (messages.length === 1 && text.trim()) {
          const entry: CacheEntry = {
            queryVector,
            answer: text,
            citations,
            docCount: indexedDocCount,
          };
          await redis.lpush(cacheKey, JSON.stringify(entry));
          await redis.ltrim(cacheKey, 0, 29);
          await redis.expire(cacheKey, 3600);
        }
      },
    });

    result.pipeUIMessageStreamToResponse(res);
  } catch (err: any) {
    console.error('? Chat route error:', err?.message || err);
    if (!res.headersSent) {
      res.status(400).json({ error: err.message || 'Chat request failed' });
    }
  }
});

router.get('/history/:sessionId', requireAuth, async (req: AuthRequest, res) => {
  const history = await ChatMessage.find({
    orgId: req.user!.orgId,
    sessionId: req.params.sessionId,
  }).sort({ createdAt: 1 });
  res.json({ messages: history });
});

router.get('/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const orgId = new mongoose.Types.ObjectId(req.user!.orgId);
    const sessions = await ChatMessage.aggregate([
      { $match: { orgId } },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: '$sessionId',
          title: { $first: '$content' },
          updatedAt: { $last: '$createdAt' },
          messageCount: { $sum: 1 },
        },
      },
      { $sort: { updatedAt: -1 } },
      {
        $project: {
          _id: 0,
          sessionId: '$_id',
          title: { $substrCP: ['$title', 0, 60] },
          messageCount: 1,
          updatedAt: 1,
        },
      },
    ]);
    res.json({ sessions });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load sessions' });
  }
});

router.delete('/sessions/:sessionId', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ChatMessage.deleteMany({
      orgId: req.user!.orgId,
      sessionId: req.params.sessionId,
    });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to delete session' });
  }
});

export default router;