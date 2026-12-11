"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { authApi, User } from "@/lib/api";
import { AuthScreen } from "@/components/AuthScreen";
import { Workspace } from "@/components/Workspace";

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    authApi
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={setUser} />;
  }

  return <Workspace user={user} onLogout={() => setUser(null)} />;
}