import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const respond = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);

    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return respond({ error: "Unauthorized" }, 401);

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return respond({ error: "Invalid session" }, 401);

    const adminClient = createClient(url, serviceKey);
    const { data: adminProfile, error: adminErr } = await adminClient
      .from("profiles")
      .select("role, is_active")
      .eq("id", user.id)
      .single();

    if (adminErr || adminProfile?.role !== "admin" || adminProfile?.is_active === false) {
      return respond({ error: "Administrator access required" }, 403);
    }

    const { action, user_id, password, is_active } = await req.json();
    if (!user_id || typeof user_id !== "string") {
      return respond({ error: "Missing student user_id" }, 400);
    }

    const { data: targetProfile, error: targetErr } = await adminClient
      .from("profiles")
      .select("id, role")
      .eq("id", user_id)
      .single();

    if (targetErr || !targetProfile || targetProfile.role !== "student") {
      return respond({ error: "Student account not found" }, 404);
    }

    if (action === "reset_password") {
      if (typeof password !== "string" || password.length < 8) {
        return respond({ error: "Password must be at least 8 characters" }, 400);
      }
      const { error } = await adminClient.auth.admin.updateUserById(user_id, { password });
      if (error) return respond({ error: error.message }, 400);
      return respond({ success: true });
    }

    if (action === "set_active") {
      const nextActive = Boolean(is_active);
      const { error: authUpdateErr } = await adminClient.auth.admin.updateUserById(user_id, {
        ban_duration: nextActive ? "none" : "876000h",
      });
      if (authUpdateErr) return respond({ error: authUpdateErr.message }, 400);

      const { error: profErr } = await adminClient
        .from("profiles")
        .update({ is_active: nextActive })
        .eq("id", user_id);
      if (profErr) return respond({ error: profErr.message }, 500);

      return respond({ success: true, is_active: nextActive });
    }

    return respond({ error: "Unsupported action" }, 400);
  } catch {
    return respond({ error: "Unexpected server error" }, 500);
  }
});
