-- SignForge MVP 1 core schema.
--
-- Multi-tenant: every business row belongs to an organization, and Row Level
-- Security limits access to that organization's staff. The vertical workflow is
--   customer -> quote -> accept_quote() -> order -> artwork version -> proof
--   -> approved proof -> production job
-- and the database refuses a production job until its artwork is approved.

-- ---------------------------------------------------------------- types

create type public.member_role as enum ('owner', 'admin', 'staff');
create type public.customer_status as enum ('lead', 'active', 'inactive');
create type public.product_category as enum (
  'yard_sign', 'rider', 'directional_sign', 'business_sign', 'decal', 'window_lettering',
  'vehicle_lettering', 'magnet', 'banner', 'hardware', 'apparel', 'sublimation', 'other'
);
create type public.quote_status as enum ('draft', 'sent', 'accepted', 'declined', 'expired');
create type public.order_status as enum (
  'awaiting_artwork', 'awaiting_proof', 'approved', 'in_production', 'ready', 'completed', 'canceled'
);
create type public.proof_status as enum ('pending', 'approved', 'changes_requested');
-- Mirrors the Linux engine's job states (engine/src/states.rs).
create type public.production_status as enum (
  'imported', 'validated', 'queued', 'ready', 'simulating', 'operator_approved',
  'running', 'paused', 'completed', 'failed', 'canceled'
);

-- ---------------------------------------------------------------- helpers

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------- organizations

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organization_members (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'staff',
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index organization_members_user_idx on public.organization_members (user_id);

-- Security definer so RLS policies can check membership without recursing
-- into organization_members' own policies.
create or replace function public.is_org_member(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = org and m.user_id = auth.uid()
  );
$$;

create or replace function public.has_org_role(org uuid, roles public.member_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = org and m.user_id = auth.uid() and m.role = any (roles)
  );
$$;

-- Whoever creates an organization becomes its owner.
create or replace function public.add_creator_as_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    insert into public.organization_members (organization_id, user_id, role)
    values (new.id, auth.uid(), 'owner')
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger organizations_add_owner after insert on public.organizations
  for each row execute function public.add_creator_as_owner();
create trigger organizations_updated_at before update on public.organizations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- customers

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  customer_type text not null default 'business',
  contact_name text,
  email text,
  phone text,
  address jsonb,
  notes text,
  tax_exempt boolean not null default false,
  status public.customer_status not null default 'lead',
  brand_colors text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index customers_org_idx on public.customers (organization_id, name);
create trigger customers_updated_at before update on public.customers
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- product catalog

create table public.products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  sku text not null,
  name text not null,
  category public.product_category not null,
  description text,
  width_inches numeric(8, 3) check (width_inches > 0),
  height_inches numeric(8, 3) check (height_inches > 0),
  material text,
  base_price numeric(12, 2) not null check (base_price >= 0),
  setup_fee numeric(12, 2) not null default 0 check (setup_fee >= 0),
  turnaround_days integer check (turnaround_days >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, sku),
  unique (organization_id, id)
);
create trigger products_updated_at before update on public.products
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- quotes

create sequence public.quote_number_seq start 1001;
create sequence public.order_number_seq start 1001;

create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  customer_id uuid not null,
  number text not null default ('Q-' || nextval('public.quote_number_seq')),
  title text not null,
  status public.quote_status not null default 'draft',
  due_date date,
  tax_rate numeric(6, 4) not null default 0 check (tax_rate >= 0 and tax_rate < 1),
  notes text,
  sent_at timestamptz,
  accepted_at timestamptz,
  accepted_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, number),
  unique (organization_id, id),
  -- Composite key keeps a quote's customer inside the same organization.
  foreign key (organization_id, customer_id) references public.customers (organization_id, id)
);
create index quotes_org_status_idx on public.quotes (organization_id, status);
create trigger quotes_updated_at before update on public.quotes
  for each row execute function public.set_updated_at();

create table public.quote_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  quote_id uuid not null,
  product_id uuid,
  position integer not null default 0,
  description text not null,
  details text,
  quantity integer not null check (quantity > 0),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  line_total numeric(14, 2) generated always as (quantity * unit_price) stored,
  created_at timestamptz not null default now(),
  foreign key (organization_id, quote_id) references public.quotes (organization_id, id) on delete cascade,
  foreign key (organization_id, product_id) references public.products (organization_id, id)
);
create index quote_lines_quote_idx on public.quote_lines (quote_id, position);

-- Lines can only change while the quote is a draft or sent.
create or replace function public.guard_quote_lines()
returns trigger language plpgsql as $$
declare
  current_status public.quote_status;
begin
  select status into current_status from public.quotes
  where id = coalesce(new.quote_id, old.quote_id);
  if current_status not in ('draft', 'sent') then
    raise exception 'Quote is %, so its lines can no longer change', current_status;
  end if;
  return coalesce(new, old);
