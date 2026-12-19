import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Navbar } from '../components/layout/Navbar';
import { Footer } from '../components/layout/Footer';
import { SectionNav } from '../components/layout/SectionNav';
import { RetroGrain, LotusStamp } from '../components/ui/RetroAssets';
import { content } from '../lib/contentService';
import { useContent, formatDate } from '../hooks/useContent';
import { usePageMeta } from '../hooks/usePageMeta';
import { ContentLoading, ContentError, ContentEmpty } from '../components/ui/ContentStates';
import { MediaImg } from '../components/ui/Media';

// The Tangy Diary (/diary, /blogs): published diary_posts (Admin → Content →
// Diary). Filters are the posts' own tags.
export const BlogsPage = () => {
  const [category, setCategory] = useState('ALL');
  const { data, loading, error, retry } = useContent(() => content.listDiary());
  usePageMeta({ title: 'Diary', description: 'Stories, field notes and behind-the-scenes from Tangy Sessions.' });

  const posts = useMemo(() => data || [], [data]);
  const tags = useMemo(() => ['ALL', ...new Set(posts.flatMap((p) => p.tags || []).map((t) => t.toUpperCase()))], [posts]);
  const filteredEntries = category === 'ALL' ? posts : posts.filter((p) => (p.tags || []).some((t) => t.toUpperCase() === category));

  return (
    <div className="min-h-screen bg-[#211915] text-[#E7D5A4] font-mono selection:bg-[#C89D35] selection:text-[#11100C] printNoise">
      <Navbar />

      {/* PAGE HERO */}
      <section id="journal" className="relative pt-20 md:pt-28 pb-12 px-[var(--gutter)] sm:px-6 max-w-6xl mx-auto text-center border-b-2 border-[#D19A24]/40">
        <span className="font-mono text-xs text-[#D19A24] tracking-[0.35em] uppercase font-bold mb-3 block">
          TANGY EDITORIALS // SHOW STORIES & MUSIC LAUNCHES
        </span>
        <h1 className="display text-5xl sm:text-7xl md:text-9xl text-[#E7D5A4] leading-none ink-bleed uppercase mb-4 sm:mb-6">
          THE TANGY<br className="sm:hidden" /> BLOG
        </h1>
        <p className="font-mono text-xs sm:text-sm text-[#E7D5A4]/80 tracking-widest max-w-3xl mx-auto leading-relaxed border-y border-[#D19A24]/30 py-3 sm:py-4 uppercase">
          HANDWRITTEN DIARY ENTRIES, UNRELEASED RECORDING LOGS, SHOW STORIES, AND BEHIND THE SCENES EDITORIALS.
        </p>
        <SectionNav className="mt-6" />

        {/* CATEGORY FILTERS (the posts' tags) */}
        {tags.length > 1 && <div id="stories" className="chip-row flex gap-2 sm:gap-3 mt-6 sm:mt-8 overflow-x-auto pb-1 sm:justify-center sm:flex-wrap scrollbar-none">
          {tags.map((cat) => (
            <button
              key={cat}
              aria-pressed={category === cat}
              onClick={() => setCategory(cat)}
              className={`whitespace-nowrap px-3 sm:px-4 py-1.5 sm:py-2 font-mono text-[10px] sm:text-xs font-bold uppercase tracking-wider border border-[#D19A24] flex-shrink-0 transition-colors ${
                category === cat ? 'bg-[#D19A24] text-[#11100C]' : 'bg-transparent text-[#E7D5A4] hover:bg-[#D19A24]/20'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>}
      </section>

      {/* BLOG ENTRIES */}
      <section id="behind-the-scenes" className="py-12 sm:py-20 max-w-5xl mx-auto px-[var(--gutter)] sm:px-6 flex flex-col gap-8 sm:gap-12">
        {loading && <ContentLoading label="Loading the diary…" />}
        {!loading && error && <ContentError onRetry={retry}>We couldn’t load the diary right now.</ContentError>}
        {!loading && !error && filteredEntries.length === 0 && (
          <ContentEmpty>{posts.length ? 'No entries in this category yet.' : 'The first diary entries are on their way.'}</ContentEmpty>
        )}
        {!loading && filteredEntries.map((entry, idx) => {
          return (
            <article
              key={entry.id}
              className="relative bg-[#EFE2C0] text-[#11100C] border-2 border-[#11100C] shadow-[4px_4px_0px_#11100C] sm:shadow-[4px_4px_0px_#11100C] overflow-hidden"
            >
              <RetroGrain index={idx % 2} opacity={0.1} blend="overlay" />
              <LotusStamp index={idx} bg="transparent" border="#7C2D18" className="hidden sm:block absolute -top-3 -right-3 w-9 h-9 z-20 opacity-95 rotate-[-8deg]" />
              <div className="relative flex justify-between items-center font-mono text-[10px] sm:text-xs font-bold text-[#7C2D18] border-b border-[#11100C]/30 px-4 sm:px-6 py-2 sm:py-3 uppercase">
                <span>{formatDate(entry.published_at)}</span>
                <span className="hidden sm:block">{entry.location || 'HYDERABAD ARCHIVE'}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-0">
                <div className="sm:col-span-1 w-full h-48 sm:h-auto overflow-hidden border-b-4 sm:border-b-0 sm:border-r-4 border-[#11100C] bg-[#11100C]/10">
                  {entry.cover_url && (
                    <MediaImg
                      src={entry.cover_url}
                      alt=""
                      loading="lazy"
                      className="w-full h-full object-cover filter grayscale sepia-[0.3] contrast-125"
                    />
                  )}
                </div>

                <div className="sm:col-span-2 p-4 sm:p-8 flex flex-col justify-between">
                  <div>
                    <span className="font-mono text-[10px] font-bold text-[#7C2D18] uppercase block mb-2 sm:hidden">
                      {entry.location || 'HYDERABAD ARCHIVE'}
                    </span>

                    <h2 className="font-serif italic text-2xl sm:text-4xl md:text-5xl text-[#11100C] font-bold mb-3 leading-tight">
                      <Link to={`/diary/${entry.slug}`} className="hover:underline focus-visible:outline focus-visible:outline-2">{entry.title}</Link>
                    </h2>

                    <p className="font-body text-sm sm:text-base text-[#11100C]/80 leading-relaxed mb-4 border-l-4 border-[#D19A24] pl-3 sm:pl-4">
                      {entry.excerpt || (entry.body.length > 160 ? `${entry.body.substring(0, 160)}…` : entry.body)}
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 border-t border-[#11100C]/20 pt-3 sm:pt-4">
                    <div className="font-mono text-[10px] sm:text-xs font-bold text-[#7C2D18] uppercase">
                      {(entry.tags || []).length ? `TAGS: ${entry.tags.join(' · ')}` : entry.author_name ? `BY ${entry.author_name}` : ''}
                    </div>
                    <Link
                      to={`/diary/${entry.slug}`}
                      aria-label={`Read ${entry.title}`}
                      className="self-start sm:self-auto bg-[#11100C] text-[#E7D5A4] font-mono text-[10px] font-bold px-4 py-3 uppercase tracking-widest hover:bg-[#7C2D18] transition-colors border border-[#11100C]"
                    >
                      READ →
                    </Link>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </section>

      {/* CTA TO INNER CIRCLE */}
      <section className="bg-[#181614] printNoise border-t-4 border-[#D19A24]/40 py-12 sm:py-16 px-[var(--gutter)] sm:px-6 text-center">
        <span className="font-mono text-xs text-[#D19A24] tracking-[0.3em] uppercase font-bold block mb-3">
          NEVER MISS AN ENTRY
        </span>
        <h3 className="display text-3xl sm:text-5xl text-[#E7D5A4] mb-4">JOIN THE INNER CIRCLE</h3>
        <p className="font-mono text-xs text-[#E7D5A4]/70 max-w-lg mx-auto mb-6 leading-relaxed uppercase tracking-wider">
          Get diary entries, show announcements and early ticket access delivered directly to your inbox.
        </p>
        <a
          href="/inner-circle"
          className="inline-block bg-[#C89D35] text-[#11100C] font-mono font-bold text-xs px-6 py-3 uppercase tracking-widest hover:bg-[#EFE2C0] transition-colors border-2 border-[#D19A24]"
        >
          JOIN THE CIRCLE →
        </a>
      </section>

      <Footer />
    </div>
  );
};
