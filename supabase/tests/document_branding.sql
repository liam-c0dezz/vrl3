-- Document branding: theme validation, logo library RLS and limits, document
-- appearance, and the themed portal snapshot. Run against a migrated database
-- (psql -v ON_ERROR_STOP=1 -f). Creates its own fixtures; everything rolls back.
begin;

-- Theme validation mirrors design-tokens/document-theme.mjs isValidTheme.
do $$
begin
  assert public.document_theme_is_valid('{}'), 'empty theme is valid';
  assert public.document_theme_is_valid('{"unknownKey": 1}'), 'unknown keys are allowed';
  assert public.document_theme_is_valid('{"version":1,"template":"modern","brandColor":"#1D5297","accentColor":"#347fe5","font":"serif","density":"compact","logoId":null,"logoSize":"large","show":{"logo":false,"notes":true},"footerText":"Thanks"}'), 'full theme is valid';
  assert not public.document_theme_is_valid('{"brandColor":"red"}'), 'named colors are rejected';
  assert not public.document_theme_is_valid('{"brandColor":"#12345"}'), 'short hex is rejected';
  assert not public.document_theme_is_valid('{"template":"fancy"}'), 'unknown template is rejected';
  assert not public.document_theme_is_valid('{"version":2}'), 'only version 1';
  assert not public.document_theme_is_valid('{"logoId":"logo.png"}'), 'logoId must be a uuid';
  assert not public.document_theme_is_valid('{"show":{"notes":"no"}}'), 'show values are booleans';
  assert not public.document_theme_is_valid('{"show":[]}'), 'show is an object';
  assert not public.document_theme_is_valid(jsonb_build_object('footerText', repeat('x', 201))), 'footer max 200';
  assert not public.document_theme_is_valid('[]'), 'theme must be an object';
  assert not public.document_theme_is_valid(null), 'null is not a theme';
  assert public.document_appearance_is_valid(null), 'no appearance is valid';
  assert public.document_appearance_is_valid('{"accent":"green","businessName":"X"}'), 'legacy appearance stays valid';
  assert public.document_appearance_is_valid('{"businessName":"X","theme":{"template":"minimal"}}'), 'appearance with theme';
  assert not public.document_appearance_is_valid('{"theme":{"brandColor":"blue"}}'), 'appearance theme is validated';
  assert not public.document_appearance_is_valid('{"accent":"pink"}'), 'legacy accent list is unchanged';
  assert not has_table_privilege('anon', 'public.business_logos', 'select'), 'anon cannot read logos';
  assert (select relrowsecurity from pg_class where oid = 'public.business_logos'::regclass), 'RLS enabled on business_logos';
end;
$$;

-- Fixtures: two organizations, one member each, a project, client and estimate.
create temporary table branding_fixture (key text primary key, id uuid) on commit drop;
grant select on branding_fixture to authenticated;
insert into branding_fixture values
  ('user_a', gen_random_uuid()), ('user_b', gen_random_uuid()),
  ('org_a', gen_random_uuid()), ('org_b', gen_random_uuid()),
  ('client', gen_random_uuid()), ('project', gen_random_uuid()), ('estimate', gen_random_uuid()),
  ('logo', gen_random_uuid());

do $$
declare
  f jsonb := (select jsonb_object_agg(key, id) from branding_fixture);
