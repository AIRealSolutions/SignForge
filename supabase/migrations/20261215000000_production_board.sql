-- SignForge: production board.
--
-- Approved proofs become cut jobs: one job per vinyl color, built on the server
-- from the approved artwork's immutable design snapshot. Jobs then move through
-- the same states as the Linux engine (engine/src/states.rs), and the order
-- follows: the first job started puts the order "In production", and when every
-- job that is not canceled has been cut the order is "Ready".
--
-- Why the guard changes: a proof's checksum is for the whole sign (all colors
-- and the blank), while each cut job carries only one color's outlines, so the
-- two checksums can never be equal. The job now records the approved proof's
-- checksum in metadata.approvedArtworkSha256, and the database checks that
-- (a) it is the checksum of the order's approved proof, and (b) the job's own
-- artwork checksum is the SHA-256 of the cut SVG it carries.

-- ---------------------------------------------------------------- guard

create or replace function public.guard_production_job()
returns trigger language plpgsql set search_path = '' as $$
declare
  p record;
  inline_svg text;
begin
  select pr.status, pr.order_id, av.sha256, av.version
  into p
  from public.proofs pr
  join public.artwork_versions av on av.id = pr.artwork_version_id
  where pr.id = new.proof_id;

  if p.status is distinct from 'approved' then
    raise exception 'Production requires an approved proof';
  end if;
  if p.order_id <> new.order_id then
    raise exception 'Proof belongs to a different order';
  end if;
  if new.job #>> '{metadata,approvedArtworkSha256}' is distinct from p.sha256 then
    raise exception 'Job artwork checksum does not match the approved artwork';
  end if;
  if (new.job #>> '{approval,approvedArtworkVersion}')::integer is distinct from p.version
     or new.job #>> '{approval,status}' is distinct from 'approved' then
    raise exception 'Job must be marked approved for the approved artwork version';
  end if;
  if new.job ->> 'jobId' is distinct from new.job_code
     or lower(new.job #>> '{artwork,sha256}') is distinct from new.artwork_sha256 then
    raise exception 'Job document must match job_code and artwork_sha256';
  end if;
  inline_svg := new.job #>> '{artwork,source,inlineSvg}';
  if inline_svg is null or encode(sha256(convert_to(inline_svg, 'UTF8')), 'hex') <> new.artwork_sha256 then
    raise exception 'Job artwork checksum does not match its cut SVG';
  end if;
  return new;
end;
$$;

-- One open job per proof and vinyl color: starting production twice does not
-- cut the same sign twice. A canceled job can be made again.
create unique index production_jobs_one_per_color
  on public.production_jobs (proof_id, (job #>> '{material,colorHex}'))
  where status <> 'canceled';
create index production_jobs_order_idx on public.production_jobs (order_id);

-- ---------------------------------------------------------------- state changes

-- Same table as engine/src/states.rs allowed_next(). Keep them in step.
create or replace function public.production_allowed_next(p_from public.production_status)
returns public.production_status[] language sql immutable set search_path = '' as $$
  select case p_from
    when 'imported' then array['validated', 'failed', 'canceled']
    when 'validated' then array['validated', 'queued', 'simulating', 'failed', 'canceled']
    when 'queued' then array['validated', 'simulating', 'ready', 'failed', 'canceled']
    when 'simulating' then array['ready', 'failed']
    when 'ready' then array['validated', 'queued', 'simulating', 'operator_approved', 'failed', 'canceled']
    when 'operator_approved' then array['ready', 'running', 'canceled']
    when 'running' then array['paused', 'completed', 'failed', 'canceled']
    when 'paused' then array['running', 'failed', 'canceled']
    when 'failed' then array['validated', 'canceled']
    else array[]::text[]
  end::public.production_status[];
$$;

create or replace function public.guard_production_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'imported' then
      raise exception 'New production jobs start as imported';
    end if;
    return new;
  end if;
  if new.status is distinct from old.status and not (new.status = any (public.production_allowed_next(old.status))) then
    raise exception 'Cannot move a job from % to %', old.status, new.status;
  end if;
  -- A job's artwork never changes once it exists; make a new job instead.
  if new.job is distinct from old.job or new.proof_id is distinct from old.proof_id
     or new.order_id is distinct from old.order_id or new.artwork_sha256 is distinct from old.artwork_sha256 then
    raise exception 'A production job cannot be changed once created';
  end if;
  return new;
end;
$$;
create trigger production_jobs_status before insert or update on public.production_jobs
  for each row execute function public.guard_production_status();

-- The order follows its jobs.
create or replace function public.advance_order_on_production()
returns trigger language plpgsql set search_path = '' as $$
declare
  open_jobs integer;
  done_jobs integer;
begin
  if new.status in ('operator_approved', 'running', 'paused', 'completed') then
    update public.orders set status = 'in_production'
    where id = new.order_id and status = 'approved';
  end if;
  if new.status in ('completed', 'canceled') then
    select count(*) filter (where status not in ('completed', 'canceled')),
           count(*) filter (where status = 'completed')
    into open_jobs, done_jobs
    from public.production_jobs where order_id = new.order_id;
    if open_jobs = 0 and done_jobs > 0 then
      update public.orders set status = 'ready'
      where id = new.order_id and status in ('approved', 'in_production');
    end if;
  end if;
  return new;
end;
$$;
create trigger production_jobs_advance_order after update of status on public.production_jobs
  for each row execute function public.advance_order_on_production();

grant execute on function public.production_allowed_next(public.production_status) to authenticated;
