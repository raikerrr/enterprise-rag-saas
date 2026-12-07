import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IDocumentChunk extends Document {
  orgId: Types.ObjectId;
  documentId: Types.ObjectId;
  fileName: string;
  chunkIndex: number;
  content: string;
  embedding: number[];
}

const chunkSchema = new Schema<IDocumentChunk>({
  orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  documentId: { type: Schema.Types.ObjectId, ref: 'KnowledgeDocument', required: true, index: true },
  fileName: { type: String, required: true },
  chunkIndex: { type: Number, required: true },
  content: { type: String, required: true },
  embedding: { type: [Number], required: true },
});

export const DocumentChunk = mongoose.model<IDocumentChunk>('DocumentChunk', chunkSchema);
