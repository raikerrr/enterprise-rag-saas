'use client';

import React, { useState, useEffect, useCallback } from 'react';
import AuthScreen from '@/components/AuthScreen';
import DocumentSidebar from '@/components/DocumentSidebar';
import ChatWorkspace from '@/components/ChatWorkspace';
import { API_BASE_URL, KnowledgeDoc, UserProfile } from '@/lib/api';

export default function HomePage() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [docs, setDocs] = useState<KnowledgeDoc[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const savedToken = localStorage.getItem('rag_token');
    const savedUser = localStorage.getItem('rag_user');
    if (savedToken && savedUser) {
      setToken(savedToken);
      setUser(JSON.parse(savedUser));
    }
    setHydrated(true);
  }, []);

  const fetchDocuments = useCallback(async () => {
    if (!token) return;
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

  function handleAuthSuccess(newToken: string, newUser: UserProfile) {
    localStorage.setItem('rag_token', newToken);
    localStorage.setItem('rag_user', JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
  }

  function handleLogout() {
    localStorage.removeItem('rag_token');
    localStorage.removeItem('rag_user');
    setToken(null);
    setUser(null);
    setDocs([]);
  }

  function handleRemoveDocLocal(docId: string) {
    setDocs((prev) => prev.filter((item) => item._id !== docId));
  }

  if (!hydrated) return null;

  if (!token || !user) {
    return <AuthScreen onSuccess={handleAuthSuccess} />;
  }

  return (
    <div className="flex h-screen overflow-hidden bg-zinc-950">
      <DocumentSidebar
        token={token}
        user={user}
        docs={docs}
        onRefreshDocs={fetchDocuments}
        onRemoveDocLocal={handleRemoveDocLocal}
        onLogout={handleLogout}
      />
      <ChatWorkspace token={token} docs={docs} />
    </div>
  );
}
