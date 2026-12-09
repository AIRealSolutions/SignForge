-- Demo data for local development. Contains no real customer details.
-- The demo organization has no members; sign up, then add yourself with:
--   insert into public.organization_members (organization_id, user_id, role)
--   values ('00000000-0000-4000-8000-000000000001', '<your auth user id>', 'owner');

insert into public.organizations (id, name, slug, created_by)
values ('00000000-0000-4000-8000-000000000001', 'Demo Sign Shop', 'demo-sign-shop', null)
on conflict (id) do nothing;

insert into public.products
  (organization_id, sku, name, category, description, width_inches, height_inches, material, base_price, setup_fee, turnaround_days)
values
  ('00000000-0000-4000-8000-000000000001', 'YS-1824-COR', '18 × 24 yard sign', 'yard_sign', '4 mm corrugated plastic, double-sided, full color', 24, 18, '4mm coroplast', 32.00, 0, 3),
  ('00000000-0000-4000-8000-000000000001', 'YS-2436-COR', '24 × 36 yard sign', 'yard_sign', '4 mm corrugated plastic, double-sided, full color', 36, 24, '4mm coroplast', 48.00, 0, 3),
  ('00000000-0000-4000-8000-000000000001', 'RD-0624-ALU', '6 × 24 name rider', 'rider', 'White aluminum with cut vinyl lettering', 24, 6, '0.040 aluminum', 24.00, 0, 3),
  ('00000000-0000-4000-8000-000000000001', 'RD-0624-COR', '6 × 24 status rider', 'rider', 'Corrugated plastic rider: Under Contract, Sold, Open House', 24, 6, '4mm coroplast', 12.00, 0, 2),
  ('00000000-0000-4000-8000-000000000001', 'DIR-1824-OH', 'Open house directional', 'directional_sign', 'Arrow directional with brokerage name and phone', 24, 18, '4mm coroplast', 28.00, 0, 2),
  ('00000000-0000-4000-8000-000000000001', 'HW-HSTAKE', 'H-stake', 'hardware', 'Heavy-duty galvanized wire stake', null, null, 'galvanized steel', 6.50, 0, 0),
  ('00000000-0000-4000-8000-000000000001', 'DEC-CUT-SQFT', 'Cut vinyl lettering (per sq ft)', 'window_lettering', 'Oracal 651 cut vinyl, weeded and masked', null, null, 'Oracal 651', 9.00, 25.00, 3),
  ('00000000-0000-4000-8000-000000000001', 'VEH-DOOR-PAIR', 'Vehicle door lettering (pair)', 'vehicle_lettering', 'Two-color cut vinyl for both doors', 24, 12, 'Oracal 651', 145.00, 35.00, 5),
  ('00000000-0000-4000-8000-000000000001', 'MAG-1224', '12 × 24 vehicle magnet', 'magnet', '30 mil magnet, full color, pair', 24, 12, '30 mil magnet', 65.00, 0, 4),
  ('00000000-0000-4000-8000-000000000001', 'BAN-0306', '3 × 6 ft banner', 'banner', '13 oz vinyl, hemmed with grommets', 72, 36, '13oz vinyl', 75.00, 0, 4)
on conflict (organization_id, sku) do nothing;
