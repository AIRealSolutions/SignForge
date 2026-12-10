-- Client onboarding (the receptionist), the shop's public details and web
-- addresses, and private file storage for logos and photos of old signs.
--
-- New clients fill in a public form with no login. They can only create an
-- intake through submit_intake(), only upload into that intake's folder for an
-- hour after it was created (10 files at most), and can never read anything
-- back. Staff see and manage their own shop's intakes and files only.

-- ---------------------------------------------------------------- shop public details

alter table public.organizations
  add column tagline text check (tagline is null or length(tagline) <= 200),
  add column public_phone text check (public_phone is null or length(public_phone) <= 40),
  add column public_email text check (public_email is null or length(public_email) <= 254),
  add column intake_open boolean not null default true;

-- Web addresses that open a shop's public pages (signandscreen.com, demo.signandscreen.com).
create table public.organization_domains (
  hostname text primary key check (
    length(hostname) <= 253
    and hostname ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
  ),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index organization_domains_org_idx on public.organization_domains (organization_id);

alter table public.organization_domains enable row level security;
create policy "members read their web addresses" on public.organization_domains
  for select to authenticated using (public.is_org_member(organization_id));
create policy "owners and admins add web addresses" on public.organization_domains
  for insert to authenticated with check (public.has_org_role(organization_id, array['owner', 'admin']::public.member_role[]));
create policy "owners and admins remove web addresses" on public.organization_domains
  for delete to authenticated using (public.has_org_role(organization_id, array['owner', 'admin']::public.member_role[]));

-- What anyone may see about a shop: by web address, or by its slug (?shop=).
create or replace function public.public_shop(p_host text, p_slug text default null)
returns table (slug text, name text, tagline text, public_phone text, public_email text, intake_open boolean)
language sql stable security definer set search_path = '' as $$
  select o.slug, o.name, o.tagline, o.public_phone, o.public_email, o.intake_open
  from public.organizations o
  where case
    when nullif(trim(p_slug), '') is not null then o.slug = lower(trim(p_slug))
    else o.id = (
      select d.organization_id from public.organization_domains d
      where d.hostname = lower(regexp_replace(coalesce(p_host, ''), ':[0-9]+$', ''))
    )
  end
  limit 1;
$$;

-- ---------------------------------------------------------------- intakes

create type public.intake_status as enum ('new', 'converted', 'archived');

create table public.client_intakes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  status public.intake_status not null default 'new',
  source text not null default 'web' check (source in ('web', 'staff')),
  business_name text not null check (length(trim(business_name)) between 1 and 160),
  contact_name text check (contact_name is null or length(contact_name) <= 120),
  email text check (email is null or length(email) <= 254),
  phone text check (phone is null or length(phone) <= 40),
  customer_type text not null default 'business'
    check (customer_type in ('brokerage', 'agent', 'business', 'builder', 'property_manager', 'church_school', 'nonprofit', 'government', 'individual', 'other')),
  project text not null check (length(trim(project)) between 1 and 4000),
  sign_types text[] not null default '{}' check (cardinality(sign_types) <= 20),
  needed_by date,
  budget text check (budget is null or length(budget) <= 80),
  brand_colors text[] not null default '{}' check (cardinality(brand_colors) <= 12),
  heard_from text check (heard_from is null or length(heard_from) <= 120),
  customer_id uuid,
  ai_brief jsonb,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (email is not null or phone is not null),
  unique (organization_id, id),
  foreign key (organization_id, customer_id) references public.customers (organization_id, id) on delete set null (customer_id)
);
create index client_intakes_org_status_idx on public.client_intakes (organization_id, status, created_at desc);
create trigger client_intakes_updated_at before update on public.client_intakes
  for each row execute function public.set_updated_at();

create table public.intake_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  intake_id uuid not null,
  path text not null unique check (path ~ '^intake/[0-9a-f-]{36}/[^/]+$'),
  file_name text not null check (length(file_name) between 1 and 200),
  kind text not null default 'other' check (kind in ('logo', 'old_sign', 'photo', 'other')),
  content_type text not null check (length(content_type) <= 100),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  created_at timestamptz not null default now(),
  foreign key (organization_id, intake_id) references public.client_intakes (organization_id, id) on delete cascade
);
create index intake_files_intake_idx on public.intake_files (intake_id);

alter table public.client_intakes enable row level security;
alter table public.intake_files enable row level security;
create policy "organization members" on public.client_intakes for all to authenticated
  using (public.is_org_member(organization_id)) with check (public.is_org_member(organization_id));
create policy "organization members" on public.intake_files for all to authenticated
  using (public.is_org_member(organization_id)) with check (public.is_org_member(organization_id));

