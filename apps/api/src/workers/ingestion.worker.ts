import { createRedisClient } from '../config/redis.js';
import { Worker } from 'bullmq';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { GoogleGenAI } from '@google/genai';
import { PDFParse } from 'pdf-parse';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDB } from '../config/db.js';
import { s3Client } from '../config/s3.js';
import { KnowledgeDocument } from '../models/Document.js';
import { DocumentChunk } from '../models/Chunk.js';

const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

function normalizeVector(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((sum, val) => sum + val * val, 0));
  return norm === 0 ? vec : vec.map((val) => val / norm);
}

function chunkText(text: string, chunkSize = 800, overlap = 150): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  const chunks: string[] = [];
  let start = 0;

  while (start < clean.length) {
    const end = Math.min(start + chunkSize, clean.length);
    chunks.push(clean.slice(start, end));
    if (end === clean.length) break;
    start += chunkSize - overlap;
  }
  return chunks;
}

async function startWorker() {
  await connectDB();

  const worker = new Worker(
    'ingestion-queue',
    async (job) => {
      const { documentId, orgId, s3Key, fileName } = job.data;
      console.log(`⚙️ Processing document: ${fileName} (${documentId})`);

      await KnowledgeDocument.findByIdAndUpdate(documentId, { status: 'processing' });

      try {
        // 1. Download PDF from MinIO
        const response = await s3Client.send(
          new GetObjectCommand({ Bucket: env.MINIO_BUCKET, Key: s3Key })
        );
        const byteArray = await response.Body!.transformToByteArray();

        // 2. Extract text using pdf-parse v2 PDFParse class
        const parser = new PDFParse({ data: Buffer.from(byteArray) });
        const pdfResult = await parser.getText();
        await parser.destroy();

        // 3. Chunk text
        const textChunks = chunkText(pdfResult.text);

        // 4. Idempotency cleanup before inserting
        await DocumentChunk.deleteMany({ documentId: new mongoose.Types.ObjectId(documentId) });

        // 5. Generate normalized 768-dim Gemini embeddings per chunk
        const chunkDocs = [];
        for (let i = 0; i < textChunks.length; i++) {
          const embedRes = await ai.models.embedContent({
            model: 'gemini-embedding-001',
            contents: textChunks[i],
            config: {
              taskType: 'RETRIEVAL_DOCUMENT',
              outputDimensionality: 768,
            },
          });

          const rawValues = embedRes.embeddings?.[0]?.values;
          if (!rawValues) throw new Error('Empty embedding returned from Gemini');

          chunkDocs.push({
            orgId: new mongoose.Types.ObjectId(orgId),
            documentId: new mongoose.Types.ObjectId(documentId),
            fileName,
            chunkIndex: i,
            content: textChunks[i],
            embedding: normalizeVector(rawValues),
          });
        }

        if (chunkDocs.length > 0) {
          await DocumentChunk.insertMany(chunkDocs);
        }

        await KnowledgeDocument.findByIdAndUpdate(documentId, {
          status: 'indexed',
          chunkCount: chunkDocs.length,
        });

        console.log(`✅ Indexed ${chunkDocs.length} chunks for ${fileName}`);
      } catch (err: any) {
        console.error(`❌ Failed indexing ${fileName}:`, err);
        await KnowledgeDocument.findByIdAndUpdate(documentId, {
          status: 'failed',
          errorMessage: err.message,
        });
        throw err;
      }
    },
    { connection: createRedisClient('BullMQ Worker') }
  );

  console.log('🚀 BullMQ Ingestion Worker listening...');
  return worker;
}

startWorker();

