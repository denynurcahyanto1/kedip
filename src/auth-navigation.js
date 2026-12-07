export function getAuthNavigation(session, redirecting) {
  if (!session) {
    return { destination: null, redirecting: false };
  }
  if (redirecting) {
    return { destination: null, redirecting: true };
  }
  return { destination: '/dashboard.html', redirecting: true };
}
