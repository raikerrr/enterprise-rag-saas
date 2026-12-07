'use client';

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, UIMessage } from 'ai';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Send,
  Bot,
  User as UserIcon,
  BookOpen,
  PlusCircle,
  Sparkles,
  Zap,
  Search,
  X,
  FileText,
  Filter,
  Copy,
  Check,
  Loader2,
  History,
  MessageSquare,
  Trash2,
} from 'lucide-react';
import { API_BASE_URL, Citation, KnowledgeDoc } from '@/lib/api';

interface ChatWorkspaceProps {
  token: string;
  docs?: KnowledgeDoc[];
}

interface TurnTelemetry {
  cacheStatus: 'HIT' | 'MISS';
  latencyMs: number;
}

interface ChatSessionSummary {
  sessionId: string;
  title: string;
  messageCount: number;
  updatedAt: string;
}

const STARTER_PROMPTS = [
  'Summarize the executive highlights and main conclusions from my documents.',
  'Extract all key technical specifications, metrics, or numbers into a structured table.',
  'What risks, challenges, or limitations are outlined in these files?',
];

function linkifyCitations(text: string): string {
  return text.replace(/\[Source\s+(\d+)\]/gi, '[$&](#cite-$1)');
}

export default function ChatWorkspace({ token, docs = [] }: ChatWorkspaceProps) {
  const [sessionId, setSessionId] = useState(() => `session-${Date.now()}`);
  const [selectedDocId, setSelectedDocId] = useState<string>('all');
  const [input, setInput] = useState('');
  const [citationsByTurn, setCitationsByTurn] = useState<Record<number, Citation[]>>({});
  const [telemetryByTurn, setTelemetryByTurn] = useState<Record<number, TurnTelemetry>>({});
  const [selectedCitation, setSelectedCitation] = useState<Citation | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loadingSession, setLoadingSession] = useState(false);

  const assistantTurnRef = useRef(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const historyMenuRef = useRef<HTMLDivElement | null>(null);

  const indexedDocs = useMemo(
    () => docs.filter((d) => d.status === 'indexed'),
    [docs]
  );

  useEffect(() => {
    if (selectedDocId !== 'all' && !indexedDocs.some((d) => d._id === selectedDocId)) {
      setSelectedDocId('all');
    }
  }, [indexedDocs, selectedDocId]);

  const fetchSessions = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/chat/sessions`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setSessions(data.sessions || []);
      }
    } catch (err) {
      console.error('Failed to load chat sessions:', err);
    }
  }, [token]);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (historyMenuRef.current && !historyMenuRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
    }
    if (historyOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [historyOpen]);

  const transport = useMemo(() => {
    return new DefaultChatTransport({
      api: `${API_BASE_URL}/chat`,
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: {
        sessionId,
        documentId: selectedDocId,
      },
      fetch: async (url, init) => {
        const startTime = performance.now();
        const response = await globalThis.fetch(url, init);
        const latencyMs = Math.round(performance.now() - startTime);

        const rawHeader = response.headers.get('X-Citations');
        const cacheHeader = (response.headers.get('X-Cache') as 'HIT' | 'MISS') || 'MISS';
        const turnIndex = assistantTurnRef.current;
        assistantTurnRef.current += 1;

        setTelemetryByTurn((prev) => ({
          ...prev,
          [turnIndex]: { cacheStatus: cacheHeader, latencyMs },
        }));

        if (rawHeader) {
          try {
            const parsed: Citation[] = JSON.parse(decodeURIComponent(rawHeader));
            setCitationsByTurn((prev) => ({ ...prev, [turnIndex]: parsed }));
          } catch (e) {
            console.error('Failed to parse X-Citations header:', e);
          }
        }
        return response;
      },
    });
  }, [token, sessionId, selectedDocId]);

  const { messages, sendMessage, setMessages, status } = useChat({
    transport,
    onFinish: () => {
      fetchSessions();
    },
  });

  const isLoading = status === 'submitted' || status === 'streaming';

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, status]);

  function handleNewChat() {
    setMessages([]);
    setCitationsByTurn({});
    setTelemetryByTurn({});
    setSelectedCitation(null);
    setHistoryOpen(false);
    assistantTurnRef.current = 0;
    setSessionId(`session-${Date.now()}`);
  }

  async function handleSelectSession(targetSessionId: string) {
    if (loadingSession) return;
    setLoadingSession(true);
    setHistoryOpen(false);
    setSelectedCitation(null);

    try {
      const res = await fetch(`${API_BASE_URL}/chat/history/${encodeURIComponent(targetSessionId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to load session history');

      const data = await res.json();
      const savedMsgs: any[] = data.messages || [];

      const restoredCitations: Record<number, Citation[]> = {};
      let turnCounter = 0;

      const uiMessages: UIMessage[] = savedMsgs.map((m) => {
        if (m.role === 'assistant') {
          restoredCitations[turnCounter] = m.citations || [];
          turnCounter += 1;
        }
        return {
          id: m._id || `hist-${Math.random().toString(36).slice(2)}`,
          role: m.role,
          parts: [{ type: 'text', text: m.content }],
        } as UIMessage;
      });

      assistantTurnRef.current = turnCounter;
      setSessionId(targetSessionId);
      setCitationsByTurn(restoredCitations);
      setTelemetryByTurn({});
      setMessages(uiMessages);
    } catch (err) {
      console.error('Failed to load session:', err);
    } finally {
      setLoadingSession(false);
    }
  }

  async function handleDeleteSession(e: React.MouseEvent, targetSessionId: string) {
    e.stopPropagation();
    try {
      await fetch(`${API_BASE_URL}/chat/sessions/${encodeURIComponent(targetSessionId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      setSessions((prev) => prev.filter((s) => s.sessionId !== targetSessionId));
      if (targetSessionId === sessionId) {
        handleNewChat();
      }
    } catch (err) {
      console.error('Failed to delete session:', err);
    }
  }

  async function submitPrompt(text: string) {
    if (!text.trim() || isLoading) return;
    setInput('');
    await sendMessage({ text });
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    await submitPrompt(input);
  }

  function handleCopy(id: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  const activeDocName =
    selectedDocId === 'all'
      ? null
      : indexedDocs.find((d) => d._id === selectedDocId)?.fileName || null;

  let assistantRenderCounter = -1;

  return (
    <main className="flex-1 flex flex-col h-screen bg-[#070709] text-zinc-100 relative overflow-hidden">
      {/* Ambient Animated Top Glow */}
      <div className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[650px] h-[240px] bg-emerald-500/[0.07] blur-[110px] transition-opacity duration-700" />

      {/* Top Glass Header */}
      <header className="h-14 border-b border-zinc-800/80 px-6 flex items-center justify-between gap-4 bg-zinc-950/75 backdrop-blur-xl z-20">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-white shrink-0">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            <span>RAG Knowledge Assistant</span>
          </div>
          <span className="hidden xl:inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-400 shrink-0">
            <span className={`w-1.5 h-1.5 rounded-full ${isLoading ? 'bg-amber-400 animate-ping' : 'bg-emerald-400 animate-pulse'}`} />
            {isLoading ? 'Streaming...' : 'gemini-3.5-flash-lite'}
          </span>
        </div>

        {/* Right Controls: Document Scope Filter + Chat History Dropdown + New Session */}
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-emerald-500/40 transition">
            <Filter className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <select
              value={selectedDocId}
              onChange={(e) => setSelectedDocId(e.target.value)}
              aria-label="Filter vector search scope"
              className="bg-transparent text-xs font-medium text-zinc-200 focus:outline-none max-w-[150px] sm:max-w-[200px] truncate cursor-pointer"
            >
              <option value="all" className="bg-zinc-900 text-zinc-100">
                All Workspace PDFs ({indexedDocs.length})
              </option>
              {indexedDocs.map((doc) => (
                <option key={doc._id} value={doc._id} className="bg-zinc-900 text-zinc-100">
                  {doc.fileName} ({doc.chunkCount} chunks)
                </option>
              ))}
            </select>
          </div>

          {/* Chat History Dropdown */}
          <div className="relative" ref={historyMenuRef}>
            <button
              type="button"
              onClick={() => {
                if (!historyOpen) fetchSessions();
                setHistoryOpen((prev) => !prev);
              }}
              className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border transition cursor-pointer ${
                historyOpen
                  ? 'bg-zinc-800 border-emerald-500/50 text-white'
                  : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-200'
              }`}
            >
              <History className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden md:inline">History</span>
              {sessions.length > 0 && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-zinc-800 text-zinc-400">
                  {sessions.length}
                </span>
              )}
            </button>

            {historyOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-2xl bg-zinc-900/95 backdrop-blur-2xl border border-zinc-800 shadow-2xl overflow-hidden z-50">
                <div className="px-3.5 py-2.5 border-b border-zinc-800 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Saved Conversations
                  </span>
                  <button
                    onClick={handleNewChat}
                    className="text-[11px] text-emerald-400 hover:text-emerald-300 font-medium cursor-pointer"
                  >
                    + New Chat
                  </button>
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-zinc-800/60">
                  {sessions.length === 0 ? (
                    <div className="p-6 text-center text-xs text-zinc-500">
                      No saved sessions yet. Ask a question to create your first thread.
                    </div>
                  ) : (
                    sessions.map((s) => {
                      const isActive = s.sessionId === sessionId;
                      return (
                        <div
                          key={s.sessionId}
                          onClick={() => handleSelectSession(s.sessionId)}
                          className={`p-3 flex items-start justify-between gap-2 cursor-pointer transition group ${
                            isActive ? 'bg-emerald-500/10' : 'hover:bg-zinc-800/70'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <MessageSquare
                              className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                isActive ? 'text-emerald-400' : 'text-zinc-500'
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium text-zinc-200 truncate">
                                {s.title}
                              </p>
                              <p className="text-[10px] text-zinc-500 mt-0.5">
                                {s.messageCount} messages •{' '}
                                {new Date(s.updatedAt).toLocaleDateString()}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => handleDeleteSession(e, s.sessionId)}
                            title="Delete conversation"
                            className="p-1 rounded text-zinc-500 hover:text-red-400 hover:bg-red-500/10 opacity-0 group-hover:opacity-100 transition cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            onClick={handleNewChat}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 transition shrink-0 cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden sm:inline">New Session</span>
          </button>
        </div>
      </header>

      {/* Active Single-Document Scope Banner */}
      {activeDocName && (
        <div className="bg-emerald-500/10 border-b border-emerald-500/20 px-6 py-1.5 flex items-center justify-between text-xs z-10">
          <span className="text-emerald-300 truncate">
            Scoped strictly to: <strong className="font-semibold text-white">{activeDocName}</strong>
          </span>
          <button
            onClick={() => setSelectedDocId('all')}
            className="text-[11px] text-emerald-400 hover:text-emerald-200 underline ml-4 shrink-0 cursor-pointer"
          >
            Reset to all PDFs
          </button>
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6 z-10">
        {loadingSession ? (
          <div className="flex items-center justify-center h-64 gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
            <span>Restoring conversation &amp; citations...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="max-w-2xl mx-auto mt-14 space-y-8">
            <div className="text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-cyan-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-400 shadow-lg shadow-emerald-500/10">
                <Bot className="w-6 h-6" />
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                {activeDocName
                  ? `Ask questions about ${activeDocName}`
                  : 'Query your organization\u2019s knowledge base'}
              </h2>
              <p className="text-sm text-zinc-400 max-w-md mx-auto">
                Answers are retrieved via tenant-filtered cosine similarity and grounded strictly in your indexed PDFs.
              </p>
            </div>

            {/* Clickable Starter Prompt Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {STARTER_PROMPTS.map((prompt, idx) => (
                <button
                  key={idx}
                  onClick={() => submitPrompt(prompt)}
                  className="text-left p-4 rounded-xl bg-zinc-900/60 hover:bg-zinc-900 border border-zinc-800/80 hover:border-emerald-500/50 hover:-translate-y-0.5 transition-all duration-200 group cursor-pointer"
                >
                  <p className="text-xs text-zinc-300 group-hover:text-white leading-relaxed">
                    {prompt}
                  </p>
                  <span className="inline-block mt-3 text-[11px] font-medium text-emerald-400 opacity-80 group-hover:opacity-100">
                    Ask prompt →
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, msgIdx) => {
            const isAssistant = m.role === 'assistant';
            if (isAssistant) assistantRenderCounter += 1;
            const turnCitations = isAssistant ? citationsByTurn[assistantRenderCounter] || [] : [];
            const telemetry = isAssistant ? telemetryByTurn[assistantRenderCounter] : undefined;
            const isLastMessage = msgIdx === messages.length - 1;

            const textContent =
              m.parts
                ?.filter((p): p is { type: 'text'; text: string } => p.type === 'text')
                .map((p) => p.text)
                .join('') || '';

            return (
              <div
                key={m.id}
                className={`max-w-3xl mx-auto flex gap-4 ${
                  isAssistant ? 'items-start' : 'items-start flex-row-reverse'
                }`}
              >
                <div
                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                    isAssistant
                      ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-400'
                      : 'bg-zinc-800 border border-zinc-700 text-zinc-200'
                  }`}
                >
                  {isAssistant ? <Bot className="w-4 h-4" /> : <UserIcon className="w-4 h-4" />}
                </div>

                <div className={`flex-1 min-w-0 space-y-2.5 ${!isAssistant ? 'text-right' : ''}`}>
                  {/* Telemetry & Copy Bar on Assistant Turn */}
                  {isAssistant && (
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      {telemetry ? (
                        telemetry.cacheStatus === 'HIT' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/30 font-medium">
                            <Zap className="w-3 h-3" /> Semantic Cache HIT • {telemetry.latencyMs}ms
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-zinc-900 text-zinc-400 border border-zinc-800">
                            <Search className="w-3 h-3 text-emerald-400" /> Vector Search • {telemetry.latencyMs}ms
                          </span>
                        )
                      ) : isLastMessage && isLoading ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-zinc-900 text-emerald-400 border border-zinc-800">
                          <Loader2 className="w-3 h-3 animate-spin" /> Retrieving 768-dim context...
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-zinc-900 text-zinc-500 border border-zinc-800">
                          Saved Session
                        </span>
                      )}

                      {textContent && (
                        <button
                          onClick={() => handleCopy(m.id, textContent)}
                          className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-200 px-2 py-0.5 rounded-md hover:bg-zinc-900 transition cursor-pointer"
                        >
                          {copiedId === m.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" /> Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" /> Copy
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Message Bubble */}
                  <div
                    className={`inline-block text-left rounded-2xl text-sm shadow-sm ${
                      isAssistant
                        ? 'w-full px-5 py-4 bg-zinc-900/90 border border-zinc-800/90 text-zinc-100'
                        : 'px-4 py-3 bg-gradient-to-r from-emerald-600 to-emerald-500 text-white shadow-emerald-600/10 whitespace-pre-wrap leading-relaxed'
                    }`}
                  >
                    {!isAssistant ? (
                      textContent
                    ) : textContent ? (
                      <div className="space-y-3 leading-relaxed">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            h1: ({ children }) => (
                              <h1 className="text-lg font-bold text-white border-b border-zinc-800 pb-1.5 mt-4 first:mt-0">
                                {children}
                              </h1>
                            ),
                            h2: ({ children }) => (
                              <h2 className="text-base font-semibold text-emerald-300 mt-4 first:mt-0">
                                {children}
                              </h2>
                            ),
                            h3: ({ children }) => (
                              <h3 className="text-sm font-semibold text-white mt-3 first:mt-0">
                                {children}
                              </h3>
                            ),
                            p: ({ children }) => (
                              <p className="text-sm text-zinc-200 leading-relaxed">
                                {children}
                              </p>
                            ),
                            strong: ({ children }) => (
                              <strong className="font-semibold text-white">
                                {children}
                              </strong>
                            ),
                            ul: ({ children }) => (
                              <ul className="space-y-1.5 pl-4 list-disc marker:text-emerald-400 text-zinc-200">
                                {children}
                              </ul>
                            ),
                            ol: ({ children }) => (
                              <ol className="space-y-1.5 pl-5 list-decimal marker:text-emerald-400 marker:font-semibold text-zinc-200">
                                {children}
                              </ol>
                            ),
                            li: ({ children }) => (
                              <li className="leading-relaxed pl-1">{children}</li>
                            ),
                            blockquote: ({ children }) => (
                              <blockquote className="border-l-2 border-emerald-500 bg-emerald-500/5 px-3.5 py-2 rounded-r-lg text-zinc-300 italic">
                                {children}
                              </blockquote>
                            ),
                            table: ({ children }) => (
                              <div className="overflow-x-auto my-3 rounded-xl border border-zinc-800">
                                <table className="w-full text-left border-collapse text-xs">
                                  {children}
                                </table>
                              </div>
                            ),
                            thead: ({ children }) => (
                              <thead className="bg-zinc-950/90 text-emerald-300 uppercase tracking-wider text-[11px] border-b border-zinc-800">
                                {children}
                              </thead>
                            ),
                            th: ({ children }) => (
                              <th className="px-3.5 py-2.5 font-semibold">{children}</th>
                            ),
                            td: ({ children }) => (
                              <td className="px-3.5 py-2.5 border-t border-zinc-800/70 text-zinc-300">
                                {children}
                              </td>
                            ),
                            code: ({ className, children, ...props }) => {
                              const isBlock = Boolean(className);
                              if (!isBlock) {
                                return (
                                  <code
                                    className="px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-emerald-300 font-mono text-xs"
                                    {...props}
                                  >
                                    {children}
                                  </code>
                                );
                              }
                              return (
                                <pre className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 overflow-x-auto text-xs font-mono text-zinc-200 my-2">
                                  <code className={className} {...props}>
                                    {children}
                                  </code>
                                </pre>
                              );
                            },
                            a: ({ href, children }) => {
                              if (href?.startsWith('#cite-')) {
                                const num = parseInt(href.replace('#cite-', ''), 10);
                                const targetCitation = turnCitations[num - 1];
                                return (
                                  <button
                                    type="button"
                                    onClick={() => targetCitation && setSelectedCitation(targetCitation)}
                                    title={
                                      targetCitation
                                        ? `${targetCitation.fileName} (Chunk #${targetCitation.chunkIndex})`
                                        : 'Source reference'
                                    }
                                    className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold transition cursor-pointer align-baseline"
                                  >
                                    {children}
                                  </button>
                                );
                              }
                              return (
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-emerald-400 underline hover:text-emerald-300"
                                >
                                  {children}
                                </a>
                              );
                            },
                          }}
                        >
                          {linkifyCitations(textContent)}
                        </ReactMarkdown>
                        {isLastMessage && isLoading && (
                          <span className="inline-block w-1.5 h-4 ml-1 align-middle bg-emerald-400 animate-pulse" />
                        )}
                      </div>
                    ) : (
                      isLoading && (
                        <span className="inline-flex items-center gap-2 text-zinc-400 text-xs">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                          Embedding query &amp; scanning tenant vectors...
                        </span>
                      )
                    )}
                  </div>

                  {/* Verified Source Cards */}
                  {isAssistant && turnCitations.length > 0 && (
                    <div className="pt-1">
                      <p className="text-[11px] font-medium text-zinc-500 mb-2 flex items-center gap-1.5">
                        <BookOpen className="w-3 h-3 text-emerald-400" />
                        <span>Retrieved Citations ({turnCitations.length})</span>
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {turnCitations.map((cit, idx) => {
                          const matchPct = Math.round(cit.score * 100);
                          return (
                            <button
                              key={`${cit.documentId}-${cit.chunkIndex}-${idx}`}
                              onClick={() => setSelectedCitation(cit)}
                              className="text-left p-2.5 rounded-xl bg-zinc-900/70 hover:bg-zinc-900 border border-zinc-800/90 hover:border-emerald-500/40 hover:-translate-y-0.5 transition-all flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[11px] font-semibold text-emerald-400">
                                    [Source {idx + 1}]
                                  </span>
                                  <span className="text-xs font-medium text-zinc-200 truncate">
                                    {cit.fileName}
                                  </span>
                                </div>
                                <p className="text-[10px] text-zinc-500 mt-0.5">
                                  Chunk #{cit.chunkIndex} • Click to inspect passage
                                </p>
                              </div>
                              <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0">
                                {matchPct}%
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Slide-Up Citation Inspector Drawer */}
      {selectedCitation && (
        <div className="max-w-3xl mx-auto w-full px-6 pb-3 z-20">
          <div className="p-4 rounded-2xl bg-zinc-900/95 backdrop-blur-xl border border-emerald-500/40 shadow-2xl space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-semibold text-white">
                  {selectedCitation.fileName}
                </span>
                <span className="text-[11px] px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">
                  Chunk #{selectedCitation.chunkIndex}
                </span>
                <span className="text-[11px] font-mono text-emerald-400">
                  {(selectedCitation.score * 100).toFixed(1)}% cosine similarity
                </span>
              </div>
              <button
                onClick={() => setSelectedCitation(null)}
                className="p-1 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed bg-zinc-950/80 p-3 rounded-xl border border-zinc-800/80">
              &ldquo;{selectedCitation.snippet}&rdquo;
            </p>
          </div>
        </div>
      )}

      {/* Floating Input Bar */}
      <form onSubmit={handleSend} className="p-4 border-t border-zinc-800/80 bg-zinc-950/80 backdrop-blur-xl z-10">
        <div className="max-w-3xl mx-auto flex gap-3">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              activeDocName
                ? `Ask a question about ${activeDocName}...`
                : 'Ask a question grounded in your uploaded PDFs...'
            }
            className="flex-1 px-4 py-3 bg-zinc-900/90 border border-zinc-800 rounded-xl text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/30 transition"
          />
          <button
            type="submit"
            disabled={isLoading || !input.trim()}
            className="px-5 py-3 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 disabled:opacity-40 text-white rounded-xl text-sm font-medium shadow-lg shadow-emerald-600/20 transition-all flex items-center gap-2 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>Send</span>
          </button>
        </div>
      </form>
    </main>
  );
}
