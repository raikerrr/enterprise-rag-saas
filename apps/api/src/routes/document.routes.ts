import { Router } from 'express';
import { PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Queue } from 'bullmq';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { s3Client, s3PublicClient } from '../config/s3.js';
import { redis, createRedisClient } from '../config/redis.js';
import { KnowledgeDocument } from '../models/Document.js';
import { DocumentChunk } from '../models/Chunk.js';
import { env } from '../config/env.js';

const router = Router();

export const ingestionQueue = new Queue('ingestion-queue', {
  connection: createRedisClient('BullMQ Queue'),
});

// 1. Generate Pre-Signed URL for direct MinIO upload
router.post('/presign', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { fileName, contentType } = z
      .object({
        fileName: z.string().min(1),
        contentType: z.literal('application/pdf'),
      })
      .parse(req.body);

    const orgId = req.user!.orgId;
    const s3Key = `${orgId}/${Date.now()}-${fileName.replace(/\s+/g, '_')}`;

    const doc = await KnowledgeDocument.create({
      orgId,
      uploadedBy: req.user!.userId,
      fileName,
      s3Key,
      status: 'pending',
    });

    const command = new PutObjectCommand({
      Bucket: env.MINIO_BUCKET,
      Key: s3Key,
      ContentType: contentType,
    });

    const uploadUrl = await getSignedUrl(s3PublicClient, command, { expiresIn: 300 });
    res.json({ uploadUrl, documentId: doc._id, s3Key });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Presign failed' });
  }
});

// 2. Enqueue BullMQ background job after client finishes uploading to MinIO
router.post('/:id/ingest', requireAuth, async (req: AuthRequest, res) => {
  try {
    const doc = await KnowledgeDocument.findOne({
      _id: req.params.id,
      orgId: req.user!.orgId,
    });
    if (!doc) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }

    await ingestionQueue.add(
      'process-pdf',
      {
        documentId: doc._id.toString(),
        orgId: doc.orgId.toString(),
        s3Key: doc.s3Key,
        fileName: doc.fileName,
      },
      { attempts: 3, backoff: { type: 'exponential', delay: 2000 } }
    );

    res.status(202).json({ message: 'Ingestion queued', documentId: doc._id });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Queue failed' });
  }
});

// 3. List tenant documents with live ingestion status
router.get('/', requireAuth, async (req: AuthRequest, res) => {
  const docs = await KnowledgeDocument.find({ orgId: req.user!.orgId }).sort({ createdAt: -1 });
  res.json({ documents: docs });
});

// 4. Cascading Delete: MinIO PDF + MongoDB Chunks + Document Record + Redis Cache Invalidation
router.delete('/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const orgId = req.user!.orgId;
    const documentId = req.params.id;

    if (!mongoose.Types.ObjectId.isValid(String(documentId))) {
      res.status(400).json({ error: 'Invalid document ID' });
      return;
    }

    const doc = await KnowledgeDocument.findOne({ _id: documentId, orgId });
    if (!doc) {
      res.status(404).json({ error: 'Document not found or access denied' });
      return;
    }

    // Step A: Delete raw PDF from MinIO S3 bucket
    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: env.MINIO_BUCKET,
        Key: doc.s3Key,
      })
    );

    // Step B: Delete all associated vector chunks in MongoDB
    const chunkDeleteRes = await DocumentChunk.deleteMany({
      documentId: new mongoose.Types.ObjectId(String(documentId)),
      orgId: new mongoose.Types.ObjectId(orgId),
    });

    // Step C: Delete document metadata record
    await KnowledgeDocument.deleteOne({ _id: documentId, orgId });

    // Step D: Invalidate tenant semantic cache in Redis
    await redis.del(`semcache:${orgId}`);

    console.log(`🗑️ Deleted ${doc.fileName} and ${chunkDeleteRes.deletedCount} vector chunks`);

    res.json({
      message: 'Document and associated vectors deleted',
      deletedChunks: chunkDeleteRes.deletedCount,
    });
  } catch (err: any) {
    console.error('❌ Delete document error:', err?.message || err);
    res.status(500).json({ error: err.message || 'Failed to delete document' });
  }
});

export default router;



