import { useEffect, useState } from "react";
import { ConvexHttpClient } from "convex/browser";
import { useConvexAuth, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type { FunctionReference, FunctionArgs, FunctionReturnType } from "convex/server";

const http = new ConvexHttpClient(import.meta.env.VITE_CONVEX_URL as string);

/** The last answer to each query, so a page opened again shows it at once while the live one loads. */
const last = new Map<string, unknown>();
/** The live socket has already failed to answer once, so don't make the reader wait for it again. */
let quiet = false;

/**
 * useQuery, but if the live socket hasn't answered within a few seconds (some proxies and
 * networks block WebSockets) it falls back to polling the same public query over HTTP.
 */
export function useLiveQuery<Q extends FunctionReference<"query">>(query: Q, args: FunctionArgs<Q>) {
  const live = useQuery(query, args);
  const key = getFunctionName(query) + JSON.stringify(args);
  const [fallback, setFallback] = useState(() => last.get(key) as FunctionReturnType<Q> | undefined);
  useEffect(() => {
    if (live !== undefined) {
      last.set(key, live);
      quiet = false;
      return;
    }
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const v = await http.query(query, args);
        last.set(key, v);
        if (!stop) setFallback(v);
      } catch {
        /* keep waiting for the socket */
      }
      if (!stop) timer = setTimeout(poll, 4000);
    };
    timer = setTimeout(() => ((quiet = true), void poll()), quiet ? 0 : 3000);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, key]);
  return live ?? fallback;
}

/** Convex auth state that stops showing "loading" after a few seconds, so the Sign in button always appears. */
export function useSettledAuth() {
  const auth = useConvexAuth();
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!auth.isLoading) return setLate(false);
    const t = setTimeout(() => setLate(true), 6000);
    return () => clearTimeout(t);
  }, [auth.isLoading]);
  return { isLoading: auth.isLoading && !late, isAuthenticated: auth.isAuthenticated };
}

/** Run a mutation over HTTP with the user's token, for when the live socket can't connect. */
export async function httpMutation<M extends FunctionReference<"mutation">>(
  mutation: M,
  args: FunctionArgs<M>,
  token: string,
): Promise<FunctionReturnType<M>> {
  const client = new ConvexHttpClient(import.meta.env.VITE_CONVEX_URL as string);
  client.setAuth(token);
  return client.mutation(mutation, args);
}
