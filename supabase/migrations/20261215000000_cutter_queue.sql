-- Send to cutter over the internet.
--
-- A shop adds its cutter (the Raspberry Pi next to the GS-24) in Settings and
-- gets a cutter key once. The Pi keeps the key and asks for new jobs; it never
-- holds a person's password or the Supabase secret key. Staff send approved
-- jobs from the Design Studio. The Pi still cuts nothing until someone at the
-- cutter types the job ID to approve it.

create table public.cutters (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  -- SHA-256 of the cutter key; the key itself is shown once and never stored.
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  last_seen_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, id)
);

create table public.cutter_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  cutter_id uuid not null,
  job_code text not null check (job_code ~ '^SF-[A-Z0-9-]{4,40}$'),
  job jsonb not null,
  artwork_sha256 text not null check (artwork_sha256 ~ '^[a-f0-9]{64}$'),
  status text not null default 'sent'
    check (status in ('sent', 'received', 'running', 'completed', 'failed', 'canceled')),
  note text check (note is null or length(note) <= 500),
  sent_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, job_code),
  foreign key (organization_id, cutter_id) references public.cutters (organization_id, id) on delete cascade
);
create index cutter_jobs_cutter_status_idx on public.cutter_jobs (cutter_id, status, created_at);
create trigger cutter_jobs_updated_at before update on public.cutter_jobs
  for each row execute function public.set_updated_at();

alter table public.cutters enable row level security;
alter table public.cutter_jobs enable row level security;
-- Members see their shop's cutters and jobs; every change goes through the functions below.
create policy "organization members read" on public.cutters for select to authenticated
  using (public.is_org_member(organization_id));
create policy "organization members read" on public.cutter_jobs for select to authenticated
  using (public.is_org_member(organization_id));

