-- StudyIDE Supabase 초기 설정 (Supabase 대시보드 → SQL Editor에 통째로 붙여넣고 Run)

-- 1. 사용자별 토큰 잔액
create table if not exists public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  purchased_tokens integer not null default 0,
  remaining_tokens integer not null default 0,
  created_at timestamptz not null default now()
);

-- 2. 프로젝트 (강의 1개 = 프로젝트 1개)
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  title text not null,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 3. 슬라이드별 분석 결과
create table if not exists public.slides (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  slide_number integer not null,
  summary text,
  ai_threads jsonb not null default '[]'::jsonb,
  quiz jsonb,
  image_overview text,
  method text default 'lite' check (method in ('lite', 'deep')),
  unique (project_id, slide_number)
);

-- 4. 분석 모드별 토큰 단가
create table if not exists public.method_cost (
  id bigint generated always as identity primary key,
  method text not null check (method in ('lite', 'deep')),
  cost integer not null check (cost >= 0),
  changed_date timestamptz not null default now()
);
insert into public.method_cost (method, cost)
select m, c from (values ('lite', 20), ('deep', 50)) v(m, c)
where not exists (select 1 from public.method_cost);

-- 5. 행 단위 보안(RLS): 자기 데이터만 읽고 쓰기
alter table public.users enable row level security;
alter table public.projects enable row level security;
alter table public.slides enable row level security;
alter table public.method_cost enable row level security;

drop policy if exists "own profile select" on public.users;
create policy "own profile select" on public.users for select using (auth.uid() = id);
drop policy if exists "own profile insert" on public.users;
create policy "own profile insert" on public.users for insert with check (auth.uid() = id);
drop policy if exists "own profile update" on public.users;
create policy "own profile update" on public.users for update using (auth.uid() = id);

drop policy if exists "own projects" on public.projects;
create policy "own projects" on public.projects for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own slides" on public.slides;
create policy "own slides" on public.slides for all
  using (exists (select 1 from public.projects p where p.id = project_id and p.user_id = auth.uid()))
  with check (exists (select 1 from public.projects p where p.id = project_id and p.user_id = auth.uid()));

drop policy if exists "read costs" on public.method_cost;
create policy "read costs" on public.method_cost for select using (auth.role() = 'authenticated');

-- 6. 새 계정이 생기면 기본 토큰 1,400개 지급
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.users (id, purchased_tokens, remaining_tokens)
  values (new.id, 1400, 1400)
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 7. PDF·강의록 저장소 (비공개 버킷, 경로 첫 폴더 = 내 사용자 ID)
insert into storage.buckets (id, name, public)
values ('project-files', 'project-files', false)
on conflict (id) do nothing;

drop policy if exists "own files" on storage.objects;
create policy "own files" on storage.objects for all to authenticated
  using (bucket_id = 'project-files' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'project-files' and (storage.foldername(name))[1] = auth.uid()::text);
