import { useEffect } from 'react';
import { segments, useLocation, navigate } from './lib/router';
import { TopBar } from './components/TopBar';
import { ConfirmHost, Toasts } from './components/ui';
import { CloudSplash, SyncBanner } from './components/SyncUI';
import { JoinFlow, RoleSelect, TeacherAuth } from './components/Auth';
import { TeacherApp } from './teacher/TeacherApp';
import { StudentApp } from './student/StudentApp';
import { getDB, setViewTeacher, startedFromCache, useDB } from './lib/store';
import { setSyncScope, startSyncEngine, useSyncStatus } from './lib/sync';
import { ensureStudentLinked, enterLocalDemoTeacher, refreshTeacherSession, teacherSignedOutHere, signOut, useSessions } from './lib/accounts';
import { supabaseConfigured } from './lib/supabase';

/**
 * Routes
 *   /                 role select ("Tôi là Giáo viên" / "Là học sinh"); a remembered session skips it
 *   /teacher[/…]      teacher dashboard (sign up / log in first)
 *   /join[/:code]     student enters the teacher's class code (pre-filled from an invite link)
 *   /s/:slug[/…]      a student's personal learning space
 */
export default function App() {
  const loc = useLocation();
  const seg = segments(loc);
  const db = useDB();
  const sync = useSyncStatus();
  const sessions = useSessions();
  const area = seg[0] === 'teacher' ? 'teacher' : seg[0] === 'join' ? 'join' : seg[0] === 's' && seg[1] ? 'student' : seg.length === 0 ? 'home' : 'unknown';
  const teacher = sessions.teacher?.teacher ?? null;
  const last = sessions.last ? sessions[sessions.last] : null;
  const student = area === 'student' ? db.students.find((s) => s.slug === seg[1]) : undefined;

  useEffect(() => {
    startSyncEngine();
  }, []);

  // remembered session → skip the role screen
  useEffect(() => {
    if (area === 'home' && last) navigate(last.role === 'teacher' ? '/teacher' : `/s/${last.slug}`, { replace: true });
    if (area === 'unknown') navigate('/', { replace: true });
  }, [area, last]);

  // Local Demo: a remembered teacher whose account no longer exists on this device (e.g. data reset)
  useEffect(() => {
    if (!supabaseConfigured && teacher && !getDB().teachers.some((t) => t.id === teacher.id)) signOut('teacher');
  }, [teacher]);

  // Local Demo: no login step — /teacher enters straight as the demo teacher
  useEffect(() => {
    // (not right after "Đổi tài khoản" — RoleSelect's teacher button re-enters explicitly)
    if (!supabaseConfigured && area === 'teacher' && !teacher && !teacherSignedOutHere()) enterLocalDemoTeacher();
  }, [area, teacher]);

  // Supabase: name/code may have changed on another device, or the account was removed
  useEffect(() => {
    if (area === 'teacher' && teacher) void refreshTeacherSession();
  }, [area, teacher?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // teacher screens only ever see the signed-in teacher's class
  useEffect(() => {
    setViewTeacher(area === 'teacher' && teacher ? teacher.id : null);
  }, [area, teacher]);

  // Supabase: load + listen to exactly the data this screen needs
  const slug = area === 'student' ? seg[1] : '';
  useEffect(() => {
    if (area === 'teacher' && teacher) setSyncScope({ kind: 'teacher', teacherId: teacher.id });
    // a student's own space reads with the student's (anonymous) session; a teacher previewing uses theirs
    else if (slug) {
      const as = sessions.student?.slug === slug || !teacher ? 'student' : 'teacher';
      // re-link a remembered student whose anonymous session was lost, then load
      if (as === 'student') void ensureStudentLinked(slug).finally(() => setSyncScope({ kind: 'student', slug, as }));
      else setSyncScope({ kind: 'student', slug, as });
    }
    else setSyncScope(null);
  }, [area, teacher?.id, slug, sessions.student?.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    document.title = area === 'student' ? 'Inkwell · Góc học tập' : area === 'teacher' ? 'Inkwell · Giáo viên' : area === 'join' ? 'Inkwell · Vào lớp' : 'Inkwell · Sổ tay từ vựng';
  }, [area]);

  // cloud mode: splash instead of an empty / "not found" page until the first snapshot arrives
  const waitingForCloud =
    sync.mode === 'cloud' &&
    sync.phase !== 'ready' &&
    ((area === 'student' && !student) || (area === 'teacher' && !!teacher && !startedFromCache && db.students.length === 0 && db.units.length === 0));

  let page: React.ReactNode = null;
  if (waitingForCloud) page = <CloudSplash />;
  else if (area === 'home') page = <RoleSelect />;
  else if (area === 'join') page = <JoinFlow key={seg[1] || ''} initialCode={seg[1]} />;
  else if (area === 'teacher') page = teacher ? <TeacherApp /> : supabaseConfigured || teacherSignedOutHere() ? <TeacherAuth /> : null;
  else if (area === 'student') page = <StudentApp />;

  return (
    <>
      <TopBar />
      <SyncBanner />
      {page}
      <Toasts />
      <ConfirmHost />
    </>
  );
}
