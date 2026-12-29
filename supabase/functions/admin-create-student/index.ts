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
    if (req.method !== "POST") {
      return respond({ error: "Method not allowed" }, 405);
    }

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

    const { data: profile, error: profileError } = await adminClient
      .from("profiles")
      .select("role, is_active")
      .eq("id", user.id)
      .single();

    if (profileError || profile?.role !== "admin" || profile?.is_active === false) {
      return respond({ error: "Administrator access required" }, 403);
    }

    const { code, password, name } = await req.json();
    const studentCode = String(code || "").trim().toUpperCase();
    const studentName = String(name || "").trim();

    if (!/^[A-Z0-9-]{4,24}$/.test(studentCode)) {
      return respond({ error: "Invalid student code (use 4-24 letters, numbers, or hyphens)" }, 400);
    }
    if (typeof password !== "string" || password.length < 8) {
      return respond({ error: "Password must be at least 8 characters" }, 400);
    }
    if (!studentName || studentName.length > 80) {
      return respond({ error: "Enter a valid student name" }, 400);
    }

    const email = `${studentCode.toLowerCase()}@students.classtrack.invalid`;

    const { data: existing } = await adminClient
      .from("profiles")
      .select("id")
      .eq("student_code", studentCode)
      .maybeSingle();

    if (existing) return respond({ error: "Student code already exists" }, 409);

    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        display_name: studentName,
        student_code: studentCode,
      },
    });

    if (createError || !created.user) {
      return respond({ error: createError?.message || "Could not create account" }, 400);
    }

    const { error: updateError } = await adminClient
      .from("profiles")
      .update({
        display_name: studentName,
        role: "student",
        student_code: studentCode,
        is_active: true,
      })
      .eq("id", created.user.id);

    if (updateError) {
      await adminClient.auth.admin.deleteUser(created.user.id);
      return respond({ error: "Could not finish student profile creation" }, 500);
    }

    return respond({
      success: true,
      student: { name: studentName, code: studentCode },
    });
  } catch {
    return respond({ error: "Unexpected server error" }, 500);
  }
});
