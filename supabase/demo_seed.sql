-- Données de démo pour tester le serveur MCP (à exécuter dans Supabase > SQL Editor).
-- Idempotent. Dates relatives à "maintenant" : la qualité d'eau estimée (7 derniers jours) reste démontrable.
insert into public.users (id, nickname, activity, consent_share, usual_duration_min)
values ('dddddddd-0000-4000-8000-000000000001', 'Surfeur démo', 'surf', true, 90)
on conflict (id) do nothing;

insert into public.sessions
  (id, user_id, spot_id, start_at, end_at, duration_min, mode,
   crowd_swimmers, crowd_watersports, crowd_boats_fishing, crowd_boats_leisure, crowd_boats_sailing,
   products, pollution, flags, device_id)
select v.id::uuid, 'dddddddd-0000-4000-8000-000000000001',
       ('00000000-0000-4000-8000-' || lpad(v.spot::text, 12, '0'))::uuid,
       (current_date - v.days) + v.t_start, (current_date - v.days) + v.t_end,
       (extract(epoch from (v.t_end - v.t_start)) / 60)::int, 'manual',
       v.sw, v.ws, v.bf, v.bl, v.bs, v.products::text[], v.pollution::jsonb, '{}', 'demo-seed'
from (values
  ('dddddddd-1000-4000-8000-000000000001', 17, 1, time '08:00', time '10:00',  3, 12, 0, 1, 0, '{creme_solaire}', '[]'),
  ('dddddddd-1000-4000-8000-000000000002', 17, 2, time '16:30', time '18:00',  1,  8, 0, 0, 0, '{}',              '[{"type":"dechets","severity":2}]'),
  ('dddddddd-1000-4000-8000-000000000003',  9, 2, time '07:30', time '09:30',  6, 15, 1, 2, 1, '{creme_solaire}', '[]'),
  ('dddddddd-1000-4000-8000-000000000004',  8, 3, time '17:00', time '18:30',  2, 10, 0, 1, 0, '{}',              '[{"type":"couleur_eau","severity":2},{"type":"mousse","severity":1}]'),
  ('dddddddd-1000-4000-8000-000000000005', 12, 5, time '09:00', time '11:30',  0,  9, 0, 0, 2, '{}',              '[]'),
  ('dddddddd-1000-4000-8000-000000000006',  3, 6, time '14:00', time '16:00',  0,  5, 2, 0, 0, '{cigarette}',    '[{"type":"dechets","severity":3}]'),
  ('dddddddd-1000-4000-8000-000000000007', 20, 8, time '10:00', time '12:00',  1,  7, 0, 0, 0, '{}',              '[]'),
  ('dddddddd-1000-4000-8000-000000000008', 11, 9, time '08:30', time '10:00',  0, 11, 0, 1, 0, '{}',              '[{"type":"film_huileux","severity":2}]'),
  ('dddddddd-1000-4000-8000-000000000009', 14,11, time '11:00', time '13:00',  2,  6, 1, 0, 1, '{}',              '[{"type":"dechets","severity":3},{"type":"odeur","severity":1}]'),
  ('dddddddd-1000-4000-8000-000000000010', 16,14, time '09:00', time '10:30',  4, 13, 3, 0, 0, '{}',              '[]')
) as v(id, spot, days, t_start, t_end, sw, ws, bf, bl, bs, products, pollution)
on conflict (id) do nothing;