end;
$$;
create trigger quote_lines_guard before insert or update or delete on public.quote_lines
  for each row execute function public.guard_quote_lines();

create view public.quote_totals with (security_invoker = true) as
select
  q.id as quote_id,
  q.organization_id,
  coalesce(sum(l.line_total), 0)::numeric(14, 2) as subtotal,
  round(coalesce(sum(l.line_total), 0) * q.tax_rate, 2)::numeric(14, 2) as tax,
  round(coalesce(sum(l.line_total), 0) * (1 + q.tax_rate), 2)::numeric(14, 2) as total
from public.quotes q
left join public.quote_lines l on l.quote_id = q.id
group by q.id;

-- ---------------------------------------------------------------- orders

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  customer_id uuid not null,
  quote_id uuid unique,
  number text not null default ('SO-' || nextval('public.order_number_seq')),
  status public.order_status not null default 'awaiting_artwork',
  total numeric(14, 2) not null default 0 check (total >= 0),
  deposit_required numeric(14, 2) not null default 0 check (deposit_required >= 0),
  amount_paid numeric(14, 2) not null default 0 check (amount_paid >= 0),
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, number),
  unique (organization_id, id),
  foreign key (organization_id, customer_id) references public.customers (organization_id, id),
  foreign key (organization_id, quote_id) references public.quotes (organization_id, id)
);
create index orders_org_status_idx on public.orders (organization_id, status);
create trigger orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();

-- Accept a quote and create its order in one step. Runs with the caller's
-- rights, so RLS still decides whether the caller may touch this quote.
create or replace function public.accept_quote(
  p_quote_id uuid,
  p_accepted_by text,
  p_deposit_percent numeric default 0.5
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  q public.quotes;
  quote_total numeric(14, 2);
  new_order uuid;
begin
  if coalesce(trim(p_accepted_by), '') = '' then
    raise exception 'Record who accepted the quote';
  end if;
  if p_deposit_percent < 0 or p_deposit_percent > 1 then
    raise exception 'Deposit percent must be between 0 and 1';
  end if;

  select * into q from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'Quote not found';
  end if;
  if q.status not in ('draft', 'sent') then
    raise exception 'Quote % is %, not open for acceptance', q.number, q.status;
  end if;

  select total into quote_total from public.quote_totals where quote_id = q.id;
  if quote_total <= 0 then
    raise exception 'Quote % has no priced lines', q.number;
  end if;

  update public.quotes
  set status = 'accepted', accepted_at = now(), accepted_by_name = trim(p_accepted_by)
  where id = q.id;

  insert into public.orders (organization_id, customer_id, quote_id, total, deposit_required, due_date)
  values (q.organization_id, q.customer_id, q.id, quote_total, round(quote_total * p_deposit_percent, 2), q.due_date)
  returning id into new_order;

  return new_order;
end;
$$;

-- ---------------------------------------------------------------- artwork and proofs

create table public.artwork_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  order_id uuid not null,
  version integer not null check (version > 0),
  file_name text not null,
  storage_path text not null,
  format text not null check (format in ('svg', 'pdf', 'png', 'jpg')),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  text_outlined boolean not null default false,
  uploaded_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (order_id, version),
  unique (organization_id, id),
  foreign key (organization_id, order_id) references public.orders (organization_id, id) on delete cascade
);

-- Artwork files are immutable: upload a new version instead.
create or replace function public.prevent_artwork_change()
returns trigger language plpgsql as $$
begin
  raise exception 'Artwork versions are immutable. Upload a new version instead.';
end;
$$;
create trigger artwork_versions_immutable before update on public.artwork_versions
  for each row execute function public.prevent_artwork_change();

create table public.proofs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  order_id uuid not null,
  artwork_version_id uuid not null,
  status public.proof_status not null default 'pending',
  customer_comment text,
  decided_by_name text,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, order_id) references public.orders (organization_id, id) on delete cascade,
  foreign key (organization_id, artwork_version_id) references public.artwork_versions (organization_id, id)
);
create index proofs_order_idx on public.proofs (order_id, status);
create trigger proofs_updated_at before update on public.proofs
  for each row execute function public.set_updated_at();

-- A decision needs a name and a timestamp, and an approval is final.
create or replace function public.guard_proof_decision()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.status = 'approved' then
    raise exception 'Proof was approved on % and cannot change. Create a new proof instead.', old.decided_at;
  end if;
  if new.status <> 'pending' then
    if coalesce(trim(new.decided_by_name), '') = '' then
      raise exception 'Record who approved or rejected the proof';
    end if;
    new.decided_at := coalesce(new.decided_at, now());
  end if;
  return new;
end;
$$;
create trigger proofs_guard before insert or update on public.proofs
  for each row execute function public.guard_proof_decision();

