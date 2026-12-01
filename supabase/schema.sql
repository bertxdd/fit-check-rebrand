-- Fit Check v3 schema for Supabase (Postgres).
-- Run this whole file once in the Supabase SQL Editor.
-- Same tables as the v2 MySQL dump: users, items (was shirts), fits, fit_items.

-- --------------------------------------------------------
-- 1. Types
-- --------------------------------------------------------

create type clothing_category as enum
  ('tshirt','short','socks','shoes','hat','sweater','jacket','hoodie');

-- --------------------------------------------------------
-- 2. Tables
-- --------------------------------------------------------

-- users: profile row for each account. Login credentials (email, password hash)
-- live in Supabase's auth.users, so there is no password column here.
create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  email text not null unique,
  created_at timestamptz not null default now()
);

-- items: one row per clothing piece (v2 name: shirts)
create table public.items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 150),
  category clothing_category not null default 'tshirt',
  image_path text not null,
  created_at timestamptz not null default now()
);

-- fits: a saved outfit
create table public.fits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 150),
  created_at timestamptz not null default now()
);

-- fit_items: the pieces in a fit, at most one per category
create table public.fit_items (
  id uuid primary key default gen_random_uuid(),
  fit_id uuid not null references public.fits(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  category clothing_category not null,
  unique (fit_id, category)
);

create index idx_items_user on public.items(user_id);
create index idx_items_user_category on public.items(user_id, category);
create index idx_fits_user on public.fits(user_id);
create index idx_fit_items_item on public.fit_items(item_id);

-- --------------------------------------------------------
-- 3. Create the users row automatically at sign up
-- --------------------------------------------------------
-- The app passes the name in sign-up metadata:
--   supabase.auth.signUp({ email, password, options: { data: { name } } })

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.users (id, name, email)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''), split_part(new.email, '@', 1)), 100),
    new.email
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- keep users.email in step if the account email changes
create or replace function public.sync_user_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.users set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function public.sync_user_email();

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.sync_user_email() from public, anon, authenticated;

-- --------------------------------------------------------
-- 4. Row Level Security
-- --------------------------------------------------------

alter table public.users enable row level security;
alter table public.items enable row level security;
alter table public.fits enable row level security;
alter table public.fit_items enable row level security;

create policy "users: read own" on public.users
  for select to authenticated
  using (id = (select auth.uid()));

create policy "users: update own" on public.users
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "items: owner only" on public.items
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "fits: owner only" on public.fits
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "fit_items: owner only" on public.fit_items
  for all to authenticated
  using (
    exists (select 1 from public.fits f
            where f.id = fit_items.fit_id and f.user_id = (select auth.uid()))
  )
  with check (
    exists (select 1 from public.fits f
            where f.id = fit_items.fit_id and f.user_id = (select auth.uid()))
    and exists (select 1 from public.items i
            where i.id = fit_items.item_id and i.user_id = (select auth.uid()))
  );

-- --------------------------------------------------------
-- 5. Atomic save_fit function
-- --------------------------------------------------------
-- Saves a fit and its pieces in one transaction. Runs with the caller's
-- permissions, so Row Level Security still applies.

create or replace function public.save_fit(p_name text, p_items jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_fit_id uuid;
  v_count int;
begin
  if jsonb_array_length(p_items) = 0 then
    raise exception 'At least one item is required';
  end if;

  insert into fits (user_id, name)
  values ((select auth.uid()), p_name)
  returning id into v_fit_id;

  insert into fit_items (fit_id, item_id, category)
  select v_fit_id, i.id, i.category
  from items i
  where i.id in (select value::uuid from jsonb_array_elements_text(p_items));

  get diagnostics v_count = row_count;
  if v_count <> jsonb_array_length(p_items) then
    raise exception 'One or more selected items no longer exist';
  end if;

  return v_fit_id;
end;
$$;

-- --------------------------------------------------------
-- 6. Storage bucket for clothing images
-- --------------------------------------------------------
-- Files are stored as <user_id>/<random>.png. The bucket is public so images
-- load from a plain URL. Make it private and use signed URLs for stricter privacy.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wardrobe', 'wardrobe', true, 5242880,
        array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

create policy "wardrobe: upload to own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'wardrobe'
              and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "wardrobe: delete own files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'wardrobe'
         and (storage.foldername(name))[1] = (select auth.uid())::text);
