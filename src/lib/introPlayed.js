// Whether the opening galaxy intro is done for this visit (GalaxyIntro.jsx).
const KEY = 'tangyIntroPlayed';

export function hasIntroPlayed() {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false; // storage unavailable: it plays again
  }
}

export function markIntroPlayed() {
  try {
    sessionStorage.setItem(KEY, '1');
  } catch {
    // storage unavailable: it plays again next time
  }
}
