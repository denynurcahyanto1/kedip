const BOOTH_CODE_PATTERN = /^[A-F0-9]{8}$/;
const INTERNAL_ORIGIN = 'https://kedip.invalid';

export function getSafeBoothDestination(next) {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//')) {
    return null;
  }

  const url = new URL(next, INTERNAL_ORIGIN);
  if (
    url.origin !== INTERNAL_ORIGIN
    || url.pathname !== '/booth.html'
    || url.hash
    || [...url.searchParams.keys()].some((key) => key !== 'code')
  ) {
    return null;
  }

  const codes = url.searchParams.getAll('code');
  if (codes.length !== 1) {
    return null;
  }
  const code = codes[0].trim().toUpperCase();
  return BOOTH_CODE_PATTERN.test(code) ? `/booth.html?code=${code}` : null;
}

export function getAuthNavigation(session, redirecting, next) {
  if (!session) {
    return { destination: null, redirecting: false };
  }
  if (redirecting) {
    return { destination: null, redirecting: true };
  }
  return {
    destination: getSafeBoothDestination(next) ?? '/dashboard.html',
    redirecting: true,
  };
}
