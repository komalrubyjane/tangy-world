-- 0053 — Archive milestones and artefacts move into the CMS (audit M-10).
--
-- Before this, /archive, /archive/museum-timeline, /archive/past-memories and
-- the home page's archive modal showed a hard-coded history from the
-- frontend (src/pages/ArchivePage.jsx, src/data/mockData.js,
-- src/data/mock/archive.js). It was placeholder copy written for the design —
-- the two timelines even disagree about 2016 — yet it was presented as fact.
--
-- archive_entries holds both kinds of entry:
--   milestone  a dated moment on the timeline (year, title, details)
--   artefact   an object from the archive (poster, ticket stub, press
--              clipping, note…) with a category, headline, details and image
-- Same content model as programmes (0031): draft → published (scheduled by
-- published_at) → archived; publishing needs content.publish; editing uses
-- the sessions content area (content.manage_sessions); every change audited.
--
-- Seeds: every entry the site used to show is imported as a DRAFT, so
-- nothing unverified stays public. The team reviews them in Admin → Content
-- → Archive, corrects or deletes them, and publishes the true ones; until
-- then the public archive simply hides those sections.

begin;

do $$
begin
  if to_regprocedure('public.content_can(text,text)') is null
     or to_regprocedure('public.content_guard_publish()') is null
     or to_regprocedure('public.audit_row_change()') is null then
    raise exception 'STOP: 0053 expects content_can / content_guard_publish (0028) and audit_row_change (0017).';
  end if;
end $$;

create table if not exists archive_entries (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  kind text not null check (kind in ('milestone', 'artefact')),
  title text not null check (length(btrim(title)) between 1 and 160),
  year int not null check (year between 1900 and 2100),
  category text check (category is null or length(category) <= 60),
  headline text check (headline is null or length(headline) <= 160),
  details text not null default '' check (length(details) <= 2000),
  image_url text check (image_url is null or image_url ~ '^(/|https://)\S+$'),
  sort_order int not null default 0,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  published_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists archive_entries_public_idx on archive_entries (kind, status, year, sort_order);

drop trigger if exists archive_entries_guard on archive_entries;
create trigger archive_entries_guard before insert or update on archive_entries for each row execute function content_guard_publish();
drop trigger if exists archive_entries_audit on archive_entries;
create trigger archive_entries_audit after insert or update or delete on archive_entries for each row execute function audit_row_change('archive_entry');

alter table archive_entries enable row level security;
drop policy if exists "archive_entries: public published" on archive_entries;
create policy "archive_entries: public published" on archive_entries for select using (status = 'published' and published_at <= now());
drop policy if exists "archive_entries: console read" on archive_entries;
create policy "archive_entries: console read" on archive_entries for select to authenticated using (content_can('view', 'sessions'));
drop policy if exists "archive_entries: create" on archive_entries;
create policy "archive_entries: create" on archive_entries for insert to authenticated with check (content_can('create', 'sessions'));
drop policy if exists "archive_entries: edit" on archive_entries;
create policy "archive_entries: edit" on archive_entries for update to authenticated using (content_can('edit', 'sessions')) with check (content_can('edit', 'sessions'));
drop policy if exists "archive_entries: delete" on archive_entries;
create policy "archive_entries: delete" on archive_entries for delete to authenticated using (content_can('delete', 'sessions'));

grant select on archive_entries to anon, authenticated;
grant insert, update, delete on archive_entries to authenticated;

-- Seeds: what the site showed until now, as drafts to review. ------------------
insert into archive_entries (slug, kind, title, year, category, headline, details, image_url, sort_order, status) values
  -- /archive "Museum timeline" (src/pages/ArchivePage.jsx)
  ('first-stepwell-session-2016', 'milestone', 'First stepwell session', 2016, null, null,
   'Bansilalpet Stepwell cleared of debris; 45 guests gather for acoustic raga.', null, 10, 'draft'),
  ('taramati-expansion-2019', 'milestone', 'The Taramati expansion', 2019, null, 'Open-air heritage',
   '12 arches pavilion activated for 250 acoustics enthusiasts.', null, 20, 'draft'),
  ('analog-tape-initiative-2022', 'milestone', 'Analog tape initiative', 2022, null, null,
   '1/4-inch tape recording studio setup inside Old City Haveli.', null, 30, 'draft'),
  ('thirty-sessions-archived-2025', 'milestone', '30+ sessions archived', 2025, null, null,
   'Full heritage soundscape collection published in physical & digital archives.', null, 40, 'draft'),
  -- /archive/museum-timeline (src/data/mock/archive.js) — differs from the list above
  ('the-first-session-2016', 'milestone', 'The first session', 2016, null, null,
   'Eleven listeners, one violinist, a courtyard in the Old City.', null, 11, 'draft'),
  ('bansilalpet-stepwell-restored-2019', 'milestone', 'Bansilalpet stepwell restored', 2019, null, null,
   'Our primary venue reopens after a heritage conservation project.', null, 21, 'draft'),
  ('the-archive-begins-2021', 'milestone', 'The archive begins', 2021, null, null,
   'First systematic 35mm documentation of every session.', null, 25, 'draft'),
  ('digital-passport-launches-2023', 'milestone', 'Digital passport launches', 2023, null, null,
   'Patrons begin collecting session stamps across the city.', null, 35, 'draft'),
  ('vol-4-and-beyond-2026', 'milestone', 'Vol. 4 and beyond', 2026, null, null,
   'Ten years of unamplified music in Hyderabad heritage spaces.', null, 50, 'draft'),
  -- Artefacts (src/data/mockData.js archiveItems)
  ('concert-poster-vol-01', 'artefact', 'Vintage concert poster — Vol. 01', 2016, 'Poster', 'Hand-screenprinted in Hyderabad',
   'Limited 100-copy screenprinted poster on 300gsm recycled cream paper. Printed at Old City print press using oil inks.', '/media/gallery/tangy1.jpg', 10, 'draft'),
  ('ticket-stub-09100', 'artefact', 'Admit one ticket stub #09100', 2018, 'Ticket stub', 'Archive entry no. 09100',
   'Original perforated ticket stub stamped with vintage ink seal. Used during the first midnight stepwell gathering.', '/media/gallery/tangy3.jpg', 20, 'draft'),
  ('newspaper-press-feature', 'artefact', 'Newspaper press feature', 2020, 'Press clipping', 'The Deccan Chronicle exclusive',
   '"How Tangy Sessions revived forgotten heritage stepwells through secret live acoustic concerts." (Placeholder text — confirm the real article before publishing.)', '/media/gallery/tangy5.jpg', 30, 'draft'),
  ('artist-liner-notes', 'artefact', 'Handwritten artist liner notes', 2023, 'Handwritten note', 'Field notebook file #04',
   'Original notebook page written by Arjuna outlining the acoustic echo tuning for Bansilalpet Stepwell.', '/media/gallery/tangy8.jpg', 40, 'draft')
on conflict (slug) do nothing;

commit;
