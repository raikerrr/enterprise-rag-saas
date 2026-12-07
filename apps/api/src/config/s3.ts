import { S3Client, CreateBucketCommand, HeadBucketCommand, PutBucketCorsCommand } from '@aws-sdk/client-s3';
import { env } from './env.js';

export const s3Client = new S3Client({
  region: 'us-east-1',
  endpoint: env.MINIO_ENDPOINT,
  forcePathStyle: true,
  credentials: {
    accessKeyId: env.MINIO_ACCESS_KEY,
    secretAccessKey: env.MINIO_SECRET_KEY,
  },
});

export const s3PublicClient = new S3Client({
  region: 'us-east-1',
  endpoint: env.MINIO_PUBLIC_ENDPOINT || env.MINIO_ENDPOINT,
  forcePathStyle: true,
  credentials: {
    accessKeyId: env.MINIO_ACCESS_KEY,
    secretAccessKey: env.MINIO_SECRET_KEY,
  },
});

export async function ensureBucketReady() {
  try {
    await s3Client.send(new HeadBucketCommand({ Bucket: env.MINIO_BUCKET }));
  } catch {
    await s3Client.send(new CreateBucketCommand({ Bucket: env.MINIO_BUCKET }));
    console.log(`✅ Created MinIO bucket: ${env.MINIO_BUCKET}`);
  }

  await s3Client.send(
    new PutBucketCorsCommand({
      Bucket: env.MINIO_BUCKET,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedHeaders: ['*'],
            AllowedMethods: ['GET', 'PUT', 'POST', 'DELETE', 'HEAD'],
            AllowedOrigins: [env.CLIENT_URL, 'http://localhost:3000'],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    })
  );
}
