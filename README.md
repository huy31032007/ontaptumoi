# Inkwell · Sổ tay từ vựng

Nền tảng học từ vựng tiếng Anh cho học sinh THCS — **1 giáo viên, nhiều học sinh**, giao diện "Warm Paper" theo chuẩn Apple HIG.

## Chạy thử

```bash
npm install
npm run dev        # http://localhost:5173
```

- Giao diện giáo viên: `/teacher`
- Link học sinh: `/s/minh-anh`, `/s/bao-ngoc`, `/s/gia-huy` (hoặc `?student=minh-anh`)
- Nút **Quick View Switcher** (góc trên phải) chuyển nhanh Giáo viên ↔ từng học sinh. Mở 2 tab để xem cập nhật real-time.

## Kết nối Supabase (PostgreSQL + Realtime)

App chạy **Graceful Hybrid Mode**: không có `.env` → *Chế độ Local Demo* (lưu trong trình duyệt); có khóa Supabase → toàn bộ dữ liệu đọc/ghi trên PostgreSQL và đồng bộ Realtime giữa mọi thiết bị.

1. Tạo project tại supabase.com → **SQL Editor** → chạy toàn bộ [`supabase/schema.sql`](supabase/schema.sql) (chạy lại nhiều lần vẫn an toàn).
2. `cp .env.example .env`, điền `VITE_SUPABASE_URL` và `VITE_SUPABASE_ANON_KEY` (khóa anon/publishable — **không** dùng service_role).
3. `npm run dev` → vào `/teacher` → bấm **"Khởi tạo Dữ liệu Mẫu lên Supabase (1-Click Seed)"**.

Không dùng Netlify: là app Vite tĩnh, build bằng `npm run build` và deploy thư mục `dist/` lên bất kỳ host tĩnh nào (nhớ cấu hình SPA fallback về `index.html`).

### Cách đồng bộ hoạt động (`src/lib/sync.ts`)
- Mọi thao tác vẫn đi qua store cục bộ (phản hồi 0 ms, cache `localStorage`), sau đó được so sánh **theo cột** và đưa vào *outbox* (lưu bền, riêng từng tab) rồi đẩy lên Supabase theo thứ tự khóa ngoại.
- Hàng đã tồn tại chỉ được `UPDATE` đúng các cột vừa đổi: giáo viên không bao giờ ghi đè `session_state` của học sinh và ngược lại; bài đã bị xóa không thể "sống lại".
- Đồng hồ logic `rev` (cột giáo viên) và `session_rev` (cột học sinh) + trigger trong Postgres bỏ qua mọi bản ghi cũ hơn và giữ trạng thái bài tập chỉ đi tiến (`pending → in_progress → completed`).
- Realtime: màn hình học sinh nghe kênh `student-assignments` (lọc theo `student_id`), màn hình giáo viên nghe `assignments` + `student_word_progress` (và các bảng còn lại). Mỗi lần (re)subscribe đều đối soát lại với server để không lỡ sự kiện.
- Thiết bị học sinh chỉ tải dữ liệu của chính mình. Lỗi vĩnh viễn (dữ liệu sai ràng buộc) được tách ra và báo trên banner thay vì chặn hàng đợi.

### ⚠️ Bảo mật
Học sinh vào bằng link không đăng nhập, nên `schema.sql` đang dùng policy RLS **mở cho khóa anon** (chế độ demo): ai có URL + anon key (nằm trong JS) đều đọc/ghi được dữ liệu. Phù hợp dạy kèm nhỏ/thử nghiệm. Trước khi dùng rộng rãi với dữ liệu thật của học sinh nên: bật Supabase Auth cho giáo viên, thêm token bí mật cho từng học sinh và chuyển thao tác của học sinh sang RPC `security definer`.

## Kiến trúc

| Thư mục | Nội dung |
|---|---|
| `src/lib/engine.ts` | State machine Mastery Loop (thuần, không React): warmup → main → interlude → loop → done |
| `src/lib/store.ts`, `actions.ts` | Store (immer) + cache localStorage; Local Demo đồng bộ đa tab qua sự kiện `storage` |
| `src/lib/supabase.ts`, `sync.ts`, `supabase/schema.sql` | Client Supabase, lớp đồng bộ PostgreSQL + Realtime, schema 5 bảng + RLS + trigger |
| `src/lib/ai.ts`, `claude.ts` | Đọc `.docx` (mammoth), phân tích danh sách từ, làm giàu bằng Claude API (structured output) + Smart Local Fallback |
| `src/lib/audio.ts` | Nhạc nền procedural (Warm Piano / Soft Rain / Library), âm thanh phản hồi, phát âm Web Speech |
| `src/teacher/*` | Kho học liệu, hồ sơ học sinh, giao bài 4 bước kéo thả, 1-Click từ hay sai, Analytics |
| `src/student/*`, `src/run/*` | Mastery Bar, nhận bài, Flashcard 60s, Nối từ / Quiz / Viết từ, Vòng sửa sai |

## Lưu ý

- Ở Chế độ Local Demo, link học sinh chỉ hoạt động trên cùng trình duyệt — kết nối Supabase để dùng trên nhiều thiết bị.
- Claude API key nhập trong **Cài đặt**, gọi trực tiếp từ trình duyệt — chỉ phù hợp cho giáo viên tự dùng; khi triển khai công khai nên chuyển lời gọi API sang server.
- Khi deploy tĩnh, cấu hình SPA fallback (mọi đường dẫn → `index.html`).