begin
  insert into auth.users (id, email) values
    ((f->>'user_a')::uuid, 'branding-a@example.test'), ((f->>'user_b')::uuid, 'branding-b@example.test');
  insert into public.organizations (id, name, owner_user_id) values
    ((f->>'org_a')::uuid, 'Branding Org A', (f->>'user_a')::uuid),
    ((f->>'org_b')::uuid, 'Branding Org B', (f->>'user_b')::uuid);
  insert into public.organization_members (organization_id, user_id, role) values
    ((f->>'org_a')::uuid, (f->>'user_a')::uuid, 'owner'),
    ((f->>'org_b')::uuid, (f->>'user_b')::uuid, 'owner');
  insert into public.business_profiles (organization_id, business_name, phone, email, website, license_number)
  values ((f->>'org_a')::uuid, 'Northside Builders', '555-0100', 'hello@northside.example', 'northside.example', 'LIC-42')
  on conflict (organization_id) do update set phone = excluded.phone, email = excluded.email,
    website = excluded.website, license_number = excluded.license_number;
  insert into public.clients (id, organization_id, name, company)
  values ((f->>'client')::uuid, (f->>'org_a')::uuid, 'Taylor Client', '');
  insert into public.projects (id, organization_id, client_id, project_number, title, address, status)
  values ((f->>'project')::uuid, (f->>'org_a')::uuid, (f->>'client')::uuid, 'PRJ-90001', 'Branding test', '1 Test St', 'Draft');
  insert into public.estimates (id, organization_id, project_id, estimate_number, title, status, total, payment_terms)
  values ((f->>'estimate')::uuid, (f->>'org_a')::uuid, (f->>'project')::uuid, 'EST-9001', 'Branding test', 'Draft', 1200, 'Net 15');
end;
$$;

-- Member A manages their own logo library.
select set_config('request.jwt.claim.sub', (select id::text from branding_fixture where key = 'user_a'), true);
set local role authenticated;

do $$
declare
  org_a uuid := (select id from branding_fixture where key = 'org_a');
  org_b uuid := (select id from branding_fixture where key = 'org_b');
  logo uuid := (select id from branding_fixture where key = 'logo');
  i integer;
begin
  insert into public.business_logos (id, organization_id, storage_path, display_name, mime_type, width, height)
  values (logo, org_a, org_a::text || '/logos/' || logo::text || '.png', 'Main logo', 'image/png', 512, 256);
  assert (select count(*) from public.business_logos where id = logo) = 1, 'member can add a logo';

  begin
    insert into public.business_logos (organization_id, storage_path, mime_type)
    values (org_b, org_b::text || '/logos/' || gen_random_uuid()::text || '.png', 'image/png');
    raise exception 'non-member insert unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.business_logos (organization_id, storage_path, mime_type)
    values (org_a, org_b::text || '/logos/' || gen_random_uuid()::text || '.png', 'image/png');
    raise exception 'foreign storage path unexpectedly accepted';
  exception when check_violation then null;
  end;

  begin
    insert into public.business_logos (organization_id, storage_path, mime_type)
    values (org_a, org_a::text || '/logos/' || gen_random_uuid()::text || '.gif', 'image/gif');
    raise exception 'gif unexpectedly accepted';
  exception when check_violation then null;
  end;

  for i in 2..6 loop
    insert into public.business_logos (organization_id, storage_path, mime_type, sort_order)
    values (org_a, org_a::text || '/logos/' || gen_random_uuid()::text || '.jpg', 'image/jpeg', i);
  end loop;
  begin
    insert into public.business_logos (organization_id, storage_path, mime_type)
    values (org_a, org_a::text || '/logos/' || gen_random_uuid()::text || '.png', 'image/png');
    raise exception 'seventh logo unexpectedly accepted';
  exception when check_violation then null;
  end;
  delete from public.business_logos where organization_id = org_a and sort_order = 6;

  -- Business default theme.
  update public.business_profiles
  set document_theme = jsonb_build_object('brandColor', '#0F6E6E', 'template', 'modern', 'logoId', logo::text)
  where organization_id = org_a;
  assert (select document_theme->>'brandColor' from public.business_profiles where organization_id = org_a) = '#0F6E6E',
    'member saves the business theme';
  begin
    update public.business_profiles set document_theme = '{"brandColor":"red"}' where organization_id = org_a;
    raise exception 'invalid business theme unexpectedly saved';
  exception when check_violation then null;
  end;

  -- Document appearance.
  update public.estimates set appearance = '{"accent":"green","businessName":"Legacy Builders"}'
  where id = (select id from branding_fixture where key = 'estimate');
  begin
    update public.estimates set appearance = '{"businessName":"X","theme":{"font":"comic"}}'
    where id = (select id from branding_fixture where key = 'estimate');
    raise exception 'invalid estimate theme unexpectedly saved';
  exception when check_violation then null;
  end;
