-- SignForge: saved designs and customer proofs.
--
-- designs           working Design Studio documents (editable, autosaved by staff)
-- artwork_versions  gains an immutable snapshot of the design and its proof SVG
-- proofs            gain a secret share link for the customer
-- create_proof()    staff: snapshot a design as the next artwork version and open a proof
-- proof_for_customer() / decide_proof()
--                   customers (not signed in): view a proof and approve it or ask
--                   for changes, only through the secret link

-- ---------------------------------------------------------------- designs

create table public.designs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  order_id uuid,
  name text not null check (length(trim(name)) between 1 and 200),
  product_key text not null,
  document jsonb not null check (jsonb_typeof(document) = 'object' and pg_column_size(document) < 5000000),
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, order_id) references public.orders (organization_id, id) on delete set null (order_id)
);
create index designs_org_updated_idx on public.designs (organization_id, updated_at desc);
create index designs_order_idx on public.designs (order_id);
create trigger designs_updated_at before update on public.designs
  for each row execute function public.set_updated_at();
create trigger designs_audit after insert or update or delete on public.designs
  for each row execute function public.write_audit_log();

alter table public.designs enable row level security;
create policy "organization members" on public.designs for all to authenticated
  using (public.is_org_member(organization_id)) with check (public.is_org_member(organization_id));

-- ---------------------------------------------------------------- artwork snapshots

-- Proof artwork is stored in the database as SVG (all text outlined), so the
-- customer page can show it without file storage. Uploaded files can still
-- use storage_path later.
alter table public.artwork_versions
  alter column storage_path drop not null,
  add column design_id uuid,
  add column design jsonb,
  add column svg text,
  add constraint artwork_versions_has_content check (storage_path is not null or svg is not null),
  -- The proof page shows the SVG as an image, which never runs scripts. This
  -- check is a second line of defence against active content.
  add constraint artwork_versions_svg_is_static check (
    svg is null or (
      length(svg) < 5000000
      and svg ~* '^\s*<svg[\s>]'
      and svg !~* '<script|<foreignobject|<iframe|<image|<use|\son[a-z]+\s*=|javascript:|href\s*='
    )
  ),
  add constraint artwork_versions_design_fk foreign key (organization_id, design_id)
    references public.designs (organization_id, id) on delete set null (design_id);

-- ---------------------------------------------------------------- proof links

alter table public.proofs
  add column share_token uuid not null default gen_random_uuid(),
  add constraint proofs_share_token_key unique (share_token);

-- An approved proof moves its order on, whoever records the approval.
create or replace function public.advance_order_on_approval()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    update public.orders set status = 'approved'
    where id = new.order_id and status in ('awaiting_artwork', 'awaiting_proof');
  end if;
  return new;
end;
$$;
create trigger proofs_advance_order after update on public.proofs
  for each row execute function public.advance_order_on_approval();

-- Staff: snapshot a saved design as the order's next artwork version and open
-- a proof for it. Runs with the caller's rights, so RLS applies.
create or replace function public.create_proof(p_design_id uuid, p_svg text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  d public.designs;
  next_version integer;
  new_artwork uuid;
  new_proof public.proofs;
begin
  select * into d from public.designs where id = p_design_id;
  if not found then
    raise exception 'Design not found';
  end if;
  if d.order_id is null then
    raise exception 'Link the design to an order before sending a proof';
  end if;
  if coalesce(p_svg, '') = '' then
    raise exception 'The proof artwork is empty';
  end if;

  -- Lock the order so two proofs cannot take the same version number.
  perform 1 from public.orders where id = d.order_id for update;
  select coalesce(max(version), 0) + 1 into next_version from public.artwork_versions where order_id = d.order_id;

  insert into public.artwork_versions (
    organization_id, order_id, version, file_name, format, sha256, text_outlined, design_id, design, svg
  ) values (
    d.organization_id, d.order_id, next_version,
    left(regexp_replace(d.name, '[^A-Za-z0-9 _.-]', '', 'g'), 80) || ' v' || next_version || '.svg',
    'svg', encode(sha256(convert_to(p_svg, 'UTF8')), 'hex'), true, d.id,
    d.document || jsonb_build_object('productKey', d.product_key), p_svg
  ) returning id into new_artwork;

  update public.orders set status = 'awaiting_proof'
  where id = d.order_id and status in ('awaiting_artwork', 'awaiting_proof', 'approved');

  insert into public.proofs (organization_id, order_id, artwork_version_id)
  values (d.organization_id, d.order_id, new_artwork)
  returning * into new_proof;

  return jsonb_build_object('proof_id', new_proof.id, 'share_token', new_proof.share_token, 'version', next_version);
end;
$$;

-- Customers: read one proof by its secret link. Returns null for an unknown link.
create or replace function public.proof_for_customer(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'status', p.status,
    'comment', p.customer_comment,
    'decided_by', p.decided_by_name,
    'decided_at', p.decided_at,
    'created_at', p.created_at,
    'version', av.version,
    'svg', av.svg,
    'order_number', o.number,
    'shop_name', org.name,
    'customer_name', c.name,
    'superseded', exists (
      select 1 from public.proofs newer
      join public.artwork_versions nav on nav.id = newer.artwork_version_id
      where newer.order_id = p.order_id and nav.version > av.version
    )
  )
  from public.proofs p
  join public.artwork_versions av on av.id = p.artwork_version_id
  join public.orders o on o.id = p.order_id
  join public.organizations org on org.id = p.organization_id
  join public.customers c on c.id = o.customer_id
  where p.share_token = p_token;
$$;

-- Customers: approve the proof, or ask for changes, by its secret link.
create or replace function public.decide_proof(p_token uuid, p_approve boolean, p_name text, p_comment text default null)
returns public.proof_status language plpgsql security definer set search_path = '' as $$
declare
  p public.proofs;
  my_version integer;
begin
  select * into p from public.proofs where share_token = p_token for update;
  if not found then
    raise exception 'Proof not found';
  end if;
  if p.status <> 'pending' then
    raise exception 'This proof has already been answered';
  end if;
  select version into my_version from public.artwork_versions where id = p.artwork_version_id;
  if exists (
    select 1 from public.proofs newer
    join public.artwork_versions nav on nav.id = newer.artwork_version_id
    where newer.order_id = p.order_id and nav.version > my_version
  ) then
    raise exception 'A newer proof has been sent for this order. Please use the latest link.';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'Please enter your name';
  end if;
  if not p_approve and coalesce(trim(p_comment), '') = '' then
    raise exception 'Please describe the changes you would like';
  end if;

  update public.proofs
  set status = case when p_approve then 'approved'::public.proof_status else 'changes_requested'::public.proof_status end,
      decided_by_name = left(trim(p_name), 120),
      customer_comment = nullif(left(trim(coalesce(p_comment, '')), 4000), ''),
      decided_at = now()
  where id = p.id;

  return case when p_approve then 'approved'::public.proof_status else 'changes_requested'::public.proof_status end;
end;
$$;

-- Functions are executable by PUBLIC by default; create_proof is for signed-in staff only.
revoke execute on function public.create_proof(uuid, text) from public, anon;
grant execute on function public.create_proof(uuid, text) to authenticated;
grant execute on function public.proof_for_customer(uuid) to anon, authenticated;
grant execute on function public.decide_proof(uuid, boolean, text, text) to anon, authenticated;
