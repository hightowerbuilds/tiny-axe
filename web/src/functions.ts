// The relay's edge functions (supabase/functions/ta-remote-*), called as the
// signed-in viewer.

import { supabase } from "./auth.ts";

export async function call(fn: string, body: Record<string, unknown>): Promise<any> {
  if (!supabase) throw new Error("This site isn't set up to sign in yet.");
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (!error) return data;
  // The function's own reason, when it gave one.
  const reason = await (error as { context?: Response }).context?.json?.().catch(() => null);
  throw new Error(reason?.error ?? error.message);
}
