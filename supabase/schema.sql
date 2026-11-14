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
  foreach t in array array['units','students','vocabulary','student_word_progress'] loop
    execute format('drop trigger if exists inkwell_guard_rev on public.%I', t);
    execute format('create trigger inkwell_guard_rev before update on public.%I for each row execute function public.inkwell_guard_rev()', t);
  end loop;
end $$;
drop trigger if exists inkwell_guard_assignment on public.assignments;
create trigger inkwell_guard_assignment before update on public.assignments
  for each row execute function public.inkwell_guard_assignment();

-- Quyền truy cập bảng (một số project mới không tự cấp cho anon/authenticated)
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.units, public.students, public.vocabulary,
  public.student_word_progress, public.assignments to anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
--  ROW LEVEL SECURITY
--  ⚠️  CHẾ ĐỘ DEMO: học sinh vào bằng link, không đăng nhập → khóa anon (nằm trong
--  bundle JS) được đọc/ghi mọi bảng. Ai có URL + anon key đều đọc được dữ liệu.
--  Phù hợp để dạy kèm nhỏ / thử nghiệm. Trước khi dùng rộng rãi với dữ liệu thật
--  của trẻ em: bật Supabase Auth cho giáo viên và chuyển thao tác của học sinh
--  sang RPC (security definer) xác thực bằng token riêng của từng học sinh.
-- ════════════════════════════════════════════════════════════════════════════
do $$
declare t text;
begin
  foreach t in array array['units','students','vocabulary','student_word_progress','assignments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "inkwell demo access" on public.%I', t);
    execute format('create policy "inkwell demo access" on public.%I for all to anon, authenticated using (true) with check (true)', t);
  end loop;
end $$;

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
