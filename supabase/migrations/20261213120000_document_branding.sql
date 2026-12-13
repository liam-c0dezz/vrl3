-- Document branding: a business logo library, a business-wide DocumentTheme
-- (design-tokens/document-theme.json, v1), per-document theme snapshots on
-- estimates and invoices, and the themed client portal snapshot.
--
-- Storage: logos live in the private `business-assets` bucket at
-- <organization_uuid>/logos/<logo_uuid>.png|jpg. The existing bucket policies
-- (first folder = current organization) already cover that path.

-- 1. Theme validation. Every key is optional and unknown keys are allowed, but
--    known keys must hold valid values. Mirrors isValidTheme in
--    design-tokens/document-theme.mjs.
create or replace function public.document_theme_is_valid(t jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(t) = 'object'
    and (not t ? 'version' or t->'version' = '1'::jsonb)
    and (not t ? 'template'
      or (jsonb_typeof(t->'template') = 'string' and t->>'template' in ('classic', 'modern', 'minimal')))
    and (not t ? 'brandColor'
      or (jsonb_typeof(t->'brandColor') = 'string' and t->>'brandColor' ~* '^#[0-9a-f]{6}$'))
    and (not t ? 'accentColor'
      or (jsonb_typeof(t->'accentColor') = 'string' and t->>'accentColor' ~* '^#[0-9a-f]{6}$'))
    and (not t ? 'font'
      or (jsonb_typeof(t->'font') = 'string' and t->>'font' in ('system', 'rounded', 'serif')))
    and (not t ? 'density'
      or (jsonb_typeof(t->'density') = 'string' and t->>'density' in ('comfortable', 'compact')))
    and (not t ? 'logoId'
      or jsonb_typeof(t->'logoId') = 'null'
      or (jsonb_typeof(t->'logoId') = 'string'
        and t->>'logoId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
    and (not t ? 'logoSize'
      or (jsonb_typeof(t->'logoSize') = 'string' and t->>'logoSize' in ('small', 'medium', 'large')))
    and (not t ? 'footerText'
      or (jsonb_typeof(t->'footerText') = 'string' and char_length(t->>'footerText') <= 200))
    and (not t ? 'show'
      or (jsonb_typeof(t->'show') = 'object'
        and not exists (
          select 1
          from jsonb_each(t->'show') entry
          where entry.key in ('logo', 'businessContact', 'paymentTerms', 'notes', 'footer')
            and jsonb_typeof(entry.value) <> 'boolean'
        ))),
    false
  );
$$;

-- Appearance stored on an estimate or invoice:
-- { "businessName": text <= 120, "accent"?: legacy color name, "theme"?: DocumentTheme }
create or replace function public.document_appearance_is_valid(a jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select a is null or coalesce(
    jsonb_typeof(a) = 'object'
    and coalesce(a->>'accent', 'blue') in ('blue', 'black', 'gray', 'green')
    and char_length(coalesce(a->>'businessName', '')) <= 120
    and (coalesce(jsonb_typeof(a->'theme'), 'null') = 'null'
      or public.document_theme_is_valid(a->'theme')),
    false
  );
$$;

grant execute on function public.document_theme_is_valid(jsonb) to authenticated, service_role;
grant execute on function public.document_appearance_is_valid(jsonb) to authenticated, service_role;

-- 2. Business-wide default theme.
alter table public.business_profiles
  add column if not exists document_theme jsonb not null default '{}'::jsonb;
alter table public.business_profiles
  add constraint business_profiles_document_theme_valid
  check (public.document_theme_is_valid(document_theme));

-- 3. Logo library: upload once, pick per business default or per document.
create table public.business_logos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  storage_path text not null,
  display_name text not null default 'Logo'
    check (char_length(btrim(display_name)) between 1 and 60),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg')),
  width integer check (width is null or width between 1 and 10000),
  height integer check (height is null or height between 1 and 10000),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- New uploads: <org>/logos/<uuid>.png|jpg. The legacy single logo
  -- (<org>/logo.jpg) is accepted so it can join the library without a copy.
  constraint business_logos_storage_path_valid check (
    (storage_path ~* '^[0-9a-f-]{36}/logos/[0-9a-f-]{36}\.(png|jpg)$'
      or storage_path ~* '^[0-9a-f-]{36}/logo\.(png|jpg|jpeg)$')
    and lower(split_part(storage_path, '/', 1)) = organization_id::text
  ),
  constraint business_logos_storage_path_unique unique (organization_id, storage_path)
);

create index business_logos_organization_id_idx
  on public.business_logos (organization_id, sort_order, created_at);

create trigger business_logos_set_updated_at
  before update on public.business_logos
  for each row execute function public.set_updated_at();

-- At most 6 logos per organization. The advisory lock serializes concurrent
-- inserts for one organization so two uploads cannot both pass the count.
create or replace function public.enforce_business_logo_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.organization_id = old.organization_id then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('business_logos:' || new.organization_id::text, 0));
  if (select count(*) from public.business_logos where organization_id = new.organization_id) >= 6 then
    raise exception 'A business can keep up to 6 logos. Delete one to add another.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_business_logo_limit() from public, anon, authenticated;

create trigger business_logos_limit
  before insert or update of organization_id on public.business_logos
  for each row execute function public.enforce_business_logo_limit();

-- Deleting a logo clears it from the business default so documents fall back
-- to "no logo" instead of pointing at a missing row.
create or replace function public.clear_deleted_business_logo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.business_profiles
  set document_theme = document_theme || jsonb_build_object('logoId', null)
  where organization_id = old.organization_id
    and lower(document_theme->>'logoId') = old.id::text;
  return old;
end;
$$;

create trigger business_logos_clear_default
  after delete on public.business_logos
  for each row execute function public.clear_deleted_business_logo();

alter table public.business_logos enable row level security;

create policy "members can manage business logos"
  on public.business_logos for all to authenticated
  using (public.is_organization_member(organization_id))
  with check (public.is_organization_member(organization_id));

grant select, insert, update, delete on public.business_logos to authenticated;
revoke all on public.business_logos from anon;

-- 4. Backfill: the existing single logo becomes the first library entry and
--    the business default. logo_storage_path stays for older app versions.
with legacy as (
  insert into public.business_logos (organization_id, storage_path, display_name, mime_type)
  select
    profile.organization_id,
    profile.logo_storage_path,
    'Logo',
    case when profile.logo_storage_path ~* '\.png$' then 'image/png' else 'image/jpeg' end
  from public.business_profiles profile
  where profile.logo_storage_path is not null
    and (profile.logo_storage_path ~* '^[0-9a-f-]{36}/logos/[0-9a-f-]{36}\.(png|jpg)$'
      or profile.logo_storage_path ~* '^[0-9a-f-]{36}/logo\.(png|jpg|jpeg)$')
    and lower(split_part(profile.logo_storage_path, '/', 1)) = profile.organization_id::text
  on conflict (organization_id, storage_path) do nothing
  returning id, organization_id
)
update public.business_profiles profile
set document_theme = profile.document_theme || jsonb_build_object('logoId', legacy.id::text)
from legacy
where profile.organization_id = legacy.organization_id
  and profile.document_theme->>'logoId' is null;

-- 5. Per-document appearance with an optional frozen theme.
alter table public.estimates drop constraint if exists estimates_appearance_valid;
alter table public.estimates add constraint estimates_appearance_valid
  check (public.document_appearance_is_valid(appearance));

alter table public.invoices add column if not exists appearance jsonb;
alter table public.invoices add constraint invoices_appearance_valid
  check (public.document_appearance_is_valid(appearance));

-- 6. Portal snapshot: unchanged fields from 20261022041820 plus the resolved
--    theme, business contact details (unless hidden) and whether a logo exists.
--    Storage paths never enter the snapshot; estimate-media serves the logo by token.
create or replace function public.build_estimate_portal_snapshot(p_estimate_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'estimate', jsonb_build_object(
      'id', estimate.id,
      'number', coalesce(estimate.estimate_number, 'EST-' || upper(left(estimate.id::text, 8))),
      'title', coalesce(estimate.title, project.title, 'Estimate'),
      'status', coalesce(estimate.status, 'Draft'),
      'issued_at', estimate.created_at,
      'subtotal', coalesce(estimate.subtotal, 0),
      'markup_percent', coalesce(estimate.markup_pct, 0),
      'markup_amount', coalesce(estimate.markup_amount, 0),
      'contingency_amount', coalesce(estimate.contingency_amount, 0),
      'total', coalesce(estimate.total, 0),
      'work_plan', coalesce(estimate.work_plan, '[]'::jsonb),
      'notes', coalesce(estimate.notes, ''),
      'appearance', coalesce(estimate.appearance, '{}'::jsonb),
      'exclusions', coalesce(to_jsonb(estimate.exclusions), '[]'::jsonb),
      'payment_terms', coalesce(estimate.payment_terms, ''),
      'theme', theme.resolved
    ),
    'project', jsonb_build_object(
      'id', project.id,
      'number', project.project_number,
      'title', project.title,
      'address', coalesce(project.address, '')
    ),
    'client', jsonb_build_object(
      'name', coalesce(client.name, 'Client'),
      'company', coalesce(client.company, '')
    ),
    'business', jsonb_build_object(
      'name', organization.name
    ) || case
      when profile.organization_id is not null
        and theme.resolved->'show'->'businessContact' is distinct from 'false'::jsonb
      then jsonb_build_object(
        'phone', profile.phone,
        'email', profile.email,
        'website', profile.website,
        'license_number', profile.license_number
      )
      else '{}'::jsonb
    end,
    'media', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', media.id,
          'kind', media.kind,
          'display_name', media.display_name
        )
        order by media.sort_order, media.created_at
      )
      from public.estimate_media media
      where media.estimate_id = estimate.id
    ), '[]'::jsonb)
  ) || case
    when theme.resolved->'show'->'logo' is distinct from 'false'::jsonb
      and exists (
        select 1
        from public.business_logos logo
        where logo.organization_id = estimate.organization_id
          and logo.id::text = lower(theme.resolved->>'logoId')
      )
    then jsonb_build_object('logo', jsonb_build_object('available', true))
    else '{}'::jsonb
  end
  from public.estimates estimate
  join public.projects project on project.id = estimate.project_id
  join public.organizations organization on organization.id = estimate.organization_id
  left join public.clients client on client.id = project.client_id
  left join public.business_profiles profile on profile.organization_id = estimate.organization_id
  cross join lateral (
    select case
      when jsonb_typeof(estimate.appearance->'theme') = 'object'
        then estimate.appearance->'theme'
      else coalesce(profile.document_theme, '{}'::jsonb)
        || case estimate.appearance->>'accent'
          when 'blue' then '{"brandColor": "#285C9B"}'::jsonb
          when 'black' then '{"brandColor": "#202124"}'::jsonb
          when 'gray' then '{"brandColor": "#60646C"}'::jsonb
          when 'green' then '{"brandColor": "#287052"}'::jsonb
          else '{}'::jsonb
        end
    end as resolved
  ) theme
  where estimate.id = p_estimate_id;
$$;

revoke all on function public.build_estimate_portal_snapshot(uuid)
  from public, anon, authenticated;

comment on column public.business_profiles.document_theme is
  'Business default DocumentTheme v1 (design-tokens/document-theme.json). Copied into estimates/invoices appearance.theme when a document is styled or sent.';
comment on table public.business_logos is
  'Logo library (max 6 per organization). Files are private in business-assets; the client portal receives them only through estimate-media with a share token.';
