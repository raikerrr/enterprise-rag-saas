import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IKnowledgeDocument extends Document {
  orgId: Types.ObjectId;
  uploadedBy: Types.ObjectId;
  fileName: string;
  s3Key: string;
  status: 'pending' | 'processing' | 'indexed' | 'failed';
  chunkCount: number;
  errorMessage?: string;
}

const docSchema = new Schema<IKnowledgeDocument>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    fileName: { type: String, required: true },
    s3Key: { type: String, required: true },
    status: {
      type: String,
      enum: ['pending', 'processing', 'indexed', 'failed'],
      default: 'pending',
    },
    chunkCount: { type: Number, default: 0 },
    errorMessage: { type: String },
  },
  { timestamps: true }
);

export const KnowledgeDocument = mongoose.model<IKnowledgeDocument>('KnowledgeDocument', docSchema);
