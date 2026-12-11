"use client";

import { useEffect, useRef, useState } from "react";
import {
  Upload,
  FileText,
  Trash2,
  RefreshCw,
  LogOut,
  Send,
  Loader2,
  AlertTriangle,
  BookOpen,
  X,
  Table as TableIcon,
  CheckCircle2,
} from "lucide-react";
import {
  authApi,
  chatApi,
  docsApi,
  ChatMessage,
  Citation,
  DocumentItem,
  User,
} from "@/lib/api";
import { MarkdownContent } from "./MarkdownContent";

interface WorkspaceProps {
  user: User;
  onLogout: () => void;
}

export function Workspace({ user, onLogout }: WorkspaceProps) {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadingLabel, setUploadingLabel] = useState("");
  const [statusBanner, setStatusBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);

  const [activeCitation, setActiveCitation] = useState<Citation | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<DocumentItem | null>(null);

  const newFileInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadDocuments();
  }, []);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, asking]);

  async function loadDocuments() {
    setLoadingDocs(true);
    try {
      const res = await docsApi.list();
      setDocuments(res.documents);
    } catch (err: any) {
      setStatusBanner({
        type: "error",
        text: err.message || "Failed to load documents.",
      });
    } finally {
      setLoadingDocs(false);
    }
  }

  async function handleFileUpload(file: File, targetDoc?: DocumentItem | null) {
    setUploading(true);
    setUploadingLabel(
      targetDoc
        ? `Replacing ${targetDoc.title} with ${file.name}...`
        : `Indexing ${file.name} (extracting text & tables)...`
    );
    setStatusBanner(null);

    try {
      const res = await docsApi.upload(file, targetDoc?.id);
      await loadDocuments();

      setStatusBanner({
        type: "success",
        text: res.isNewVersion
          ? `Updated "${res.document.title}" to v${res.document.currentVersion} (${res.document.chunkCount} chunks). Previous version deactivated.`
          : `Indexed "${res.document.title}" (v1, ${res.document.chunkCount} chunks).`,
      });
    } catch (err: any) {
      setStatusBanner({
        type: "error",
        text: err.message || "Upload failed.",
      });
    } finally {
      setUploading(false);
      setUploadingLabel("");
      setReplaceTarget(null);
      if (newFileInputRef.current) newFileInputRef.current.value = "";
      if (replaceFileInputRef.current) replaceFileInputRef.current.value = "";
    }
  }

  async function handleDelete(doc: DocumentItem) {
    const ok = window.confirm(
      `Permanently delete "${doc.title}" (all versions and indexed chunks)? This cannot be undone.`
    );
    if (!ok) return;

    setStatusBanner(null);
    try {
      await docsApi.remove(doc.id);
      setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
      if (activeCitation?.documentId === doc.id) {
        setActiveCitation(null);
      }
      setStatusBanner({
        type: "success",
        text: `Permanently deleted "${doc.title}" and wiped all associated chunks.`,
      });
    } catch (err: any) {
      setStatusBanner({
        type: "error",
        text: err.message || "Delete failed.",
      });
    }
  }

  async function handleAsk(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || asking) return;

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmed,
    };

    const nextHistory = messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, userMsg]);
    setQuestion("");
    setAsking(true);

    try {
      const res = await chatApi.ask(trimmed, nextHistory);
      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: res.answer,
        citations: res.citations,
        abstained: res.abstained,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: `Error: ${err.message || "Could not answer right now."}`,
          abstained: true,
        },
      ]);
    } finally {
      setAsking(false);
    }
  }

  async function handleLogout() {
    await authApi.logout().catch(() => {});
    onLogout();
  }

  function formatBytes(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  return (
    <div className="flex h-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* Hidden file inputs */}
      <input
        ref={newFileInputRef}
        type="file"
        accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFileUpload(f, null);
        }}
      />
      <input
        ref={replaceFileInputRef}
        type="file"
        accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && replaceTarget) handleFileUpload(f, replaceTarget);
        }}
      />

      {/* LEFT SIDEBAR: Documents */}
      <aside className="flex w-80 shrink-0 flex-col border-r border-slate-800 bg-slate-900/60">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
              <FileText className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-white">DocVault RAG</h1>
              <p className="max-w-[150px] truncate text-[11px] text-slate-400">
                {user.email}
              </p>
            </div>
          </div>
          <button
            onClick={handleLogout}
            title="Sign out"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4">
          <button
            disabled={uploading}
            onClick={() => newFileInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            {uploading ? "Processing..." : "Upload Document"}
          </button>
          <p className="mt-2 text-center text-[11px] text-slate-500">
            PDF (tables supported), TXT, or Markdown · Max 15 MB
          </p>

          {uploadingLabel && (
            <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
              {uploadingLabel}
            </div>
          )}

          {statusBanner && (
            <div
              className={`mt-3 flex items-start gap-2 rounded-lg border p-2.5 text-xs ${
                statusBanner.type === "success"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                  : "border-red-500/30 bg-red-500/10 text-red-200"
              }`}
            >
              {statusBanner.type === "success" ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <span className="flex-1">{statusBanner.text}</span>
              <button
                onClick={() => setStatusBanner(null)}
                className="text-current opacity-60 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-4">
          <div className="mb-2 px-1 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
            Your Private Vault ({documents.length})
          </div>

          {loadingDocs ? (
            <div className="flex items-center justify-center py-10 text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : documents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
              No documents yet. Upload a PDF, policy, or contract to begin.
            </div>
          ) : (
            <div className="space-y-2.5">
              {documents.map((doc) => (
                <div
                  key={doc.id}
                  className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 transition hover:border-slate-700"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="truncate text-xs font-semibold text-slate-100"
                          title={doc.title}
                        >
                          {doc.title}
                        </span>
                        <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          v{doc.currentVersion}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {doc.chunkCount} chunks · {formatBytes(doc.fileSize)}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        disabled={uploading}
                        title="Upload newer version (replaces old answers)"
                        onClick={() => {
                          setReplaceTarget(doc);
                          replaceFileInputRef.current?.click();
                        }}
                        className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-amber-300 disabled:opacity-40"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        disabled={uploading}
                        title="Permanently delete document"
                        onClick={() => handleDelete(doc)}
                        className="rounded-md p-1.5 text-slate-400 transition hover:bg-red-500/15 hover:text-red-400 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {doc.summary && (
                    <p className="mt-2 line-clamp-3 border-t border-slate-800/80 pt-2 text-[11px] leading-relaxed text-slate-400">
                      {doc.summary}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* CENTER: Chat Area */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-800 px-6 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Document Q&amp;A
            </h2>
            <p className="text-xs text-slate-400">
              Answers are grounded strictly in your active documents with
              clickable citations.
            </p>
          </div>
          {messages.length > 0 && (
            <button
              onClick={() => {
                setMessages([]);
                setActiveCitation(null);
              }}
              className="rounded-lg border border-slate-800 px-3 py-1.5 text-xs text-slate-400 transition hover:border-slate-700 hover:text-white"
            >
              Clear Chat
            </button>
          )}
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-6">
          {messages.length === 0 ? (
            <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-amber-400 ring-1 ring-slate-800">
                <BookOpen className="h-6 w-6" />
              </div>
              <h3 className="text-base font-semibold text-white">
                Ask anything about your uploaded documents
              </h3>
              <p className="mt-1.5 text-sm text-slate-400">
                Every claim links back to the exact file, version, and page. If
                an answer isn&apos;t in your files, the assistant will say so
                instead of guessing.
              </p>
              {documents.length > 0 && (
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  {[
                    "Summarize the key numbers or terms across my documents",
                    "What tables or pricing figures are included?",
                    "Are there any deadlines, penalties, or notice periods?",
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      onClick={() => setQuestion(prompt)}
                      className="rounded-full border border-slate-800 bg-slate-900 px-3.5 py-1.5 text-xs text-slate-300 transition hover:border-amber-500/40 hover:text-white"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${
                    msg.role === "user" ? "justify-end" : "justify-start"
                  }`}
                >
                  {msg.role === "user" ? (
                    <div className="max-w-[80%] rounded-2xl bg-amber-500 px-4 py-2.5 text-sm font-medium text-slate-950">
                      {msg.content}
                    </div>
                  ) : (
                    <div className="w-full max-w-[90%] rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
                      {msg.abstained && (
                        <div className="mb-3 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          Insufficient evidence in your uploaded documents —
                          refused to guess.
                        </div>
                      )}

                      <MarkdownContent content={msg.content} />

                      {msg.citations && msg.citations.length > 0 && (
                        <div className="mt-4 border-t border-slate-800 pt-3">
                          <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                            Sources (click to inspect exact quote)
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {msg.citations.map((cit) => {
                              const isSelected =
                                activeCitation?.sourceId === cit.sourceId &&
                                activeCitation?.excerpt === cit.excerpt;
                              return (
                                <button
                                  key={`${cit.documentId}-${cit.sourceId}`}
                                  onClick={() => setActiveCitation(cit)}
                                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                                    isSelected
                                      ? "border-amber-400 bg-amber-500/20 text-amber-200"
                                      : "border-slate-700 bg-slate-950 text-slate-300 hover:border-amber-500/50 hover:text-white"
                                  }`}
                                >
                                  <span className="font-bold text-amber-400">
                                    [{cit.sourceId}]
                                  </span>
                                  <span className="max-w-[160px] truncate">
                                    {cit.documentTitle}
                                  </span>
                                  <span className="text-slate-500">
                                    v{cit.versionNumber} · p.{cit.pageNumber}
                                  </span>
                                  {cit.contentType === "table" && (
                                    <TableIcon className="h-3 w-3 text-emerald-400" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {asking && (
                <div className="flex items-center gap-2.5 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                  Searching your active documents and verifying citations...
                </div>
              )}
              <div ref={chatBottomRef} />
            </div>
          )}
        </div>

        {/* Chat Input */}
        <form
          onSubmit={handleAsk}
          className="border-t border-slate-800 bg-slate-950 px-6 py-4"
        >
          <div className="mx-auto flex max-w-3xl items-center gap-3">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={asking}
              placeholder={
                documents.length === 0
                  ? "Upload a document on the left first..."
                  : "Ask a specific question about your documents..."
              }
              className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-400 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={asking || !question.trim()}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-slate-950 transition hover:bg-amber-400 disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </form>
      </main>

      {/* RIGHT DRAWER: Source Citation Inspector */}
      {activeCitation && (
        <aside className="flex w-96 shrink-0 flex-col border-l border-slate-800 bg-slate-900/90">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
            <div className="flex items-center gap-2">
              <span className="rounded bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-300">
                [{activeCitation.sourceId}]
              </span>
              <h3 className="text-sm font-semibold text-white">
                Source Evidence
              </h3>
            </div>
            <button
              onClick={() => setActiveCitation(null)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            <div className="mb-4 space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Document</span>
                <span className="truncate font-medium text-slate-100">
                  {activeCitation.documentTitle}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Version</span>
                <span className="font-medium text-amber-300">
                  v{activeCitation.versionNumber} (Active)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Page</span>
                <span className="font-medium text-slate-200">
                  Page {activeCitation.pageNumber}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Chunk Type</span>
                <span className="font-medium text-emerald-300 capitalize">
                  {activeCitation.contentType}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Semantic Match</span>
                <span className="font-mono text-slate-300">
                  {(activeCitation.similarity * 100).toFixed(1)}%
                </span>
              </div>
            </div>

            <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
              Exact Indexed Excerpt
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5">
              <MarkdownContent content={activeCitation.excerpt} />
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}