end;
$$;

-- Member B cannot see A's logos.
reset role;
select set_config('request.jwt.claim.sub', (select id::text from branding_fixture where key = 'user_b'), true);
set local role authenticated;
do $$
begin
  assert (select count(*) from public.business_logos
    where organization_id = (select id from branding_fixture where key = 'org_a')) = 0,
    'non-member cannot read another organization''s logos';
end;
$$;
reset role;

-- Portal snapshot as member A.
select set_config('request.jwt.claim.sub', (select id::text from branding_fixture where key = 'user_a'), true);
do $$
declare
  estimate_id uuid := (select id from branding_fixture where key = 'estimate');
  org_a uuid := (select id from branding_fixture where key = 'org_a');
  logo uuid := (select id from branding_fixture where key = 'logo');
  link jsonb;
  snapshot jsonb;
begin
  -- Legacy accent over the business default.
  link := public.create_estimate_share_link(estimate_id);
  snapshot := public.get_public_estimate(link->>'token');
  assert snapshot#>>'{estimate,theme,brandColor}' = '#287052', 'legacy accent wins over the business brand color';
  assert snapshot#>>'{estimate,theme,template}' = 'modern', 'business default template is used';
  assert snapshot#>>'{estimate,appearance,accent}' = 'green', 'appearance is still in the snapshot';
  assert snapshot#>>'{logo,available}' = 'true', 'logo is available';
  assert snapshot#>>'{business,phone}' = '555-0100', 'business contact is included';
  assert snapshot#>>'{business,license_number}' = 'LIC-42', 'license number is included';
  assert position('storage_path' in snapshot::text) = 0, 'no storage_path key in the snapshot';
  assert position('/logos/' in snapshot::text) = 0, 'no storage path value in the snapshot';
  assert snapshot#>>'{estimate,theme,logoId}' = logo::text, 'snapshot keeps the logo id for estimate-media';

  -- A frozen document theme wins and can hide the logo and contact details.
  update public.estimates
  set appearance = jsonb_build_object('businessName', 'Northside', 'theme',
    jsonb_build_object('brandColor', '#5B3A8E', 'logoId', logo::text,
      'show', jsonb_build_object('logo', false, 'businessContact', false)))
  where id = estimate_id;
  snapshot := public.build_estimate_portal_snapshot(estimate_id);
  assert snapshot#>>'{estimate,theme,brandColor}' = '#5B3A8E', 'document theme wins';
  assert snapshot->'logo' is null, 'hidden logo is not offered';
  assert snapshot#>'{business,phone}' is null, 'hidden contact details are left out';

  -- Deleting the logo clears the default and the snapshot stops offering it.
  update public.estimates set appearance = null where id = estimate_id;
  delete from public.business_logos where id = logo;
  assert (select document_theme->'logoId' from public.business_profiles where organization_id = org_a) = 'null'::jsonb,
    'deleting a logo clears the business default';
  snapshot := public.build_estimate_portal_snapshot(estimate_id);
  assert snapshot->'logo' is null, 'deleted logo is not offered';
  assert snapshot#>>'{estimate,theme,brandColor}' = '#0F6E6E', 'business default applies without appearance';

  -- Invoices use the same appearance rule (column check; invoice fixtures need app data).
  assert exists (select 1 from pg_constraint where conname = 'invoices_appearance_valid'
    and conrelid = 'public.invoices'::regclass), 'invoices.appearance is validated';
  assert exists (select 1 from information_schema.columns where table_schema = 'public'
    and table_name = 'invoices' and column_name = 'appearance' and data_type = 'jsonb'), 'invoices.appearance exists';
end;
$$;

rollback;
