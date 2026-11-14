# Inkwell · ontaptumoi

## Quy tắc làm việc
- **Không tự `git commit` hay `git push`.** Chỉ làm khi người dùng yêu cầu rõ trong lượt đó.
- Sau mỗi lần thay đổi code: thêm một mục mới lên **đầu** mảng `UPDATES` trong `UPDATES.html` (id, ngày, tiêu đề, tóm tắt, thay đổi, file, cách chạy thử, những gì chưa kiểm chứng, lệnh commit gợi ý). Người dùng duyệt ở đó trước khi tự commit/push.
- Phần khó hoặc cần phản biện: nhờ Fable 5.2 rà soát.
- Không dùng Netlify. Không đưa `.env` hay khóa service_role vào repo.

## Lệnh
- `npm run dev` — chạy local · `npm run build` — kiểm tra TypeScript + build
- Supabase: chạy `supabase/schema.sql` trong SQL Editor, điền `.env` theo `.env.example`.
