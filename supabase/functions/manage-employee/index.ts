// Supabase Edge Function: manage-employee
// Allows authenticated SUPER_ADMIN to create employee accounts or reset passwords
// without ever exposing SUPABASE_SERVICE_ROLE_KEY to the frontend.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Verify caller is an active SUPER_ADMIN
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: callerProfile } = await adminClient
      .from('user_profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .single();

    if (!callerProfile || callerProfile.role !== 'SUPER_ADMIN' || !callerProfile.is_active) {
      return new Response(JSON.stringify({ error: 'Hanya Super Admin yang berwenang.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const { action } = body;

    if (action === 'create') {
      const { username, password, full_name, branch_id, default_shift, phone } = body;
      const cleanUsername = String(username || '').trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
        return new Response(JSON.stringify({ error: 'Username harus 3-32 karakter (huruf kecil, angka, titik, garis bawah).' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (!password || String(password).length < 8) {
        return new Response(JSON.stringify({ error: 'Password minimal 8 karakter.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (!branch_id) {
        return new Response(JSON.stringify({ error: 'Cabang wajib dipilih untuk karyawan.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const email = `${cleanUsername}@brilink.local`;
      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password: String(password),
        email_confirm: true,
      });

      if (createErr || !created.user) {
        return new Response(JSON.stringify({ error: createErr?.message || 'Gagal membuat akun auth.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { error: profileErr } = await adminClient.from('user_profiles').insert({
        id: created.user.id,
        username: cleanUsername,
        full_name: String(full_name || cleanUsername).trim(),
        role: 'EMPLOYEE',
        branch_id,
        default_shift: default_shift || 'MORNING',
        phone: String(phone || '').trim(),
        is_active: true,
      });

      if (profileErr) {
        await adminClient.auth.admin.deleteUser(created.user.id);
        return new Response(JSON.stringify({ error: profileErr.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      await adminClient.from('employee_assignments').insert({
        user_id: created.user.id,
        branch_id,
        shift_type: default_shift || 'MORNING',
        is_active: true,
      });

      await adminClient.from('audit_logs').insert({
        user_id: user.id,
        branch_id,
        action: 'EMPLOYEE_CREATED',
        entity_table: 'user_profiles',
        entity_id: created.user.id,
        details: { username: cleanUsername, full_name, default_shift },
      });

      return new Response(JSON.stringify({ id: created.user.id, username: cleanUsername }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'reset_password') {
      const { user_id, new_password } = body;
      if (!user_id || !new_password || String(new_password).length < 8) {
        return new Response(JSON.stringify({ error: 'Password baru minimal 8 karakter.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const { error } = await adminClient.auth.admin.updateUserById(user_id, {
        password: String(new_password),
      });
      if (error) {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      await adminClient.from('audit_logs').insert({
        user_id: user.id,
        action: 'EMPLOYEE_PASSWORD_RESET',
        entity_table: 'user_profiles',
        entity_id: user_id,
        details: {},
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Aksi tidak dikenal.' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
