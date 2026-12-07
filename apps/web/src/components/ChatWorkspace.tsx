'use client';

import React, { useState, useMemo, useRef } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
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
} from 'lucide-react';
import { API_BASE_URL, Citation } from '@/lib/api';

interface ChatWorkspaceProps {
  token: string;
}

interface TurnTelemetry {
  cacheStatus: 'HIT' | 'MISS';
  latencyMs: number;
}

const STARTER_PROMPTS = [
  'Summarize the executive highlights and main conclusions from my documents.',
  'Extract all key technical specifications, metrics, or numbers mentioned.',
  'What risks, challenges, or limitations are outlined in these files?',
];

export default function ChatWorkspace({ token }: ChatWorkspaceProps) {
  const [sessionId, setSessionId] = useState(() => `session-${Date.now()}`);
  const [input, setInput] = useState('');
  const [citationsByTurn, setCitationsByTurn] = useState<Record<number, Citation[]>>({});
  const [telemetryByTurn, setTelemetryByTurn] = useState<Record<number, TurnTelemetry>>({});
  const [selectedCitation, setSelectedCitation] = useState<Citation | null>(null);
  const assistantTurnRef = useRef(0);

  const transport = useMemo(() => {
    return new DefaultChatTransport({
      api: `${API_BASE_URL}/chat`,
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: {
        sessionId,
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
  }, [token, sessionId]);

  const { messages, sendMessage, setMessages, status } = useChat({
    transport,
  });

  const isLoading = status === 'submitted' || status === 'streaming';

  function handleNewChat() {
    setMessages([]);
    setCitationsByTurn({});
    setTelemetryByTurn({});
    setSelectedCitation(null);
    assistantTurnRef.current = 0;
    setSessionId(`session-${Date.now()}`);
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

  let assistantRenderCounter = -1;

  return (
    <main className="flex-1 flex flex-col h-screen bg-[#070709] text-zinc-100 relative overflow-hidden">
      {/* Subtle Top Radial Glow */}
      <div className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[220px] bg-emerald-500/[0.06] blur-[100px]" />

      {/* Top Glass Header */}
      <header className="h-14 border-b border-zinc-800/80 px-6 flex items-center justify-between bg-zinc-950/70 backdrop-blur-xl z-10">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            <span>RAG Knowledge Assistant</span>
          </div>
          <span className="hidden sm:inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            gemini-3.5-flash-lite
          </span>
        </div>

        <button
          onClick={handleNewChat}
          className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 transition cursor-pointer"
        >
          <PlusCircle className="w-3.5 h-3.5 text-emerald-400" /> New Session
        </button>
      </header>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6 z-10">
        {messages.length === 0 ? (
          <div className="max-w-2xl mx-auto mt-14 space-y-8">
            <div className="text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-cyan-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-400 shadow-lg shadow-emerald-500/10">
                <Bot className="w-6 h-6" />
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                Query your organization&apos;s knowledge base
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
                  className="text-left p-4 rounded-xl bg-zinc-900/60 hover:bg-zinc-900 border border-zinc-800/80 hover:border-emerald-500/40 transition-all group cursor-pointer"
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
          messages.map((m) => {
            const isAssistant = m.role === 'assistant';
            if (isAssistant) assistantRenderCounter += 1;
            const turnCitations = isAssistant ? citationsByTurn[assistantRenderCounter] || [] : [];
            const telemetry = isAssistant ? telemetryByTurn[assistantRenderCounter] : undefined;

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

                <div className={`flex-1 space-y-2.5 ${!isAssistant ? 'text-right' : ''}`}>
                  {/* Telemetry Pill on Assistant Turn */}
                  {isAssistant && telemetry && (
                    <div className="flex items-center gap-2 text-[11px]">
                      {telemetry.cacheStatus === 'HIT' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/30 font-medium">
                          <Zap className="w-3 h-3" /> Semantic Cache HIT • {telemetry.latencyMs}ms
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 text-zinc-400 border border-zinc-800">
                          <Search className="w-3 h-3 text-emerald-400" /> Vector Search • {telemetry.latencyMs}ms
                        </span>
                      )}
                    </div>
                  )}

                  {/* Message Bubble */}
                  <div
                    className={`inline-block text-left px-4 py-3.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap shadow-sm ${
                      isAssistant
                        ? 'bg-zinc-900/90 border border-zinc-800/90 text-zinc-100'
                        : 'bg-gradient-to-r from-emerald-600 to-emerald-500 text-white shadow-emerald-600/10'
                    }`}
                  >
                    {textContent || (isAssistant && isLoading ? 'Searching vector index...' : '')}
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
                              className="text-left p-2.5 rounded-xl bg-zinc-900/70 hover:bg-zinc-900 border border-zinc-800/90 hover:border-emerald-500/40 transition flex items-center justify-between gap-2 cursor-pointer"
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
            placeholder="Ask a question grounded in your uploaded PDFs..."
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
