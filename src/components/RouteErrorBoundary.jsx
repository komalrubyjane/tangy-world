import { Component } from 'react';
import { useLocation } from 'react-router-dom';
import { reportError } from '../monitoring';
import { isChunkLoadError, reloadOnceForNewVersion } from '../monitoring/chunkReload';
import { COMING_SOON_EMAIL } from '../config/launch';

// Catches a render error in ONE page, so the rest of the app (the dock, the
// admin sidebar, the artist portal menu) keeps working and the visitor can
// simply go somewhere else. Moving to another page clears the error. The
// whole-app AppErrorBoundary (src/main.jsx) stays as the last line of defence
// for anything outside a page.
class Boundary extends Component {
  // Read by src/main.jsx: errors caught here are reported here, not twice.
  static reportsOwnErrors = true;

  constructor(props) {
    super(props);
    this.state = { error: null, resetKey: props.resetKey };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  // A different page: start clean.
  static getDerivedStateFromProps(props, state) {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  componentDidCatch(error, info) {
    if (isChunkLoadError(error) && reloadOnceForNewVersion()) return;
    reportError(error, { componentStack: info?.componentStack?.slice(0, 2000), area: this.props.area });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const updated = isChunkLoadError(error);
    const gold = '#C99A2E';
    const button = { minHeight: 44, padding: '0 20px', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', cursor: 'pointer', fontSize: 13 };
    return (
      <section
        role="alert"
        data-route-error
        style={{
          minHeight: this.props.compact ? 'auto' : '70vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          gap: 16, padding: this.props.compact ? '48px 16px' : '96px 16px', textAlign: 'center', color: '#E7D5A4',
          fontFamily: '"DM Sans", system-ui, sans-serif',
        }}
      >
        <span style={{ fontFamily: '"DM Mono", monospace', fontSize: 12, letterSpacing: '0.3em', color: gold, textTransform: 'uppercase' }}>
          {updated ? 'New version available' : 'Something went wrong'}
        </span>
        <h1 style={{ fontFamily: 'Anton, Impact, sans-serif', fontSize: 'clamp(1.75rem, 6vw, 2.75rem)', margin: 0, textTransform: 'uppercase', letterSpacing: '0.02em' }}>
          {updated ? 'Tangy Sessions has been updated' : 'This page didn’t load'}
        </h1>
        <p style={{ maxWidth: 440, margin: 0, fontSize: 15, lineHeight: 1.6, color: 'rgba(231,213,164,0.8)' }}>
          {updated
            ? 'Reload to get the latest version.'
            : <>The rest of the site still works — try again, or go somewhere else. If it keeps happening, write to <a href={`mailto:${COMING_SOON_EMAIL}`} style={{ color: gold }}>{COMING_SOON_EMAIL}</a>.</>}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'center' }}>
          {updated ? (
            <button type="button" onClick={() => window.location.reload()} style={{ ...button, background: gold, color: '#11100C', border: `2px solid ${gold}` }}>Reload</button>
          ) : (
            <button type="button" onClick={() => this.setState({ error: null })} style={{ ...button, background: gold, color: '#11100C', border: `2px solid ${gold}` }}>Try again</button>
          )}
          <a href={this.props.homeHref || '/'} style={{ ...button, display: 'inline-flex', alignItems: 'center', border: `2px solid ${gold}`, color: '#E7D5A4', textDecoration: 'none' }}>
            {this.props.homeLabel || 'Home page'}
          </a>
        </div>
      </section>
    );
  }
}

export const RouteErrorBoundary = ({ children, area, compact = false, homeHref, homeLabel }) => {
  const { pathname } = useLocation();
  return (
    <Boundary resetKey={pathname} area={area} compact={compact} homeHref={homeHref} homeLabel={homeLabel}>
      {children}
    </Boundary>
  );
};
