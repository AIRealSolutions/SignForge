import { isUuid } from "../../../../lib/quotes";
import { createSupabaseServerClient, getCurrentUser } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * The job file for the Linux engine (`signforge-engine import <file>`) or the
 * Virtual Cutter. Row-level security limits it to the job's own shop.
 */
export async function GET(_request, { params }) {
  const { id } = await params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const supabase = await createSupabaseServerClient();
  const user = await getCurrentUser(supabase);
  if (!user) return new Response("Sign in first", { status: 401 });
  const { data, error } = await supabase.from("production_jobs").select("job_code, job").eq("id", id).maybeSingle();
  if (error) return new Response(error.message, { status: 500 });
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(JSON.stringify(data.job, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${data.job_code}.production-job.json"`,
      "cache-control": "private, no-store",
    },
  });
}