-- ---------------------------------------------------------------- production jobs

create table public.production_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  order_id uuid not null,
  proof_id uuid not null,
  job_code text not null unique check (job_code ~ '^SF-[A-Z0-9-]{4,40}$'),
  status public.production_status not null default 'imported',
  job jsonb not null,
  artwork_sha256 text not null check (artwork_sha256 ~ '^[a-f0-9]{64}$'),
  assigned_to uuid references auth.users (id) on delete set null,
  due_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, order_id) references public.orders (organization_id, id) on delete cascade,
  foreign key (organization_id, proof_id) references public.proofs (organization_id, id)
);
create index production_jobs_org_status_idx on public.production_jobs (organization_id, status);
create trigger production_jobs_updated_at before update on public.production_jobs
  for each row execute function public.set_updated_at();

-- Production never starts before approval: the proof must be approved, belong
-- to the same order, and the job must carry the approved artwork's checksum.
create or replace function public.guard_production_job()
returns trigger language plpgsql as $$
declare
  p record;
begin
  select pr.status, pr.order_id, av.sha256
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
  if new.artwork_sha256 <> p.sha256 then
    raise exception 'Job artwork checksum does not match the approved artwork';
  end if;
  if new.job ->> 'jobId' is distinct from new.job_code
     or new.job #>> '{artwork,sha256}' is distinct from new.artwork_sha256 then
    raise exception 'Job document must match job_code and artwork_sha256';
  end if;
  return new;
end;
$$;
create trigger production_jobs_guard before insert or update of proof_id, artwork_sha256, job, job_code
  on public.production_jobs for each row execute function public.guard_production_job();

-- ---------------------------------------------------------------- audit log

create table public.audit_log (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  actor uuid default auth.uid(),
  table_name text not null,
  record_id uuid,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_org_idx on public.audit_log (organization_id, created_at desc);

create or replace function public.write_audit_log()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  row_data jsonb := to_jsonb(coalesce(new, old));
begin
  insert into public.audit_log (organization_id, actor, table_name, record_id, action, old_data, new_data)
  values (
    (row_data ->> 'organization_id')::uuid,
    auth.uid(),
    tg_table_name,
    (row_data ->> 'id')::uuid,
    tg_op,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end
  );
  return coalesce(new, old);
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['customers', 'products', 'quotes', 'quote_lines', 'orders', 'artwork_versions', 'proofs', 'production_jobs']
  loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function public.write_audit_log()',
      t || '_audit', t
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------- row level security

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.audit_log enable row level security;

-- created_by also grants read access, because INSERT ... RETURNING is checked
-- before the trigger that adds the creator as owner has run.
create policy "members read their organizations" on public.organizations
  for select to authenticated using (public.is_org_member(id) or created_by = auth.uid());
create policy "signed-in users create organizations" on public.organizations
  for insert to authenticated with check (created_by = auth.uid());
create policy "owners and admins update organizations" on public.organizations
  for update to authenticated
  using (public.has_org_role(id, array['owner', 'admin']::public.member_role[]))
  with check (public.has_org_role(id, array['owner', 'admin']::public.member_role[]));
create policy "owners delete organizations" on public.organizations
  for delete to authenticated using (public.has_org_role(id, array['owner']::public.member_role[]));

create policy "members see their team" on public.organization_members
  for select to authenticated using (public.is_org_member(organization_id));
create policy "owners and admins manage the team" on public.organization_members
  for all to authenticated
  using (public.has_org_role(organization_id, array['owner', 'admin']::public.member_role[]))
  with check (public.has_org_role(organization_id, array['owner', 'admin']::public.member_role[]));

create policy "members read the audit log" on public.audit_log
  for select to authenticated using (public.is_org_member(organization_id));

-- Every business table: members of the organization have full access.
do $$
declare
  t text;
begin
  foreach t in array array['customers', 'products', 'quotes', 'quote_lines', 'orders', 'artwork_versions', 'proofs', 'production_jobs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "organization members" on public.%I for all to authenticated '
      'using (public.is_org_member(organization_id)) with check (public.is_org_member(organization_id))',
      t
    );
  end loop;
end;
$$;

-- Only owners and admins may delete production history or the catalog.
create policy "admins delete products" on public.products as restrictive
  for delete to authenticated using (public.has_org_role(organization_id, array['owner', 'admin']::public.member_role[]));
create policy "admins delete production jobs" on public.production_jobs as restrictive
  for delete to authenticated using (public.has_org_role(organization_id, array['owner', 'admin']::public.member_role[]));

revoke execute on function public.is_org_member(uuid) from anon;
revoke execute on function public.has_org_role(uuid, public.member_role[]) from anon;
revoke execute on function public.accept_quote(uuid, text, numeric) from anon;
