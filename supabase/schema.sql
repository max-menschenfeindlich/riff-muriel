-- Dig's server (Supabase). Paste all of this in Supabase → SQL Editor → New query → Run. Running it again is safe.
-- Every table has row level security: a person can only change their own things; profiles and follows are
-- readable by signed-in people (for friends); a shared playlist only by its owner and its collaborators.

-- profiles: the online identity (@username, name, photo) and what friends see
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9_.]{3,20}$'),
  display_name text check (char_length(display_name) <= 40),
  avatar text check (char_length(avatar) <= 120000),          -- a small jpeg as a data: url
  now_playing jsonb,
  public_playlists jsonb not null default '[]'::jsonb,
  followed_artists jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "profiles: signed-in people read" on public.profiles;
create policy "profiles: signed-in people read" on public.profiles for select to authenticated using (true);
drop policy if exists "profiles: own insert" on public.profiles;
create policy "profiles: own insert" on public.profiles for insert to authenticated with check (auth.uid() = id);
drop policy if exists "profiles: own update" on public.profiles;
create policy "profiles: own update" on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- user_data: everything Sync carries (playlists, favorites, history, listening stats, settings), one row per person
create table if not exists public.user_data (
  user_id uuid primary key references auth.users on delete cascade,
  snapshot jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.user_data enable row level security;
drop policy if exists "user_data: own" on public.user_data;
create policy "user_data: own" on public.user_data for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- follows: "Add" on someone's profile. Two people who added each other are friends.
create table if not exists public.follows (
  follower uuid not null references auth.users on delete cascade,
  followee uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower, followee),
  check (follower <> followee)
);
alter table public.follows enable row level security;
drop policy if exists "follows: signed-in people read" on public.follows;
create policy "follows: signed-in people read" on public.follows for select to authenticated using (true);
drop policy if exists "follows: own add" on public.follows;
create policy "follows: own add" on public.follows for insert to authenticated with check (auth.uid() = follower);
drop policy if exists "follows: own remove" on public.follows;
create policy "follows: own remove" on public.follows for delete to authenticated using (auth.uid() = follower);

-- shared_playlists: collaborative playlists, changed live by everyone in members
create table if not exists public.shared_playlists (
  id text primary key check (char_length(id) <= 80),
  owner uuid not null references auth.users on delete cascade,
  members uuid[] not null default '{}',
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.shared_playlists enable row level security;
drop policy if exists "shared: members read" on public.shared_playlists;
create policy "shared: members read" on public.shared_playlists for select to authenticated using (auth.uid() = owner or auth.uid() = any(members));
drop policy if exists "shared: owner creates" on public.shared_playlists;
create policy "shared: owner creates" on public.shared_playlists for insert to authenticated with check (auth.uid() = owner);
drop policy if exists "shared: members edit" on public.shared_playlists;
create policy "shared: members edit" on public.shared_playlists for update to authenticated using (auth.uid() = owner or auth.uid() = any(members)) with check (auth.uid() = owner or auth.uid() = any(members));
drop policy if exists "shared: owner deletes" on public.shared_playlists;
create policy "shared: owner deletes" on public.shared_playlists for delete to authenticated using (auth.uid() = owner);

-- live updates (collaborative playlists, friends' "listening to"); your own sync data is fetched, not pushed (it's big)
alter table public.shared_playlists replica identity full;
do $$ begin
  begin alter publication supabase_realtime add table public.shared_playlists; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.profiles; exception when duplicate_object then null; end;
end $$;

-- the signed-in role may use these tables (newer Supabase projects don't grant it by themselves); what each
-- person may see or change is still decided by the policies above
grant usage on schema public to anon, authenticated;
grant all on all tables in schema public to authenticated;
alter default privileges in schema public grant all on tables to authenticated;

-- Dig: the artists you play most, for your friends' "musical match"
alter table public.profiles add column if not exists top_artists jsonb not null default '[]'::jsonb;

-- Dig: songs you upload as an artist. The files go in the "uploads" storage bucket (your own folder only); the
-- songs' details in public.uploads. Signed-in people (your friends) can list and play them.
insert into storage.buckets (id, name, public, file_size_limit)
values ('uploads', 'uploads', true, 52428800)
on conflict (id) do update set public = true, file_size_limit = 52428800;
drop policy if exists "uploads: own folder add" on storage.objects;
create policy "uploads: own folder add" on storage.objects for insert to authenticated
  with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "uploads: own folder remove" on storage.objects;
create policy "uploads: own folder remove" on storage.objects for delete to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);

create table if not exists public.uploads (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  path text not null,
  cover text check (char_length(cover) <= 120000),
  duration real,
  created_at timestamptz not null default now()
);
alter table public.uploads enable row level security;
drop policy if exists "uploads: signed-in people read" on public.uploads;
create policy "uploads: signed-in people read" on public.uploads for select to authenticated using (true);
drop policy if exists "uploads: own add" on public.uploads;
create policy "uploads: own add" on public.uploads for insert to authenticated with check (auth.uid() = owner);
drop policy if exists "uploads: own remove" on public.uploads;
create policy "uploads: own remove" on public.uploads for delete to authenticated using (auth.uid() = owner);
grant all on public.uploads to authenticated;
