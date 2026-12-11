// Empty string means requests go to /api/... on the same origin,
// and Next.js proxies them cleanly to Express (prevents third-party cookie blocking).
export const API_URL = "";

export interface User {
  id: string;
  email: string;
}

export interface DocumentItem {
  id: string;
  title: string;
  currentVersion: number;
  updatedAt?: string;
  filename: string;
  fileSize: number;
  summary: string | null;
  chunkCount: number;
}

export interface Citation {
  sourceId: number;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  pageNumber: number;
  contentType: "text" | "table";
  excerpt: string;
  similarity: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
  abstained?: boolean;
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isFormData = options.body instanceof FormData;

  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    // CRITICAL: sends and receives the HTTP-only JWT cookie between :3000 and :4000
    credentials: "include",
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(options.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

// --- Auth ---
export const authApi = {
  me: () => apiFetch<{ user: User }>("/api/auth/me"),
  signup: (email: string, password: string) =>
    apiFetch<{ user: User }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  login: (email: string, password: string) =>
    apiFetch<{ user: User }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  logout: () => apiFetch<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
};

// --- Documents ---
export const docsApi = {
  list: () => apiFetch<{ documents: DocumentItem[] }>("/api/documents"),
  upload: (file: File, documentId?: string) => {
    const form = new FormData();
    form.append("file", file);
    if (documentId) {
      form.append("documentId", documentId);
    }
    return apiFetch<{ document: DocumentItem; isNewVersion: boolean }>(
      "/api/documents/upload",
      {
        method: "POST",
        body: form,
      }
    );
  },
  remove: (id: string) =>
    apiFetch<{ deleted: boolean; id: string }>(`/api/documents/${id}`, {
      method: "DELETE",
    }),
};

// --- Chat ---
export const chatApi = {
  ask: (question: string, history: { role: "user" | "assistant"; content: string }[]) =>
    apiFetch<{ answer: string; citations: Citation[]; abstained: boolean }>(
      "/api/chat",
      {
        method: "POST",
        body: JSON.stringify({ question, history }),
      }
    ),
};