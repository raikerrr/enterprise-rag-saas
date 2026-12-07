import mongoose, { Schema, Document, Types } from 'mongoose';

export interface ICitation {
  documentId: string;
  fileName: string;
  chunkIndex: number;
  snippet: string;
  score: number;
}

export interface IChatMessage extends Document {
  orgId: Types.ObjectId;
  userId: Types.ObjectId;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  citations: ICitation[];
  createdAt: Date;
}

const chatMessageSchema = new Schema<IChatMessage>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    sessionId: { type: String, required: true, index: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    citations: [
      {
        documentId: String,
        fileName: String,
        chunkIndex: Number,
        snippet: String,
        score: Number,
      },
    ],
  },
  { timestamps: true }
);

export const ChatMessage = mongoose.model<IChatMessage>('ChatMessage', chatMessageSchema);
