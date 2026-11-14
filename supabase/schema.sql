-- ════════════════════════════════════════════════════════════════════════════
--  Inkwell · Supabase schema (PostgreSQL + Realtime)
--  Chạy toàn bộ file này trong Supabase Dashboard → SQL Editor → Run.
--  File idempotent: chạy lại nhiều lần không lỗi, không mất dữ liệu.
-- ════════════════════════════════════════════════════════════════════════════
--  Ghi chú thiết kế
--  • id dạng text (app tự sinh id ổn định → seed & đồng bộ offline-first dễ dàng).
--  • Cột `rev` (epoch ms) = phiên bản của dòng. Client chỉ áp dụng thay đổi Realtime
--    có rev mới hơn bản đang giữ → không bị "echo" ghi đè tiến trình mới hơn.
--  • Ngoài các cột trong đặc tả có thêm vài cột phụ trợ (unit_number, description,
--    example_sentence, color, kind, result…) để không mất thông tin khi đồng bộ.
-- ════════════════════════════════════════════════════════════════════════════

-- 0) TEACHERS (tài khoản giáo viên + mã lớp) ────────────────────────────────────
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.teachers (
  id          text primary key,
  name        text not null,
  username    text not null unique,            -- tên đăng nhập hoặc email, chữ thường
  code        text not null unique,            -- mã giáo viên, CHỮ HOA (THAYHUY, GV-6829)
  created_at  timestamptz not null default now(),
  rev         bigint not null default 0,
  constraint teachers_code_chk check (code ~ '^[A-Z0-9][A-Z0-9-]{2,19}$'),
  constraint teachers_username_chk check (username = lower(username) and length(username) between 3 and 80)
);

-- 1) UNITS ────────────────────────────────────────────────────────────────────
create table if not exists public.units (
  id               text primary key,
  grade            int  not null check (grade between 1 and 12),
  unit_number      int  not null default 1,
  title            text not null,
  topic            text not null default '',
  description      text not null default '',
  grammar_content  text not null default '',
  created_at       timestamptz not null default now(),
  rev              bigint not null default 0
);

-- 2) STUDENTS (tạo trước vocabulary vì vocabulary tham chiếu tới students) ───
create table if not exists public.students (
  id                 text primary key,
  name               text not null,
  slug               text not null unique,
  grade              int  not null,
  assigned_unit_ids  text[] not null default '{}',
  streak_days        int  not null default 0,
  last_study_date    date,
  color              text not null default '#D97736',
  created_at         timestamptz not null default now(),
  rev                bigint not null default 0
);

-- 3) VOCABULARY ───────────────────────────────────────────────────────────────
create table if not exists public.vocabulary (
  id                 text primary key,
  unit_id            text references public.units(id) on delete cascade,
  custom_student_id  text references public.students(id) on delete cascade,
  word               text not null,
  part_of_speech     text not null default 'n',
  ipa                text not null default '',
  meaning            text not null default '',
  topic              text not null default '',
  hint_pattern       text not null default '',
  context_sentence   text not null default '',   -- câu khuyết từ "_______"
  example_sentence   text not null default '',   -- câu ví dụ đầy đủ (flashcard)
  distractors        jsonb not null default '[]'::jsonb,
  created_at         timestamptz not null default now(),
  rev                bigint not null default 0,
  constraint vocabulary_owner_chk check (unit_id is not null or custom_student_id is not null)
);
create index if not exists vocabulary_unit_idx    on public.vocabulary(unit_id);
create index if not exists vocabulary_student_idx on public.vocabulary(custom_student_id);

-- 4) STUDENT_WORD_PROGRESS ────────────────────────────────────────────────────
create table if not exists public.student_word_progress (
  id                 text primary key,              -- '<student_id>:<vocab_id>'
  student_id         text not null references public.students(id) on delete cascade,
  vocab_id           text not null references public.vocabulary(id) on delete cascade,
  mastery_level      smallint not null default 0 check (mastery_level in (0, 50, 100)),
  total_attempts     int not null default 0,         -- số bài tập đã hoàn thành có từ này
  wrong_count        int not null default 0,         -- tổng số lần sai tích lũy
  last_practiced_at  timestamptz,
  rev                bigint not null default 0,
  unique (student_id, vocab_id)
);
create index if not exists progress_student_idx on public.student_word_progress(student_id);