-- A client's request from the public form. No login; returns the intake id,
-- which is also the only folder the client may upload into.
create or replace function public.submit_intake(p_slug text, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  shop public.organizations;
  new_id uuid;
  colors text[];
  types text[];
begin
  select * into shop from public.organizations where slug = lower(trim(p_slug));
  if shop.id is null or not shop.intake_open then
    raise exception 'This shop is not taking requests online right now.';
  end if;
  if (select count(*) from public.client_intakes
      where organization_id = shop.id and source = 'web' and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many requests right now. Please call the shop or try again later.';
  end if;

  select coalesce(array_agg(lower(value)), '{}') into colors
  from jsonb_array_elements_text(coalesce(p_data -> 'brand_colors', '[]'::jsonb)) as value
  where value ~* '^#[0-9a-f]{6}$';
  select coalesce(array_agg(left(value, 60)), '{}') into types
  from jsonb_array_elements_text(coalesce(p_data -> 'sign_types', '[]'::jsonb)) as value;

  insert into public.client_intakes (
    organization_id, source, business_name, contact_name, email, phone, customer_type,
    project, sign_types, needed_by, budget, brand_colors, heard_from, created_by
  ) values (
    shop.id, 'web',
    trim(p_data ->> 'business_name'),
    nullif(trim(p_data ->> 'contact_name'), ''),
    nullif(lower(trim(p_data ->> 'email')), ''),
    nullif(trim(p_data ->> 'phone'), ''),
    coalesce(nullif(p_data ->> 'customer_type', ''), 'business'),
    trim(p_data ->> 'project'),
    types,
    nullif(p_data ->> 'needed_by', '')::date,
    nullif(trim(p_data ->> 'budget'), ''),
    colors,
    nullif(trim(p_data ->> 'heard_from'), ''),
    null
  ) returning id into new_id;
  return new_id;
end;
$$;

-- May the caller upload into intake/<folder>/? Clients: only into a web intake
-- less than an hour old, 10 files at most. Staff: any intake of their shop.
create or replace function public.intake_accepts_upload(p_folder text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.client_intakes i
    where i.id::text = p_folder
      and (
        public.is_org_member(i.organization_id)
        or (i.source = 'web' and i.status = 'new' and i.created_at > now() - interval '1 hour')
      )
      and (select count(*) from storage.objects o
           where o.bucket_id = 'client-files' and o.name like 'intake/' || i.id::text || '/%') < 10
  );
$$;

create or replace function public.is_intake_member(p_folder text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.client_intakes i
    where i.id::text = p_folder and public.is_org_member(i.organization_id)
  );
$$;

-- Records an uploaded file on its intake. The file must already be in storage.
create or replace function public.attach_intake_file(
  p_intake uuid, p_path text, p_name text, p_kind text, p_type text, p_size integer
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  intake public.client_intakes;
  stored_size integer;
  new_id uuid;
begin
  select * into intake from public.client_intakes where id = p_intake;
  if intake.id is null then raise exception 'Unknown request.'; end if;
  if not (
    public.is_org_member(intake.organization_id)
    or (intake.source = 'web' and intake.status = 'new' and intake.created_at > now() - interval '1 hour')
  ) then
    raise exception 'Files can no longer be added to this request.';
  end if;
  if p_path is null or p_path not like 'intake/' || p_intake::text || '/%' then
    raise exception 'That file does not belong to this request.';
  end if;
  select coalesce((o.metadata ->> 'size')::integer, p_size) into stored_size
  from storage.objects o where o.bucket_id = 'client-files' and o.name = p_path;
  if not found then raise exception 'The file was not uploaded.'; end if;
  if (select count(*) from public.intake_files where intake_id = p_intake) >= 10 then
    raise exception 'A request can have 10 files at most.';
  end if;
  insert into public.intake_files (organization_id, intake_id, path, file_name, kind, content_type, size_bytes)
  values (intake.organization_id, p_intake, p_path, left(coalesce(nullif(trim(p_name), ''), 'file'), 200),
          case when p_kind in ('logo', 'old_sign', 'photo') then p_kind else 'other' end,
          left(coalesce(p_type, 'application/octet-stream'), 100), stored_size)
  returning id into new_id;
  return new_id;
end;
$$;

grant execute on function public.public_shop(text, text) to anon, authenticated;
grant execute on function public.submit_intake(text, jsonb) to anon, authenticated;
grant execute on function public.attach_intake_file(uuid, text, text, text, text, integer) to anon, authenticated;
grant execute on function public.intake_accepts_upload(text) to anon, authenticated;
grant execute on function public.is_intake_member(text) to authenticated;

-- ---------------------------------------------------------------- file storage

-- Private bucket: nothing is public; staff view files through short-lived signed links.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('client-files', 'client-files', false, 10485760,
        array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'image/heic', 'application/pdf'])
on conflict (id) do nothing;

create policy "client files: upload into an open request" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'client-files'
    and (storage.foldername(name))[1] = 'intake'
    and public.intake_accepts_upload((storage.foldername(name))[2])
  );
create policy "client files: shop members read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'client-files'
    and (storage.foldername(name))[1] = 'intake'
    and public.is_intake_member((storage.foldername(name))[2])
  );
create policy "client files: shop members delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'client-files'
    and (storage.foldername(name))[1] = 'intake'
    and public.is_intake_member((storage.foldername(name))[2])
  );
