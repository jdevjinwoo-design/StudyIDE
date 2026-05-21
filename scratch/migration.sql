-- 1. public.users 테이블 생성 (Supabase Auth와 1:1 관계 연동)
create table if not exists public.users (
  id uuid references auth.users(id) on delete cascade primary key,
  purchased_tokens integer not null default 0,
  remaining_tokens integer not null default 0,
  created_at timestamp with time zone default now() not null
);

-- 2. public.users 테이블 RLS 활성화 및 정책 추가
alter table public.users enable row level security;

drop policy if exists "Users can view own profile" on public.users;
create policy "Users can view own profile" on public.users
  for select using (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.users;
create policy "Users can update own profile" on public.users
  for update using (auth.uid() = id);

drop policy if exists "Allow service role full access" on public.users;
create policy "Allow service role full access" on public.users
  for all using (true);

-- 3. public.projects 외래키가 auth.users 대신 public.users를 가리키도록 변경
alter table public.projects 
  drop constraint if exists projects_user_id_fkey,
  add constraint projects_user_id_fkey foreign key (user_id) references public.users(id) on delete cascade;

-- 4. public.slides 테이블에 method 컬럼 추가 (lite 또는 deep 모드 로깅)
alter table public.slides
  add column if not exists method text check (method in ('lite', 'deep')) default 'lite';

-- 5. public.method_cost 테이블 생성 (시간에 따른 단가 변동이력 관리)
create table if not exists public.method_cost (
  id bigint generated always as identity primary key,
  method text not null check (method in ('lite', 'deep')),
  cost integer not null check (cost >= 0),
  changed_date timestamp with time zone default now() not null
);

-- 6. public.method_cost RLS 활성화 및 전체 인증된 유저 읽기 정책 추가
alter table public.method_cost enable row level security;

drop policy if exists "Allow read for authenticated users" on public.method_cost;
create policy "Allow read for authenticated users" on public.method_cost
  for select using (auth.role() = 'authenticated');

drop policy if exists "Allow service role full access" on public.method_cost;
create policy "Allow service role full access" on public.method_cost
  for all using (true);

-- 7. Supabase Auth 가입 시 public.users 테이블에 자동으로 기본 토큰 1400개를 넣어 행을 생성해주는 트리거 함수 추가 (선택사항 - 복구용 및 자동 가입용)
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.users (id, purchased_tokens, remaining_tokens)
  values (new.id, 1400, 1400)
  on conflict (id) do nothing;
  return new;
end;
$$ language plpgsql security definer;

-- 트리거 바인딩 (이미 존재하는 가입 이벤트에 바인딩)
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();