-- 5) ASSIGNMENTS ──────────────────────────────────────────────────────────────
create table if not exists public.assignments (
  id                text primary key,
  student_id        text not null references public.students(id) on delete cascade,
  title             text not null,
  kind              text not null default 'standard' check (kind in ('standard', 'weak')),
  source_label      text not null default '',
  unit_ids          text[] not null default '{}',
  word_ids          text[] not null default '{}',
  filter_strategy   text not null default 'smart',   -- smart | random | manual | weak
  modes_order       text[] not null default '{match,quiz,type}',
  mode_word_ids     jsonb not null default '{}'::jsonb,
  status            text not null default 'pending' check (status in ('pending', 'in_progress', 'completed')),
  session_state     jsonb,                            -- {plan, state} của Mastery Loop (null khi chưa nhận/đã xong)
  retry_count       int not null default 0,
  missed_words_log  jsonb not null default '{}'::jsonb, -- {wrongCounts:{wordId:n}, firstMissed:[...]}
  duration_seconds  int not null default 0,
  result            jsonb,                            -- báo cáo đầy đủ khi hoàn thành 100%
  seen_by_student   boolean not null default false,
  assigned_at       timestamptz not null default now(),
  accepted_at       timestamptz,
  started_at        timestamptz,
  completed_at      timestamptz,
  rev               bigint not null default 0,   -- phiên bản các cột của giáo viên (tiêu đề, danh sách từ…)
  session_rev       bigint not null default 0    -- phiên bản các cột của học sinh (status, session_state…)
);
create index if not exists assignments_student_idx on public.assignments(student_id);
drop index if exists public.assignments_status_idx;

-- Nâng cấp an toàn cho project đã chạy phiên bản schema cũ
alter table public.assignments add column if not exists session_rev bigint not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'students_grade_chk') then
    alter table public.students add constraint students_grade_chk check (grade between 1 and 12);
  end if;
end $$;


-- Liên kết lớp học (nâng cấp an toàn cho project đã có dữ liệu)
alter table public.units       add column if not exists teacher_id text references public.teachers(id) on delete set null; -- null = kho mẫu dùng chung
alter table public.students    add column if not exists teacher_id text references public.teachers(id) on delete cascade;
alter table public.students    add column if not exists joined_via text not null default 'teacher';
alter table public.assignments add column if not exists teacher_id text references public.teachers(id) on delete cascade;
create index if not exists students_teacher_idx    on public.students(teacher_id);
create index if not exists assignments_teacher_idx on public.assignments(teacher_id);

-- ════════════════════════════════════════════════════════════════════════════
--  TÀI KHOẢN (Supabase Auth)
--  • Giáo viên: email + mật khẩu của Supabase Auth; teachers.id = auth.uid().
--    Tên đăng nhập không có "@" được đổi thành email nội bộ <tên>@users.inkwell.app (không gửi thư).
--    ➜ Dashboard → Authentication → Sign In / Providers → Email: TẮT "Confirm email".
--  • Học sinh: Anonymous Sign-in — mỗi thiết bị là 1 người dùng ẩn danh, được gắn với hồ sơ học sinh
--    (bảng student_devices) khi nhập mã lớp. ➜ BẬT "Allow anonymous sign-ins".
--  • RLS: giáo viên chỉ thấy/ghi lớp của mình; học sinh chỉ thấy/ghi dữ liệu của chính mình;
--    người chưa đăng nhập không đọc được bảng nào (chỉ gọi được 2 hàm tra mã lớp).
-- ════════════════════════════════════════════════════════════════════════════
-- dọn phiên bản tài khoản tự xây (v0.5)
drop function if exists public.teacher_signup(text, text, text, text, text);
drop function if exists public.teacher_login(text, text);
drop function if exists public.teacher_update_code(text, text, text);
drop function if exists public.teacher_change_password(text, text, text);
drop function if exists public.student_enter(text, text);

