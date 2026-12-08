export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api/v1';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  orgId: string;
}

export interface KnowledgeDoc {
  _id: string;
  fileName: string;
  status: 'pending' | 'processing' | 'indexed' | 'failed';
  chunkCount: number;
  errorMessage?: string;
  createdAt: string;
}

export interface Citation {
  documentId: string;
  fileName: string;
  chunkIndex: number;
  snippet: string;
  score: number;
}

