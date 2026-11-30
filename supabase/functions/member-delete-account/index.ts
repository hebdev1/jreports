// Deletes the signed-in member's own account ("Delete my account" on
// /account/profile).
//
// 1. Confirms who is calling from their own token.
// 2. Refuses team accounts: an owner removes team members in the admin first,
//    which keeps the "at least one owner" rule intact.
// 3. Refuses while a paid plan is active (added with plans): it must be
//    cancelled first, so nobody keeps being billed for a deleted account.
// 4. Deletes the auth user with the secret key, which never leaves this
//    function. The profile goes with it (on delete cascade); pledges and
//    payments stay for the team's records, unlinked (on delete set null).
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return reply(500, { error: 'not_configured' });

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return reply(401, { error: 'unauthorized' });

  const asCaller = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const { data: who, error: whoError } = await asCaller.auth.getUser(authorization.slice(7));
  if (whoError || !who.user) return reply(401, { error: 'unauthorized' });
  const userId = who.user.id;

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: team, error: teamError } = await admin.from('admin_members').select('user_id').eq('user_id', userId).maybeSingle();
  if (teamError) return reply(502, { error: 'check_failed' });
  if (team) return reply(403, { error: 'team_member' });

  // A monthly plan or gift still running must be cancelled first.
  const { count: running, error: runningError } = await admin
    .from('support_pledges')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('frequency', 'monthly')
    .eq('status', 'paid');
  if (runningError) return reply(502, { error: 'check_failed' });
  if ((running ?? 0) > 0) return reply(409, { error: 'active_membership' });

  const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
  if (deleteError) return reply(502, { error: 'delete_failed' });
  return reply(200, { ok: true });
});