create or replace function public.inkwell_normalize_code(p text) returns text language sql immutable as $$
  select upper(regexp_replace(trim(coalesce(p, '')), '\s+', '', 'g'))
$$;
create or replace function public.inkwell_now_ms() returns bigint language sql stable as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint
$$;

create table if not exists public.student_devices (
  auth_uid    uuid primary key,                -- người dùng ẩn danh của một thiết bị
  student_id  text not null references public.students(id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists student_devices_student_idx on public.student_devices(student_id);
-- giáo viên được phép sửa Kho mẫu dùng chung (units không có chủ)
create table if not exists public.library_admins (
  teacher_id text primary key references public.teachers(id) on delete cascade
);

-- ── Hàm trợ giúp cho RLS (security definer để tránh đệ quy policy) ──
create or replace function public.inkwell_my_student() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select d.student_id from public.student_devices d where d.auth_uid = auth.uid()
$$;
create or replace function public.inkwell_my_class() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select s.teacher_id from public.students s where s.id = public.inkwell_my_student()
$$;
create or replace function public.inkwell_is_my_student(p_student text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.students s where s.id = p_student and s.teacher_id = auth.uid()::text)
$$;
create or replace function public.inkwell_is_library_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.library_admins a where a.teacher_id = auth.uid()::text)
$$;
create or replace function public.inkwell_unit_visible(p_unit text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.units u where u.id = p_unit
    and (u.teacher_id is null or u.teacher_id = auth.uid()::text or u.teacher_id = public.inkwell_my_class()))
$$;
create or replace function public.inkwell_unit_writable(p_unit text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.units u where u.id = p_unit
    and (u.teacher_id = auth.uid()::text or (u.teacher_id is null and public.inkwell_is_library_admin())))
$$;

-- ── Giáo viên ──
-- Gọi ngay sau khi đăng ký (đã có phiên Supabase Auth): tạo hồ sơ + mã lớp cho chính mình
create or replace function public.teacher_create_profile(p_name text, p_username text, p_code text)
returns table (id text, name text, username text, code text, created_at timestamptz)
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid text := auth.uid()::text;
        v_code text := public.inkwell_normalize_code(p_code);
        v_user text := lower(trim(p_username));
begin
  if v_uid is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'NOT_SIGNED_IN' using errcode = '28000';
  end if;
  if not exists (select 1 from public.teachers t where t.id = v_uid) then
    if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'NAME_REQUIRED' using errcode = '22023'; end if;
    if v_code !~ '^[A-Z0-9][A-Z0-9-]{2,19}$' then raise exception 'CODE_INVALID' using errcode = '22023'; end if;
    if exists (select 1 from public.teachers t where t.code = v_code) then raise exception 'CODE_TAKEN' using errcode = '23505'; end if;
    if exists (select 1 from public.teachers t where t.username = v_user) then raise exception 'USERNAME_TAKEN' using errcode = '23505'; end if;
    insert into public.teachers (id, name, username, code, rev) values (v_uid, trim(p_name), v_user, v_code, public.inkwell_now_ms());
  end if;
  return query select t.id, t.name, t.username, t.code, t.created_at from public.teachers t where t.id = v_uid;
end $$;

create or replace function public.teacher_me()
returns table (id text, name text, username text, code text, created_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select t.id, t.name, t.username, t.code, t.created_at from public.teachers t where t.id = auth.uid()::text
$$;

create or replace function public.teacher_update_code(p_code text)
returns table (id text, name text, username text, code text, created_at timestamptz)
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_code text := public.inkwell_normalize_code(p_code);
begin
  if v_code !~ '^[A-Z0-9][A-Z0-9-]{2,19}$' then raise exception 'CODE_INVALID' using errcode = '22023'; end if;
  if exists (select 1 from public.teachers t where t.code = v_code and t.id <> auth.uid()::text) then raise exception 'CODE_TAKEN' using errcode = '23505'; end if;
  update public.teachers t set code = v_code, rev = public.inkwell_now_ms() where t.id = auth.uid()::text;
  return query select t.id, t.name, t.username, t.code, t.created_at from public.teachers t where t.id = auth.uid()::text;
end $$;

-- Tra mã lớp (dùng được cả khi chưa đăng nhập): chỉ trả về tên + mã
create or replace function public.find_teacher_by_code(p_code text)
returns table (id text, name text, code text)
language sql stable security definer set search_path = public, pg_temp as $$
  select t.id, t.name, t.code from public.teachers t where t.code = public.inkwell_normalize_code(p_code)
$$;

-- Danh sách lớp để học sinh chọn lại tên (theo MÃ LỚP, không trả về link riêng)
drop function if exists public.class_roster(text);
create function public.class_roster(p_code text)
returns table (id text, name text, grade int)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.id, s.name, s.grade from public.students s join public.teachers t on t.id = s.teacher_id
  where t.code = public.inkwell_normalize_code(p_code) order by s.name
$$;

drop function if exists public.teacher_public(text);
create function public.teacher_public(p_id text)
returns table (id text, name text, code text)
language sql stable security definer set search_path = public, pg_temp as $$
  select t.id, t.name, t.code from public.teachers t where t.id = p_id
$$;

-- ── Học sinh (đã Anonymous Sign-in) ──
-- Vào lớp lần đầu: tạo hồ sơ trong lớp của mã này và gắn thiết bị với hồ sơ
create or replace function public.student_join(p_code text, p_id text, p_slug text, p_name text, p_grade int, p_color text)
returns setof public.students
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_t text; v_units text[]; v_slug text := p_slug;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN' using errcode = '28000'; end if;
  select t.id into v_t from public.teachers t where t.code = public.inkwell_normalize_code(p_code);
  if v_t is null then raise exception 'CLASS_NOT_FOUND' using errcode = '22023'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'NAME_REQUIRED' using errcode = '22023'; end if;
  if p_grade not between 1 and 12 then raise exception 'GRADE_INVALID' using errcode = '22023'; end if;
  select coalesce(array_agg(u.id order by u.unit_number), '{}') into v_units
    from public.units u where u.grade = p_grade and (u.teacher_id is null or u.teacher_id = v_t);
  if exists (select 1 from public.students s where s.slug = v_slug) then
    v_slug := v_slug || '-' || substr(md5(random()::text), 1, 4);
  end if;
  insert into public.students (id, name, slug, grade, assigned_unit_ids, teacher_id, joined_via, color, rev)
  values (p_id, trim(p_name), v_slug, p_grade, v_units, v_t, 'code', coalesce(p_color, '#D97736'), public.inkwell_now_ms());
  insert into public.student_devices (auth_uid, student_id) values (auth.uid(), p_id)
    on conflict (auth_uid) do update set student_id = excluded.student_id, created_at = now();
  return query select * from public.students s where s.id = p_id;
end $$;

-- Học sinh chọn lại tên của mình trên thiết bị khác: gắn thiết bị với hồ sơ cũ (chỉ khi đúng lớp)
create or replace function public.student_claim(p_code text, p_student_id text)
returns setof public.students
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN' using errcode = '28000'; end if;
  if not exists (select 1 from public.students s join public.teachers t on t.id = s.teacher_id
                 where s.id = p_student_id and t.code = public.inkwell_normalize_code(p_code)) then
    raise exception 'STUDENT_NOT_IN_CLASS' using errcode = '22023';
  end if;
  insert into public.student_devices (auth_uid, student_id) values (auth.uid(), p_student_id)
    on conflict (auth_uid) do update set student_id = excluded.student_id, created_at = now();
  return query select * from public.students s where s.id = p_student_id;
end $$;

revoke all on function public.teacher_create_profile(text, text, text), public.teacher_me(), public.teacher_update_code(text),
  public.student_join(text, text, text, text, int, text), public.student_claim(text, text), public.teacher_public(text) from public, anon;
grant execute on function public.teacher_create_profile(text, text, text), public.teacher_me(), public.teacher_update_code(text),
  public.student_join(text, text, text, text, int, text), public.student_claim(text, text), public.teacher_public(text) to authenticated;
grant execute on function public.find_teacher_by_code(text), public.class_roster(text) to anon, authenticated;

-- ── Tài khoản giáo viên mẫu: đăng nhập "thayhuy" / "thayhuy123", mã lớp THAYHUY ──
-- ⚠️ Mật khẩu công khai — đổi mật khẩu trong Cài đặt khi dùng thật.
-- Tạo trực tiếp trong auth.users; nếu cấu trúc Auth của project khác, khối này chỉ báo NOTICE
-- (khi đó hãy tự đăng ký tài khoản thayhuy trong app rồi chạy lại file này).
do $$
declare v_id uuid := '0a1b2c3d-0000-4000-8000-0000000000a1';
        v_email text := 'thayhuy@users.inkwell.app';
begin
  if not exists (select 1 from auth.users where id = v_id or email = v_email) then
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
    values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
      extensions.crypt('thayhuy123', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{"name":"Thầy Huy"}', now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
      'email', now(), now(), now());
  end if;
  select id into v_id from auth.users where email = v_email;
  -- giải phóng tên đăng nhập / mã của bản v0.5 trước khi tạo hồ sơ mới (tránh vi phạm unique)
  update public.teachers set username = 'legacy-' || id, code = 'LEGACY-' || upper(substr(md5(id), 1, 6))
   where id = 'gv-thayhuy';
  insert into public.teachers (id, name, username, code) values (v_id::text, 'Thầy Huy', 'thayhuy', 'THAYHUY')
    on conflict (id) do nothing;
  insert into public.library_admins (teacher_id) values (v_id::text) on conflict do nothing;
  -- dữ liệu của bản v0.5 (id 'gv-thayhuy') và dữ liệu trước khi có tài khoản → lớp mẫu
  update public.units set teacher_id = null where teacher_id = 'gv-thayhuy';
  update public.students set teacher_id = v_id::text where teacher_id = 'gv-thayhuy' or teacher_id is null;
  update public.assignments a set teacher_id = s.teacher_id from public.students s
    where a.student_id = s.id and (a.teacher_id is null or a.teacher_id = 'gv-thayhuy');
  delete from public.teachers where id = 'gv-thayhuy';
exception when others then
  raise notice 'Không tạo được tài khoản mẫu tự động (%). Hãy đăng ký thayhuy trong app.', sqlerrm;
end $$;
drop table if exists public.teacher_secrets;

-- ════════════════════════════════════════════════════════════════════════════
--  CHỐNG GHI ĐÈ DỮ LIỆU CŨ (server-side guard)
--  Client dùng đồng hồ logic (rev). Một thiết bị offline lâu rồi mới đồng bộ không thể
--  ghi đè dữ liệu mới hơn: UPDATE có rev nhỏ hơn bản đang lưu sẽ bị bỏ qua.
--  Với assignments: cột của giáo viên (rev) và cột của học sinh (session_rev) được bảo vệ
--  độc lập, và trạng thái chỉ đi tiến pending → in_progress → completed (không bao giờ lùi).
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.inkwell_guard_rev() returns trigger language plpgsql as $$
begin
  if new.rev < old.rev then
    return null;  -- bản ghi cũ hơn → bỏ qua lặng lẽ
  end if;
  return new;
end $$;

create or replace function public.inkwell_status_rank(s text) returns int language sql immutable as $$
  select case s when 'pending' then 0 when 'in_progress' then 1 when 'completed' then 2 else 0 end
$$;

create or replace function public.inkwell_guard_assignment() returns trigger language plpgsql as $$
begin
  -- cột của giáo viên
  if new.rev < old.rev then
    new.student_id := old.student_id;   new.title := old.title;             new.kind := old.kind;
    new.source_label := old.source_label; new.unit_ids := old.unit_ids;     new.word_ids := old.word_ids;
    new.filter_strategy := old.filter_strategy; new.modes_order := old.modes_order;
    new.mode_word_ids := old.mode_word_ids; new.assigned_at := old.assigned_at; new.rev := old.rev;
  end if;
  -- người sửa là học sinh (không phải giáo viên của bài) → không được đổi các cột của giáo viên
  if auth.uid() is not null and old.teacher_id is distinct from auth.uid()::text then
    new.student_id := old.student_id;   new.teacher_id := old.teacher_id; new.title := old.title;
    new.kind := old.kind;               new.source_label := old.source_label; new.unit_ids := old.unit_ids;
    new.word_ids := old.word_ids;       new.filter_strategy := old.filter_strategy; new.modes_order := old.modes_order;
    new.mode_word_ids := old.mode_word_ids; new.assigned_at := old.assigned_at; new.rev := old.rev;
  end if;
  -- cột của học sinh: bản cũ hơn, hoặc làm trạng thái đi lùi → giữ nguyên bản đang lưu
  if new.session_rev < old.session_rev
     or public.inkwell_status_rank(new.status) < public.inkwell_status_rank(old.status) then
    new.status := old.status;               new.session_state := old.session_state;
    new.retry_count := old.retry_count;     new.missed_words_log := old.missed_words_log;
    new.duration_seconds := old.duration_seconds; new.result := old.result;
    new.seen_by_student := old.seen_by_student;   new.accepted_at := old.accepted_at;
    new.started_at := old.started_at;       new.completed_at := old.completed_at;
    new.session_rev := old.session_rev;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['teachers','units','students','vocabulary','student_word_progress'] loop
    execute format('drop trigger if exists inkwell_guard_rev on public.%I', t);
    execute format('create trigger inkwell_guard_rev before update on public.%I for each row execute function public.inkwell_guard_rev()', t);
  end loop;
end $$;
-- học sinh chỉ được cập nhật streak của chính mình; tên, lớp, unit, link… là của giáo viên
create or replace function public.inkwell_guard_student_self() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and old.teacher_id is distinct from auth.uid()::text then
    new.name := old.name; new.slug := old.slug; new.grade := old.grade; new.assigned_unit_ids := old.assigned_unit_ids;
    new.teacher_id := old.teacher_id; new.joined_via := old.joined_via; new.color := old.color; new.created_at := old.created_at;
  end if;
  return new;
end $$;
drop trigger if exists inkwell_guard_student_self on public.students;
create trigger inkwell_guard_student_self before update on public.students
  for each row execute function public.inkwell_guard_student_self();
drop trigger if exists inkwell_guard_assignment on public.assignments;
create trigger inkwell_guard_assignment before update on public.assignments
  for each row execute function public.inkwell_guard_assignment();

-- ════════════════════════════════════════════════════════════════════════════
--  QUYỀN TRUY CẬP + ROW LEVEL SECURITY
-- ════════════════════════════════════════════════════════════════════════════
grant usage on schema public to anon, authenticated;
revoke all on public.units, public.students, public.vocabulary, public.student_word_progress, public.assignments,
  public.teachers, public.student_devices, public.library_admins from anon;
grant select, insert, update, delete on public.units, public.students, public.vocabulary,
  public.student_word_progress, public.assignments to authenticated;
grant select on public.teachers to authenticated;
revoke all on public.student_devices, public.library_admins from authenticated;

do $$
declare t text; p record;
begin
  foreach t in array array['teachers','units','students','vocabulary','student_word_progress','assignments','student_devices','library_admins'] loop
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy if exists %I on public.%I', p.policyname, t);
    end loop;
  end loop;
end $$;

-- teachers: chỉ đọc hồ sơ của chính mình (ghi qua RPC)
create policy teachers_self on public.teachers for select to authenticated using (id = auth.uid()::text);

-- units: kho mẫu dùng chung + unit của mình (giáo viên) / của lớp mình (học sinh)
create policy units_read on public.units for select to authenticated
  using (teacher_id is null or teacher_id = auth.uid()::text or teacher_id = public.inkwell_my_class());
create policy units_insert on public.units for insert to authenticated
  with check (teacher_id = auth.uid()::text or (teacher_id is null and public.inkwell_is_library_admin()));
create policy units_update on public.units for update to authenticated
  using (teacher_id = auth.uid()::text or (teacher_id is null and public.inkwell_is_library_admin()))
  with check (teacher_id = auth.uid()::text or (teacher_id is null and public.inkwell_is_library_admin()));
create policy units_delete on public.units for delete to authenticated
  using (teacher_id = auth.uid()::text or (teacher_id is null and public.inkwell_is_library_admin()));

-- students: giáo viên quản lý học sinh lớp mình; học sinh đọc/sửa (streak) hồ sơ của chính mình
create policy students_read on public.students for select to authenticated
  using (teacher_id = auth.uid()::text or id = public.inkwell_my_student());
create policy students_insert on public.students for insert to authenticated with check (teacher_id = auth.uid()::text);
create policy students_update on public.students for update to authenticated
  using (teacher_id = auth.uid()::text or id = public.inkwell_my_student())
  with check (teacher_id = auth.uid()::text or (id = public.inkwell_my_student() and teacher_id = public.inkwell_my_class()));
create policy students_delete on public.students for delete to authenticated using (teacher_id = auth.uid()::text);

-- vocabulary: từ của unit nhìn thấy được + từ riêng của học sinh
create policy vocab_read on public.vocabulary for select to authenticated
  using ((unit_id is not null and public.inkwell_unit_visible(unit_id))
         or custom_student_id = public.inkwell_my_student() or public.inkwell_is_my_student(custom_student_id));
create policy vocab_write on public.vocabulary for all to authenticated
  using ((unit_id is not null and public.inkwell_unit_writable(unit_id)) or public.inkwell_is_my_student(custom_student_id))
  with check ((unit_id is not null and public.inkwell_unit_writable(unit_id)) or public.inkwell_is_my_student(custom_student_id));

-- student_word_progress: của học sinh lớp mình (giáo viên) / của chính mình (học sinh)
create policy progress_all on public.student_word_progress for all to authenticated
  using (public.inkwell_is_my_student(student_id) or student_id = public.inkwell_my_student())
  with check (public.inkwell_is_my_student(student_id) or student_id = public.inkwell_my_student());

-- assignments: giáo viên giao/xóa cho học sinh lớp mình; học sinh đọc + cập nhật bài của mình
create policy assignments_read on public.assignments for select to authenticated
  using (teacher_id = auth.uid()::text or student_id = public.inkwell_my_student());
create policy assignments_insert on public.assignments for insert to authenticated
  with check (teacher_id = auth.uid()::text and public.inkwell_is_my_student(student_id));
create policy assignments_update on public.assignments for update to authenticated
  using (teacher_id = auth.uid()::text or student_id = public.inkwell_my_student())
  with check (teacher_id = auth.uid()::text or student_id = public.inkwell_my_student());
create policy assignments_delete on public.assignments for delete to authenticated using (teacher_id = auth.uid()::text);
-- student_devices, library_admins: không có policy → chỉ truy cập qua RPC

-- ════════════════════════════════════════════════════════════════════════════
--  REALTIME: thêm 5 bảng vào publication supabase_realtime (bỏ qua nếu đã có)
-- ════════════════════════════════════════════════════════════════════════════
do $$
declare t text;
begin
  foreach t in array array['units','students','vocabulary','student_word_progress','assignments'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
