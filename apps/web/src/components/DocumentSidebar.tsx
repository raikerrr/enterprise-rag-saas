'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  FileText,
  UploadCloud,
  CheckCircle2,
  Clock,
  AlertCircle,
  Loader2,
  LogOut,
  Layers,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { API_BASE_URL, KnowledgeDoc, UserProfile } from '@/lib/api';

interface DocumentSidebarProps {
  token: string;
  user: UserProfile;
  onLogout: () => void;
}

export default function DocumentSidebar({ token, user, onLogout }: DocumentSidebarProps) {
  const [docs, setDocs] = useState<KnowledgeDoc[]>([]);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const fetchDocuments = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/documents`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setDocs(data.documents || []);
      }
    } catch (err) {
      console.error('Failed to fetch docs:', err);
    }
  }, [token]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  useEffect(() => {
    const hasActiveJobs = docs.some((d) => d.status === 'pending' || d.status === 'processing');
    if (!hasActiveJobs) return;
    const timer = setInterval(fetchDocuments, 2500);
    return () => clearInterval(timer);
  }, [docs, fetchDocuments]);

  async function processFileUpload(file: File) {
    if (file.type !== 'application/pdf') {
      setUploadError('Only PDF files are supported.');
      return;
    }

    setUploading(true);
    setUploadError('');

    try {
      const presignRes = await fetch(`${API_BASE_URL}/documents/presign`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ fileName: file.name, contentType: file.type }),
      });

      const presignData = await presignRes.json();
      if (!presignRes.ok) throw new Error(presignData.error || 'Failed to get upload URL');

      const s3Res = await fetch(presignData.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      });

      if (!s3Res.ok) throw new Error('Direct upload to MinIO storage failed');

      const ingestRes = await fetch(`${API_BASE_URL}/documents/${presignData.documentId}/ingest`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!ingestRes.ok) throw new Error('Failed to queue document ingestion');

      await fetchDocuments();
    } catch (err: any) {
      setUploadError(err.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteDocument(doc: KnowledgeDoc) {
    if (deletingId) return;
    setDeletingId(doc._id);
    setUploadError('');

    try {
      const res = await fetch(`${API_BASE_URL}/documents/${doc._id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete document');

      setDocs((prev) => prev.filter((item) => item._id !== doc._id));
    } catch (err: any) {
      setUploadError(err.message || 'Delete failed');
    } finally {
      setDeletingId(null);
    }
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) processFileUpload(file);
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFileUpload(file);
  }

  const totalChunks = docs.reduce((acc, d) => acc + (d.status === 'indexed' ? d.chunkCount : 0), 0);
  const indexedCount = docs.filter((d) => d.status === 'indexed').length;

  function renderStatusBadge(doc: KnowledgeDoc) {
    switch (doc.status) {
      case 'indexed':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <CheckCircle2 className="w-3 h-3" /> {doc.chunkCount} chunks
          </span>
        );
      case 'processing':
        return (
          <div className="space-y-1.5 w-full">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20">
              <Loader2 className="w-3 h-3 animate-spin" /> Vectorizing...
            </span>
            <div className="w-full h-1 bg-zinc-800 rounded-full overflow-hidden">
              <div className="h-full bg-amber-400 w-2/3 animate-pulse rounded-full" />
            </div>
          </div>
        );
      case 'failed':
        return (
          <span
            title={doc.errorMessage}
            className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-red-500/10 text-red-400 border border-red-500/20"
          >
            <AlertCircle className="w-3 h-3" /> Failed
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400">
            <Clock className="w-3 h-3" /> Queued
          </span>
        );
    }
  }

  return (
    <aside className="w-80 bg-[#0c0c0f] border-r border-zinc-800/80 flex flex-col h-screen select-none">
      {/* Brand Header */}
      <div className="p-4 border-b border-zinc-800/80 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-semibold text-sm text-white tracking-tight">CortexRAG</h2>
            <p className="text-[10px] font-mono text-zinc-500 truncate max-w-[170px]">
              ORG: {user.orgId.slice(-8).toUpperCase()}
            </p>
          </div>
        </div>
      </div>

      {/* Live Telemetry Strip */}
      <div className="grid grid-cols-2 gap-2 px-4 py-3 border-b border-zinc-800/80 bg-zinc-950/40">
        <div className="p-2.5 rounded-xl bg-zinc-900/70 border border-zinc-800/70">
          <p className="text-[10px] uppercase tracking-wider text-zinc-500">Indexed PDFs</p>
          <p className="text-base font-semibold text-zinc-100 mt-0.5">{indexedCount}</p>
        </div>
        <div className="p-2.5 rounded-xl bg-zinc-900/70 border border-zinc-800/70">
          <p className="text-[10px] uppercase tracking-wider text-zinc-500 flex items-center gap-1">
            <Layers className="w-3 h-3 text-emerald-400" /> Vectors
          </p>
          <p className="text-base font-semibold text-emerald-400 mt-0.5">{totalChunks}</p>
        </div>
      </div>

      {/* Drag & Drop Upload Zone */}
      <div className="p-4 border-b border-zinc-800/80">
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center p-4 border-2 border-dashed rounded-xl cursor-pointer transition-all ${
            isDragging
              ? 'border-emerald-400 bg-emerald-500/10 scale-[1.01]'
              : 'border-zinc-800 hover:border-emerald-500/50 bg-zinc-900/40 hover:bg-zinc-900/80'
          }`}
        >
          {uploading ? (
            <Loader2 className="w-6 h-6 text-emerald-400 animate-spin mb-1.5" />
          ) : (
            <div className="p-2 rounded-lg bg-zinc-800/80 text-emerald-400 mb-2">
              <UploadCloud className="w-5 h-5" />
            </div>
          )}
          <span className="text-xs font-medium text-zinc-200">
            {uploading ? 'Streaming to MinIO S3...' : 'Drop PDF or click to upload'}
          </span>
          <span className="text-[11px] text-zinc-500 mt-0.5">768-dim Gemini Embeddings</span>
          <input
            type="file"
            accept="application/pdf"
            disabled={uploading}
            onChange={handleFileInput}
            className="hidden"
          />
        </label>

        {uploadError && (
          <p className="mt-2 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg p-2">
            {uploadError}
          </p>
        )}
      </div>

      {/* Document List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          Knowledge Sources ({docs.length})
        </p>

        {docs.length === 0 ? (
          <div className="text-center py-10 px-4">
            <FileText className="w-8 h-8 text-zinc-800 mx-auto mb-2" />
            <p className="text-xs text-zinc-500">
              No documents indexed yet. Drop a PDF above to build your vector store.
            </p>
          </div>
        ) : (
          docs.map((doc) => {
            const isDeleting = deletingId === doc._id;
            return (
              <div
                key={doc._id}
                className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800/80 hover:border-zinc-700/90 transition group"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <div className="p-1.5 rounded-lg bg-zinc-800/80 text-zinc-400 group-hover:text-emerald-400 transition shrink-0 mt-0.5">
                      <FileText className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-zinc-200 truncate" title={doc.fileName}>
                        {doc.fileName}
                      </p>
                      <div className="mt-2">{renderStatusBadge(doc)}</div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteDocument(doc)}
                    disabled={isDeleting}
                    title="Delete PDF and vector chunks"
                    className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-red-500/10 opacity-70 group-hover:opacity-100 disabled:opacity-40 transition shrink-0 cursor-pointer"
                  >
                    {isDeleting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-red-400" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* User Profile Footer */}
      <div className="p-3 border-t border-zinc-800/80 flex items-center justify-between bg-zinc-950/60">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-emerald-600 to-cyan-600 flex items-center justify-center text-xs font-bold text-white shrink-0">
            {user.name.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-zinc-200 truncate">{user.name}</p>
            <p className="text-[11px] text-zinc-500 truncate">{user.email}</p>
          </div>
        </div>
        <button
          onClick={onLogout}
          title="Sign out"
          className="p-2 text-zinc-400 hover:text-red-400 hover:bg-zinc-800/80 rounded-lg transition cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
}
