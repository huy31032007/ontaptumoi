# Inkwell · Sổ tay từ vựng

Nền tảng học từ vựng tiếng Anh cho học sinh THCS — **1 giáo viên, nhiều học sinh**, giao diện "Warm Paper" theo chuẩn Apple HIG.

## Chạy thử

```bash
npm install
npm run dev        # http://localhost:5173
```

- Mở `/` → chọn **Tôi là Giáo viên** hoặc **Là học sinh** (thiết bị nhớ phiên; đổi bằng menu tài khoản → *Đổi tài khoản*).
- Tài khoản giáo viên mẫu: **thayhuy / thayhuy123** — mã lớp **THAYHUY**, link mời `/join/THAYHUY`.
- Học sinh vào lớp: `/join` (nhập mã) hoặc bấm link mời → nhập họ tên + khối lớp (hoặc chọn lại tên của mình nếu đã có hồ sơ).
- Link riêng của từng học sinh vẫn dùng được: `/s/minh-anh`, `/s/bao-ngoc`, `/s/gia-huy`.
- Mở 2 tab (giáo viên + học sinh) để thấy cập nhật real-time: học sinh vào lớp → giáo viên nhận thông báo; giáo viên giao bài → học sinh thấy ngay.

## Tài khoản giáo viên & mã lớp

- **Giáo viên** đăng ký bằng tên đăng nhập hoặc email + mật khẩu → vào thẳng trang quản lý, nhận Mã Giáo Viên (vd. THAYHUY) và link mời `/join/MÃ`.
- **Học sinh** nhập mã (hoặc bấm link mời) → họ tên + khối lớp, hoặc chọn lại tên của mình → vào thẳng góc học tập.
- Local Demo: tài khoản lưu trên máy (mật khẩu băm SHA-256, không có trong file xuất dữ liệu).
- Supabase: dùng **Supabase Auth** (xem mục dưới). Mỗi giáo viên chỉ đọc/ghi được lớp của mình; Kho mẫu Lớp 7–9 dùng chung (chỉ tài khoản mẫu sửa được).

## Kết nối Supabase (PostgreSQL + Realtime)

App chạy **Graceful Hybrid Mode**: không có `.env` → *Chế độ Local Demo* (lưu trong trình duyệt); có khóa Supabase → toàn bộ dữ liệu đọc/ghi trên PostgreSQL và đồng bộ Realtime giữa mọi thiết bị.

1. Tạo project tại supabase.com → **SQL Editor** → chạy toàn bộ [`supabase/schema.sql`](supabase/schema.sql) (chạy lại nhiều lần vẫn an toàn). File này tạo sẵn tài khoản mẫu **thayhuy / thayhuy123** (mã THAYHUY).
2. **Authentication → Sign In / Providers**:
   - **Email**: TẮT *Confirm email* (giáo viên vào thẳng, không chờ thư xác thực).
   - BẬT *Allow anonymous sign-ins* (mỗi thiết bị học sinh là một người dùng ẩn danh gắn với hồ sơ của em).
3. `cp .env.example .env`, điền `VITE_SUPABASE_URL` và `VITE_SUPABASE_ANON_KEY` (khóa anon/publishable — **không** dùng service_role).
4. `npm run dev` → `/teacher` → đăng nhập **thayhuy / thayhuy123** → bấm **"Khởi tạo Dữ liệu Mẫu lên Supabase (1-Click Seed)"**.

Tên đăng nhập không có "@" được đổi thành email nội bộ `<tên>@users.inkwell.app` để dùng Supabase Auth (không bao giờ gửi thư tới địa chỉ này).
Nên đặt `VITE_AUTH_EMAIL_DOMAIN` thành tên miền bạn sở hữu.

**Giới hạn đăng nhập ẩn danh:** Supabase mặc định chỉ cho khoảng 30 lượt đăng nhập ẩn danh/giờ trên mỗi IP. Nếu cả lớp vào cùng lúc từ một mạng trường, hãy tăng giới hạn ở **Authentication → Rate Limits**.

Không dùng Netlify: là app Vite tĩnh, build bằng `npm run build` và deploy thư mục `dist/` lên bất kỳ host tĩnh nào (nhớ cấu hình SPA fallback về `index.html`).

### Cách đồng bộ hoạt động (`src/lib/sync.ts`)
- Mọi thao tác vẫn đi qua store cục bộ (phản hồi 0 ms, cache `localStorage`), sau đó được so sánh **theo cột** và đưa vào *outbox* (lưu bền, riêng từng tab) rồi đẩy lên Supabase theo thứ tự khóa ngoại.
- Hàng đã tồn tại chỉ được `UPDATE` đúng các cột vừa đổi: giáo viên không bao giờ ghi đè `session_state` của học sinh và ngược lại; bài đã bị xóa không thể "sống lại".
- Đồng hồ logic `rev` (cột giáo viên) và `session_rev` (cột học sinh) + trigger trong Postgres bỏ qua mọi bản ghi cũ hơn và giữ trạng thái bài tập chỉ đi tiến (`pending → in_progress → completed`).
- Realtime: màn hình học sinh nghe kênh `student-assignments` (lọc theo `student_id`), màn hình giáo viên nghe `assignments` + `student_word_progress` (và các bảng còn lại). Mỗi lần (re)subscribe đều đối soát lại với server để không lỡ sự kiện.
- Thiết bị học sinh chỉ tải dữ liệu của chính mình. Lỗi vĩnh viễn (dữ liệu sai ràng buộc) được tách ra và báo trên banner thay vì chặn hàng đợi.

### Bảo mật (Row Level Security)
- Người chưa đăng nhập: không đọc được bảng nào, chỉ tra được tên lớp theo mã và danh sách tên học sinh của lớp đó.
- Giáo viên (Supabase Auth): chỉ đọc/ghi học sinh, bài tập, tiến độ, từ riêng và Unit của lớp mình.
- Học sinh (đăng nhập ẩn danh theo thiết bị): chỉ đọc hồ sơ, bài tập, tiến độ của chính mình và Unit của lớp mình.
- Còn lại theo đặc tả: ai có Mã Giáo Viên đều có thể chọn tên một bạn trong lớp để vào hồ sơ đó (không có PIN học sinh).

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
