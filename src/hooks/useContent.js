import { useCallback, useEffect, useState } from 'react';

// Loads one content query ({ data, error } promise) with loading / error /
// retry state for the public CMS pages.
export function useContent(load, deps = []) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const [tick, setTick] = useState(0);
  const retry = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    Promise.resolve(load()).then(
      ({ data, error }) => { if (!cancelled) setState({ loading: false, error: error || null, data: data ?? null }); },
      (error) => { if (!cancelled) setState({ loading: false, error, data: null }); },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, retry };
}

export const formatDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).toUpperCase() : '');

// Published gallery photos in the { id, src, label } shape the archive pages
// were built around (formerly the static list in data/mockData.js).
export function useGalleryPhotos(limit = 60) {
  const [photos, setPhotos] = useState([]);
  useEffect(() => {
    let cancelled = false;
    import('../lib/contentService').then(({ content }) => content.recentPhotos(limit)).then(({ data }) => {
      if (!cancelled) setPhotos((data || []).map((p) => ({ id: p.id, src: p.image_url, label: p.caption || p.alt_text, alt: p.alt_text })));
    });
    return () => { cancelled = true; };
  }, [limit]);
  return photos;
}

// Published archive entries (0053): kind 'milestone' or 'artefact', in the
// { id, year, title, category, headline, details, image } shape the archive
// pages use. Empty until the team publishes entries in Admin → Content →
// Archive — the pages hide those sections meanwhile.
export function useArchiveEntries(kind) {
  const [entries, setEntries] = useState([]);
  useEffect(() => {
    let cancelled = false;
    import('../lib/contentService').then(({ content }) => content.listArchive(kind)).then(({ data }) => {
      if (!cancelled) setEntries((data || []).map((e) => ({ id: e.id, year: e.year, title: e.title, category: e.category, headline: e.headline, details: e.details, image: e.image_url })));
    });
    return () => { cancelled = true; };
  }, [kind]);
  return entries;
}

// Contact sheets: published gallery photos grouped by album, one "roll" per
// album, in the order the gallery lists them.
export function useContactSheets(limit = 60) {
  const [sheets, setSheets] = useState([]);
  useEffect(() => {
    let cancelled = false;
    import('../lib/contentService').then(({ content }) => content.recentPhotos(limit)).then(({ data }) => {
      if (cancelled) return;
      const byAlbum = new Map();
      for (const p of data || []) {
        const key = p.gallery_albums?.slug || 'photos';
        if (!byAlbum.has(key)) byAlbum.set(key, { id: key, roll: (p.gallery_albums?.title || 'Photos').toUpperCase(), frames: [] });
        byAlbum.get(key).frames.push(p.image_url);
      }
      setSheets([...byAlbum.values()]);
    });
    return () => { cancelled = true; };
  }, [limit]);
  return sheets;
}

// One media URL (stored reference, site path or https link) → loadable src.
export function useMediaSrc(url) {
  const [src, setSrc] = useState(() => (url && !url.startsWith('/storage/content-media/') ? url : null));
  useEffect(() => {
    let cancelled = false;
    if (!url) { setSrc(null); return undefined; }
    if (!url.startsWith('/storage/content-media/')) { setSrc(url); return undefined; }
    import('../lib/contentService').then(({ resolveMedia }) => resolveMedia([url])).then((get) => { if (!cancelled) setSrc(get(url)); });
    return () => { cancelled = true; };
  }, [url]);
  return src;
}
