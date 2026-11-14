import { useState } from 'react';
import { AlertTriangle, Cloud, CloudOff, CloudUpload, Database, Loader2, RefreshCw, X } from 'lucide-react';
import { useSyncStatus, retryConnect, seedCloud, dismissDeadLetters } from '../lib/sync';
import { supabaseMisconfigured } from '../lib/supabase';
import { Modal, toast } from './ui';
import { useSessions } from '../lib/accounts';
import { DEMO_TEACHER } from '../lib/seed';
import { cx, timeAgo } from '../lib/utils';

const DISMISS_KEY = 'inkwell.localBannerDismissed';

/** Slim banner: Local Demo hint, or cloud connection error with retry. */
export function SyncBanner() {
  const st = useSyncStatus();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [guide, setGuide] = useState(false);

  if (st.mode === 'local') {
    if (dismissed) return null;
    return (
      <>
        <div className="sync-banner">
          <CloudOff size={15} />
          <span className="grow">
            <b>Chế độ Local Demo</b> (Điền khóa Supabase vào <code>.env</code> để đồng bộ đám mây)
            {supabaseMisconfigured && <span style={{ color: 'var(--coral)' }}> · file .env đang thiếu hoặc sai một giá trị</span>}
          </span>
          <button className="btn sm ghost" onClick={() => setGuide(true)}>
            Hướng dẫn
          </button>
          <button
            className="btn ghost icon sm"
            aria-label="Ẩn thông báo"
            onClick={() => {
              setDismissed(true);
              try {
                sessionStorage.setItem(DISMISS_KEY, '1');
              } catch {
                /* ignore */
              }
            }}
          >
            <X size={14} />
          </button>
        </div>
        {guide && <SetupGuide onClose={() => setGuide(false)} />}
      </>
    );
  }
  if (st.deadLetters.length) {
    const last = st.deadLetters[st.deadLetters.length - 1];
    return (
      <div className="sync-banner error">
        <AlertTriangle size={15} />
        <span className="grow">
          {st.deadLetters.length} thay đổi bị Supabase từ chối và đã bỏ qua (gần nhất: {last.table} · {last.message})
        </span>
        <button className="btn sm ghost" onClick={dismissDeadLetters}>
          Đã hiểu
        </button>
      </div>
    );
  }
  if (st.phase === 'error') {
    return (
      <div className="sync-banner error">
        <AlertTriangle size={15} />
        <span className="grow">{st.error} · Đang hiển thị dữ liệu lưu tạm trên máy này.</span>
        <button className="btn sm" onClick={() => retryConnect()}>
          <RefreshCw size={14} /> Thử lại
        </button>
      </div>
    );
  }
  return null;
}

export function SetupGuide({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Kết nối Supabase (đồng bộ đám mây)" onClose={onClose}>
      <ol className="prose" style={{ fontSize: 15, paddingLeft: 18 }}>
        <li>
          Tạo project miễn phí tại <b>supabase.com</b>.
        </li>
        <li>
          Mở <b>SQL Editor</b>, dán toàn bộ nội dung file <code>supabase/schema.sql</code> trong dự án rồi bấm <b>Run</b> (tạo 5 bảng, RLS và Realtime).
        </li>
        <li>
          Vào <b>Project Settings → API</b>, copy <b>Project URL</b> và khóa <b>anon / publishable</b>.
        </li>
        <li>
          Copy file <code>.env.example</code> thành <code>.env</code>, điền <code>VITE_SUPABASE_URL</code> và <code>VITE_SUPABASE_ANON_KEY</code>.
        </li>
        <li>
          Khởi động lại <code>npm run dev</code>, vào <b>/teacher</b> và bấm <b>“Khởi tạo Dữ liệu Mẫu lên Supabase”</b>.
        </li>
      </ol>
      <p className="small muted mt-16">⚠️ Không bao giờ dán khóa <b>service_role / secret</b> vào .env — file này được đóng gói vào trình duyệt.</p>
    </Modal>
  );
}

