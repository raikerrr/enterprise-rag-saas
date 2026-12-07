'use client';

import React, { useState, useEffect } from 'react';
import AuthScreen from '@/components/AuthScreen';
import DocumentSidebar from '@/components/DocumentSidebar';
import ChatWorkspace from '@/components/ChatWorkspace';
import { UserProfile } from '@/lib/api';

export default function HomePage() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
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
  }

  if (!hydrated) return null;

  if (!token || !user) {
    return <AuthScreen onSuccess={handleAuthSuccess} />;
  }

  return (
    <div className="flex h-screen overflow-hidden bg-zinc-950">
      <DocumentSidebar token={token} user={user} onLogout={handleLogout} />
      <ChatWorkspace token={token} />
    </div>
  );
}