create or replace function public.cutter_key_hash(p_key text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
$$;

-- Owner or admin adds a cutter. Returns the cutter key: shown once, never stored.
create or replace function public.add_cutter(p_org uuid, p_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  new_key text;
begin
  if not public.has_org_role(p_org, array['owner', 'admin']::public.member_role[]) then
    raise exception 'Only the owner or an admin can add a cutter.';
  end if;
  if (select count(*) from public.cutters where organization_id = p_org) >= 10 then
    raise exception 'A shop can have 10 cutters at most.';
  end if;
  new_key := 'sfc_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.cutters (organization_id, name, token_hash, created_by)
  values (p_org, left(trim(coalesce(p_name, '')), 60), public.cutter_key_hash(new_key), auth.uid());
  return new_key;
end;
$$;

create or replace function public.remove_cutter(p_cutter uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
begin
  select organization_id into org from public.cutters where id = p_cutter;
  if org is null or not public.has_org_role(org, array['owner', 'admin']::public.member_role[]) then
    raise exception 'Only the owner or an admin can remove a cutter.';
  end if;
  delete from public.cutters where id = p_cutter;
end;
$$;

-- Staff send an approved job to one of their shop's cutters.
create or replace function public.send_cutter_job(p_cutter uuid, p_job jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c public.cutters;
  code text := p_job ->> 'jobId';
  digest text := lower(p_job #>> '{artwork,sha256}');
  existing public.cutter_jobs;
  new_id uuid;
begin
  select * into c from public.cutters where id = p_cutter;
  if c.id is null or not public.is_org_member(c.organization_id) then
    raise exception 'Unknown cutter.';
  end if;
  if p_job is null or jsonb_typeof(p_job) <> 'object' or octet_length(p_job::text) > 4000000 then
    raise exception 'That job is too large or not a job.';
  end if;
  if code is null or code !~ '^SF-[A-Z0-9-]{4,40}$' then
    raise exception 'The job has no valid job ID.';
  end if;
  if digest is null or digest !~ '^[a-f0-9]{64}$' then
    raise exception 'The job has no artwork checksum.';
  end if;
  if p_job #>> '{approval,status}' is distinct from 'approved' then
    raise exception 'Only approved artwork can go to a cutter. Tick "Customer approved" and say who approved it.';
  end if;
  select * into existing from public.cutter_jobs where organization_id = c.organization_id and job_code = code;
  if existing.id is not null then
    if existing.status in ('received', 'running', 'completed') then
      raise exception 'Job % is already at the cutter (%).', code, existing.status;
    end if;
    update public.cutter_jobs
       set cutter_id = c.id, job = p_job, artwork_sha256 = digest, status = 'sent', note = null, sent_by = auth.uid()
     where id = existing.id;
    return existing.id;
  end if;
  insert into public.cutter_jobs (organization_id, cutter_id, job_code, job, artwork_sha256, sent_by)
  values (c.organization_id, c.id, code, p_job, digest, auth.uid())
  returning id into new_id;
  return new_id;
end;
$$;

-- Staff take back a job the cutter has not picked up yet.
create or replace function public.cancel_cutter_job(p_job uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  j public.cutter_jobs;
begin
  select * into j from public.cutter_jobs where id = p_job;
  if j.id is null or not public.is_org_member(j.organization_id) then
    raise exception 'Unknown job.';
  end if;
  if j.status <> 'sent' then
    raise exception 'The cutter already has this job. Cancel it at the cutter.';
  end if;
  update public.cutter_jobs set status = 'canceled', note = 'taken back before the cutter picked it up' where id = p_job;
end;
$$;

-- ---- what the cutter itself calls, with its key (no login) ----------------

create or replace function public.cutter_for_key(p_key text)
returns public.cutters language plpgsql security definer set search_path = '' as $$
declare
  c public.cutters;
begin
  select * into c from public.cutters where token_hash = public.cutter_key_hash(p_key);
  if c.id is null then
    raise exception 'Unknown cutter key. Add the cutter again in SignForge Settings.';
  end if;
  update public.cutters set last_seen_at = now() where id = c.id;
  return c;
end;
$$;

-- Checks a key and says which shop and cutter it belongs to.
create or replace function public.cutter_hello(p_key text)
returns table (shop_name text, cutter_name text) language plpgsql security definer set search_path = '' as $$
declare
  c public.cutters := public.cutter_for_key(p_key);
begin
  return query select o.name, c.name from public.organizations o where o.id = c.organization_id;
end;
$$;

-- New jobs for this cutter, oldest first. Nothing changes until the cutter reports back.
create or replace function public.cutter_pull(p_key text)
returns table (job_code text, job jsonb) language plpgsql security definer set search_path = '' as $$
declare
  c public.cutters := public.cutter_for_key(p_key);
begin
  return query
    select j.job_code, j.job from public.cutter_jobs j
     where j.cutter_id = c.id and j.status = 'sent'
     order by j.created_at
     limit 20;
end;
$$;

-- The cutter reports what happened to a job. Returns false for a job it does not have.
create or replace function public.cutter_report(p_key text, p_job_code text, p_status text, p_note text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  c public.cutters := public.cutter_for_key(p_key);
begin
  if p_status not in ('received', 'running', 'completed', 'failed', 'canceled') then
    raise exception 'Unknown status %', p_status;
  end if;
  update public.cutter_jobs
     set status = p_status, note = left(nullif(trim(coalesce(p_note, '')), ''), 500)
   where cutter_id = c.id and job_code = p_job_code
     and status not in ('completed', 'canceled');
  return found;
end;
$$;

revoke execute on function public.cutter_for_key(text) from public, anon, authenticated;
revoke execute on function public.add_cutter(uuid, text) from public, anon;
revoke execute on function public.remove_cutter(uuid) from public, anon;
revoke execute on function public.send_cutter_job(uuid, jsonb) from public, anon;
revoke execute on function public.cancel_cutter_job(uuid) from public, anon;
grant execute on function public.add_cutter(uuid, text) to authenticated;
grant execute on function public.remove_cutter(uuid) to authenticated;
grant execute on function public.send_cutter_job(uuid, jsonb) to authenticated;
grant execute on function public.cancel_cutter_job(uuid) to authenticated;
grant execute on function public.cutter_hello(text) to anon, authenticated;
grant execute on function public.cutter_pull(text) to anon, authenticated;
grant execute on function public.cutter_report(text, text, text, text) to anon, authenticated;
