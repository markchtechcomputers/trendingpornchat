import { trpc } from "@/lib/trpc";
import { signInWithGoogle, signInWithPassword, signOut, signUp } from "@/lib/supabaseAuth";
import { useCallback, useEffect } from "react";

type UseAuthOptions = { redirectOnUnauthenticated?: boolean; redirectPath?: string };

export function useAuth(_options?: UseAuthOptions) {
  const utils = trpc.useUtils();
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false, refetchOnWindowFocus: true });
  const logoutMutation = trpc.auth.logout.useMutation();
  useEffect(() => {
    const refresh = () => { void utils.auth.me.refetch(); };
    window.addEventListener("tp-chat-auth-change", refresh);
    return () => window.removeEventListener("tp-chat-auth-change", refresh);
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
    signInWithPassword: async (email: string, password: string) => {
      await signInWithPassword(email, password);
      await utils.auth.me.invalidate();
    },
    signUp: async (email: string, password: string, captchaToken: string) => {
      const signedIn = await signUp(email, password, captchaToken);
      if (signedIn) await utils.auth.me.invalidate();
      return signedIn;
    },
  };
}
