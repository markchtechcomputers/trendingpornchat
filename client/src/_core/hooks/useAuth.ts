import { trpc } from "@/lib/trpc";
import { signInWithGoogle, signInWithPassword, signOut, signUp, requestPasswordReset: async (email: string, captchaToken: string) => requestPasswordReset(email, captchaToken), updatePassword } from "@/lib/supabaseAuth";
import { useCallback, useEffect } from "react";

type UseAuthOptions = { redirectOnUnauthenticated?: boolean; redirectPath?: string };

export function useAuth(_options?: UseAuthOptions) {
  const utils = trpc.useUtils();
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false, refetchOnWindowFocus: true, refetchOnReconnect: true, refetchInterval: 120_000, refetchIntervalInBackground: false });
  const logoutMutation = trpc.auth.logout.useMutation();
  useEffect(() => {
    let refreshing = false;
    let active = true;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        // The Supabase session is saved before this event fires. Give the
        // server a few chances to create/read the matching chat member row.
        for (let attempt = 0; attempt < 5 && active; attempt++) {
          const result = await meQuery.refetch();
          if (result.data) break;
          if (attempt < 4) await new Promise(resolve => window.setTimeout(resolve, 600));
        }
      } finally {
        refreshing = false;
      }
    };
    window.addEventListener("tp-chat-auth-change", refresh);
    return () => {
      active = false;
      window.removeEventListener("tp-chat-auth-change", refresh);
    };
  }, [utils]);
  const logout = useCallback(async () => {
    signOut();
    utils.auth.me.setData(undefined, null);
    await utils.auth.me.invalidate();
  }, [utils]);
  return {
    user: meQuery.data ?? null,
    loading: meQuery.isLoading || logoutMutation.isPending,
    error: meQuery.error ?? null,
    isAuthenticated: Boolean(meQuery.data),
    refresh: () => meQuery.refetch(),
    logout,
    signInWithGoogle,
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
