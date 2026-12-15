import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { usePageMeta } from '../../../hooks/usePageMeta';
import { PageHeader, Card, Btn, StatusPill } from '../kit';
import { ArtistCalendar } from '../../../components/calendar/ArtistCalendar';
import { artistLinkFor } from '../../../components/calendar/calendarData';
import { downloadIcs } from '../../../lib/ics';

// Upcoming confirmed sessions as an .ics file (opens in any calendar app),
// through the shared exporter (escaping, line folding — audit L-05).
const exportIcs = (entries) => downloadIcs(entries.map((e) => ({
  uid: `${e.day}-${e.event_id}`,
  title: e.title,
  ...(e.starts_at ? { start: e.starts_at, end: e.ends_at || undefined } : { date: e.day }),
  location: e.venue || undefined,
  description: e.detail || undefined,
})), 'tangy-performances.ics', { name: 'Tangy performances' });

// /artist/calendar — Month / Week / Agenda (?view=week&date=2026-10-12).
export const CalendarPage = () => {
  usePageMeta({ title: 'Calendar', noindex: true });
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const view = ['month', 'week', 'agenda'].includes(params.get('view')) ? params.get('view') : 'month';
  const date = params.get('date') || undefined;
  const set = (next) => setParams(Object.fromEntries(Object.entries({ view: view === 'month' ? undefined : view, date, ...next }).filter(([, v]) => v)));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div>
      <PageHeader title="Calendar" description="Your sessions, requests and availability in one place — the same calendar the Tangy team sees." />
      <Card>
        {user?.id && (
          <ArtistCalendar artistId={user.id} linkFor={artistLinkFor} view={view} date={date}
            onViewChange={(v) => set({ view: v === 'month' ? undefined : v })} onDateChange={(d) => set({ date: d })}
            toolbar={(entries) => {
              const upcoming = entries.filter((e) => e.kind === 'confirmed' && e.day >= today);
              return <Btn size="sm" variant="ghost" disabled={!upcoming.length} onClick={() => exportIcs(upcoming)}>Export performances (.ics)</Btn>;
            }} />
        )}
      </Card>
      <p className="text-xs text-[#E7D5A4]/60 mt-3">Requests are shown dashed until you accept them. <StatusPill status="pending" label="Request" /> opens the request; a session opens its details. Update your days on <Link className="underline" to="/artist/availability">Availability</Link>.</p>
    </div>
  );
};
