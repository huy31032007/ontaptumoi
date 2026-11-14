import { useEffect } from 'react';
import { segments, useLocation, navigate } from './lib/router';
import { TopBar } from './components/TopBar';
import { ConfirmHost, Toasts } from './components/ui';
import { CloudSplash, SyncBanner } from './components/SyncUI';
import { TeacherApp } from './teacher/TeacherApp';
import { StudentApp } from './student/StudentApp';
import { startedFromCache, useDB } from './lib/store';
import { setSyncScope, useSyncStatus } from './lib/sync';

export default function App() {
  const loc = useLocation();
  const seg = segments(loc);
  const db = useDB();
  const sync = useSyncStatus();
  const isStudent = seg[0] === 's' && !!seg[1];
  const isTeacher = seg[0] === 'teacher';
  const student = isStudent ? db.students.find((s) => s.slug === seg[1]) : undefined;

  useEffect(() => {
    if (!isStudent && !isTeacher) navigate('/teacher', { replace: true });
  }, [isStudent, isTeacher]);

  useEffect(() => {
    document.title = isStudent ? 'Inkwell · Góc học tập' : 'Inkwell · Giáo viên';
  }, [isStudent]);

  // Supabase: the teacher view loads & listens to everything; a student link only its own data
  const slug = isStudent ? seg[1] : '';
  useEffect(() => {
    if (isTeacher) setSyncScope({ kind: 'teacher' });
    else if (slug) setSyncScope({ kind: 'student', slug });
  }, [isTeacher, slug]);

  // cloud mode: show the splash instead of an empty/"not found" page until the first snapshot arrives
  const waitingForCloud =
    sync.mode === 'cloud' &&
    sync.phase !== 'ready' &&
    ((isStudent && !student) || (!startedFromCache && db.students.length === 0 && db.units.length === 0));

  return (
    <>
      <TopBar />
      <SyncBanner />
      {waitingForCloud ? <CloudSplash /> : isStudent ? <StudentApp /> : isTeacher ? <TeacherApp /> : null}
      <Toasts />
      <ConfirmHost />
    </>
  );
}
