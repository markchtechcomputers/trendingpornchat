import { trpc } from "@/lib/trpc";
import { currentSession, signInWithPassword, signOut, signUp, requestPasswordReset, updatePassword } from "@/lib/supabaseAuth";
import { useCallback, useEffect, useState } from "react";

const CACHED_MEMBER_KEY = "tp-chat-last-known-member";

type UseAuthOptions = { redirectOnUnauthenticated?: boolean; redirectPath?: string };

export function useAuth(_options?: UseAuthOptions) {
  const utils = trpc.useUtils();
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: 2, retryDelay: attempt => Math.min(800 * (attempt + 1), 2000), refetchOnWindowFocus: true, refetchOnReconnect: true, refetchInterval: 120_000, refetchIntervalInBackground: false });
  type Member = NonNullable<typeof meQuery.data>;
  const [cachedMember, setCachedMember] = useState<Member | null>(() => {
    if (typeof window === "undefined" || !currentSession()) return null;
    try { return JSON.parse(localStorage.getItem(CACHED_MEMBER_KEY) || "null") as Member | null; }
    catch { return null; }
  });
  const logoutMutation = trpc.auth.logout.useMutation();
  const savedSession = currentSession();
  const matchingCachedMember = savedSession && cachedMember?.openId === `supabase_${savedSession.user.id}` ? cachedMember : null;

  // Keep the last confirmed member profile alongside the saved Supabase
  // session. If the auth API briefly fails on app startup, reopen the
  // community immediately instead of showing the sign-in screen again.
  useEffect(() => {
    if (meQuery.data) {
      setCachedMember(meQuery.data);
      try { localStorage.setItem(CACHED_MEMBER_KEY, JSON.stringify(meQuery.data)); } catch {}
    }
  }, [meQuery.data]);

  useEffect(() => {
    const syncSession = () => {
      if (!currentSession()) {
        setCachedMember(null);
        try { localStorage.removeItem(CACHED_MEMBER_KEY); } catch {}
      }
    };
    window.addEventListener("tp-chat-auth-change", syncSession);
    window.addEventListener("storage", syncSession);
    return () => {
      window.removeEventListener("tp-chat-auth-change", syncSession);
      window.removeEventListener("storage", syncSession);
    };
  }, []);
  const refreshProfile = useCallback(async () => {
    // Supabase saves the session before this runs. The first authenticated
    // request also creates/synchronizes the matching Trending Now member row.
    // Retry transient database/network delays instead of failing after one
    // empty response, which is especially common immediately after Google
    // creates a new Supabase account.
    let lastResult: Awaited<ReturnType<typeof meQuery.refetch>> | null = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        lastResult = await meQuery.refetch();
        if (lastResult.data) return lastResult;
      } catch (error) {
        console.warn("[Auth] Member profile sync attempt failed:", error);
      }
      if (attempt < 7) await new Promise(resolve => window.setTimeout(resolve, 750));
    }
    return lastResult ?? meQuery.refetch();
  }, [meQuery.refetch]);

  useEffect(() => {
    const refresh = () => { void refreshProfile(); };
    window.addEventListener("tp-chat-auth-change", refresh);
    return () => window.removeEventListener("tp-chat-auth-change", refresh);
  }, [refreshProfile]);
  const logout = useCallback(async () => {
    signOut();
    utils.auth.me.setData(undefined, null);
    await utils.auth.me.invalidate();
  }, [utils]);
  return {
    user: meQuery.data ?? matchingCachedMember,
    loading: (meQuery.isLoading && !matchingCachedMember) || logoutMutation.isPending,
    error: meQuery.error ?? null,
    isAuthenticated: Boolean(meQuery.data ?? matchingCachedMember),
    refresh: refreshProfile,
    logout,
    requestPasswordReset,
    updatePassword,
    signInWithPassword: async (email: string, password: string, captchaToken: string) => {
      await signInWithPassword(email, password, captchaToken);
      await utils.auth.me.invalidate();
    },
    signUp: async (email: string, password: string, captchaToken: string) => {
      const signedIn = await signUp(email, password, captchaToken);
      if (signedIn) await utils.auth.me.invalidate();
      return signedIn;
    },
  };
}
