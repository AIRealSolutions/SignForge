-- SignForge as its own business: each shop (Sign and Screen and later others)
-- is a customer that pays for SignForge. Payments are invoiced by hand for now.
--
-- Platform admins (the people who run SignForge) are added by SQL only:
--   insert into public.platform_admins (user_id)
--   select id from auth.users where email = 'you@example.com';
-- They see every shop's plan and record payments. Shops can read their own
-- plan but never change it.

create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
create policy "admins see their own row" on public.platform_admins
  for select to authenticated using (user_id = auth.uid());

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;
grant execute on function public.is_platform_admin() to authenticated;

create type public.subscription_status as enum ('trial', 'active', 'past_due', 'canceled', 'comp');

create table public.shop_subscriptions (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  plan text not null default 'standard' check (length(plan) between 1 and 40),
  status public.subscription_status not null default 'trial',
  monthly_price numeric(10, 2) not null default 0 check (monthly_price >= 0),
  trial_ends_on date default (current_date + 30),
  paid_through date,
  billing_email text check (billing_email is null or length(billing_email) <= 254),
  notes text check (notes is null or length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger shop_subscriptions_updated_at before update on public.shop_subscriptions
  for each row execute function public.set_updated_at();

create table public.shop_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  amount numeric(10, 2) not null check (amount > 0),
  paid_on date not null default current_date,
  covers_through date,
  method text check (method is null or length(method) <= 40),
  note text check (note is null or length(note) <= 500),
  recorded_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index shop_payments_org_idx on public.shop_payments (organization_id, paid_on desc);

alter table public.shop_subscriptions enable row level security;
alter table public.shop_payments enable row level security;

create policy "members and platform admins read the plan" on public.shop_subscriptions
  for select to authenticated using (public.is_org_member(organization_id) or public.is_platform_admin());
create policy "platform admins manage plans" on public.shop_subscriptions
  for all to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());

create policy "members and platform admins read payments" on public.shop_payments
  for select to authenticated using (public.is_org_member(organization_id) or public.is_platform_admin());
create policy "platform admins record payments" on public.shop_payments
  for all to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());

-- Every new shop starts a 30-day trial.
create or replace function public.start_shop_trial()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.shop_subscriptions (organization_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
create trigger organizations_start_trial after insert on public.organizations
  for each row execute function public.start_shop_trial();

-- Shops that existed before this update.
insert into public.shop_subscriptions (organization_id)
select id from public.organizations on conflict do nothing;

-- A payment moves the paid-through date forward and makes the shop active.
create or replace function public.apply_shop_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.covers_through is not null then
    update public.shop_subscriptions
       set paid_through = greatest(coalesce(paid_through, new.covers_through), new.covers_through),
           status = case when status in ('trial', 'past_due') then 'active'::public.subscription_status else status end
     where organization_id = new.organization_id;
  end if;
  return new;
end;
$$;
create trigger shop_payments_apply after insert on public.shop_payments
  for each row execute function public.apply_shop_payment();

-- Every shop for the SignForge admin page. Empty for anyone else.
create or replace function public.platform_shops()
returns table (
  organization_id uuid, name text, slug text, created_at timestamptz, owner_email text,
  customers bigint, orders bigint, plan text, status public.subscription_status,
  monthly_price numeric, trial_ends_on date, paid_through date, billing_email text, notes text,
  last_payment_on date
) language sql stable security definer set search_path = '' as $$
  select o.id, o.name, o.slug, o.created_at,
         (select to_jsonb(u) ->> 'email' from auth.users u where u.id = o.created_by),
         (select count(*) from public.customers c where c.organization_id = o.id),
         (select count(*) from public.orders r where r.organization_id = o.id),
         s.plan, s.status, s.monthly_price, s.trial_ends_on, s.paid_through, s.billing_email, s.notes,
         (select max(p.paid_on) from public.shop_payments p where p.organization_id = o.id)
  from public.organizations o
  left join public.shop_subscriptions s on s.organization_id = o.id
  where public.is_platform_admin()
  order by o.created_at;
$$;
grant execute on function public.platform_shops() to authenticated;