/** Tiny status pill in the top bar (cloud mode only). */
export function SyncPill() {
  const st = useSyncStatus();
  if (st.mode === 'local') return null;
  let tone = 'sage';
  let icon = <Cloud size={14} />;
  let label = 'Đã đồng bộ';
  if (st.phase === 'connecting') {
    tone = 'blue';
    icon = <Loader2 size={14} className="spin" />;
    label = 'Đang kết nối…';
  } else if (st.phase === 'error' || st.error) {
    tone = 'coral';
    icon = <AlertTriangle size={14} />;
    label = st.pending ? `Chưa lưu ${st.pending}` : 'Lỗi kết nối';
  } else if (st.pending) {
    tone = 'ochre';
    icon = <CloudUpload size={14} />;
    label = `Đang lưu ${st.pending}…`;
  } else if (st.realtime !== 'live') {
    tone = 'ochre';
    label = st.realtime === 'error' ? 'Realtime mất kết nối' : 'Đang mở Realtime…';
  }
  const title = [
    'Supabase PostgreSQL',
    `Realtime: ${st.realtime}`,
    st.lastSyncedAt ? `Đồng bộ lần cuối: ${timeAgo(st.lastSyncedAt)}` : '',
    st.error || '',
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <span className={cx('chip', tone)} title={title} style={{ height: 30, padding: '0 10px' }}>
      {icon}
      <span className="hide-sm">{label}</span>
      {st.realtime === 'live' && !st.pending && st.phase === 'ready' && <span className="dot" style={{ background: 'var(--sage)' }} />}
    </span>
  );
}

/** "1-Click Seed" card shown to the teacher when the connected Supabase project is empty. */
export function SeedCard() {
  const st = useSyncStatus();
  const teacher = useSessions().teacher;
  if (st.mode !== 'cloud' || st.phase !== 'ready' || !st.remoteEmpty) return null;
  if (teacher?.teacher.id !== DEMO_TEACHER.id) {
    // RLS: only the demo account (library admin) may write the shared sample library and the demo class
    return (
      <div className="callout sage mb-24">
        <Database size={20} color="var(--sage)" />
        <span className="small grow">
          Kho học liệu trên Supabase đang trống. Đăng nhập tài khoản mẫu <b>thayhuy / thayhuy123</b> để nạp dữ liệu mẫu (Lớp 7–9), hoặc tự tạo Unit
          trong Kho Học Liệu.
        </span>
      </div>
    );
  }
  return (
    <div className="callout sage mb-24">
      <span className="ic" style={{ background: '#fff' }}>
        <Database size={22} color="var(--sage)" />
      </span>
      <div className="grow" style={{ minWidth: 220 }}>
        <b>Đã kết nối Supabase thành công 🎉 — cơ sở dữ liệu đang trống</b>
        <div className="small muted">Nạp bộ dữ liệu mẫu: Lớp 7, 8, 9 · 7 Unit có từ mới chuẩn IPA + ngữ pháp · 3 hồ sơ học sinh có lịch sử làm bài.</div>
      </div>
      <SeedButton />
    </div>
  );
}

export function SeedButton({ label = 'Khởi tạo Dữ liệu Mẫu lên Supabase (1-Click Seed)' }: { label?: string }) {
  const st = useSyncStatus();
  return (
    <button
      className="btn primary"
      disabled={st.seeding}
      onClick={async () => {
        const r = await seedCloud();
        toast(r.ok ? 'Đã nạp dữ liệu mẫu lên Supabase ✓' : `Seed thất bại: ${r.error}`, r.ok ? 'sage' : 'coral', 4500);
      }}
    >
      {st.seeding ? <Loader2 size={16} className="spin" /> : <CloudUpload size={16} />} {st.seeding ? 'Đang nạp…' : label}
    </button>
  );
}

/** Full-screen splash used only when cloud mode starts with no local cache. */
export function CloudSplash() {
  const st = useSyncStatus();
  return (
    <div className="not-found">
      <div>
        <div className="empty-icon" style={{ width: 72, height: 72 }}>
          {st.phase === 'error' ? <AlertTriangle size={30} color="var(--coral)" /> : <Loader2 size={30} className="spin" />}
        </div>
        <h1 className="serif" style={{ fontSize: 26, fontWeight: 500 }}>
          {st.phase === 'error' ? 'Chưa kết nối được Supabase' : 'Đang đồng bộ dữ liệu từ Supabase…'}
        </h1>
        {st.error && <p className="muted mt-8" style={{ maxWidth: 520 }}>{st.error}</p>}
        {st.phase === 'error' && (
          <button className="btn primary mt-24" onClick={() => retryConnect()}>
            <RefreshCw size={16} /> Thử lại
          </button>
        )}
      </div>
    </div>
  );
}
