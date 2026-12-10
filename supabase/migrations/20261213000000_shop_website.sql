-- A shop's own website inside SignForge (signandscreen.com): logo, brand
-- color and the details a sign shop's home page shows. Anyone may see these
-- through public_shop(); only the shop's owner or an admin changes them.

alter table public.organizations
  add column brand_color text check (brand_color is null or brand_color ~* '^#[0-9a-f]{6}$'),
  add column logo_path text check (logo_path is null or length(logo_path) <= 300),
  add column about text check (about is null or length(about) <= 1500),
  add column service_area text check (service_area is null or length(service_area) <= 200),
  add column hours text check (hours is null or length(hours) <= 300),
  add column street_address text check (street_address is null or length(street_address) <= 300);

-- The return type changes, so the function is replaced.
drop function if exists public.public_shop(text, text);
create function public.public_shop(p_host text, p_slug text default null)
returns table (
  slug text, name text, tagline text, public_phone text, public_email text, intake_open boolean,
  brand_color text, logo_path text, about text, service_area text, hours text, street_address text
)
language sql stable security definer set search_path = '' as $$
  select o.slug, o.name, o.tagline, o.public_phone, o.public_email, o.intake_open,
         o.brand_color, o.logo_path, o.about, o.service_area, o.hours, o.street_address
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
grant execute on function public.public_shop(text, text) to anon, authenticated;

-- Logos live in a public bucket, one folder per shop: shop-assets/<shop id>/…
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shop-assets', 'shop-assets', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- May the caller change files in this shop folder? Owners and admins only.
create or replace function public.manages_shop_folder(p_folder text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_folder ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.has_org_role(p_folder::uuid, array['owner', 'admin']::public.member_role[]);
$$;
grant execute on function public.manages_shop_folder(text) to authenticated;

create policy "shop managers add logos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'shop-assets' and public.manages_shop_folder((storage.foldername(name))[1]));
create policy "shop managers see their logos" on storage.objects
  for select to authenticated
  using (bucket_id = 'shop-assets' and public.manages_shop_folder((storage.foldername(name))[1]));
create policy "shop managers remove logos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'shop-assets' and public.manages_shop_folder((storage.foldername(name))[1]));
