const TOKEN_ERROR_CODES = new Set([
  'INVALID_OR_EXPIRED_TOKEN',
  'INVALID_TOKEN',
  'UNAUTHENTICATED'
]);

export const SESSION_REFRESHED_EVENT = 'examguard:session-refreshed';

export interface StudioRequestDeps {
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  onSessionRefreshed?: (session: {
    accessToken: string;
    user: Record<string, unknown>;
    mustChangePassword: boolean;
  }) => void;
}

function defaultOnSessionRefreshed(session: {
  accessToken: string;
  user: Record<string, unknown>;
  mustChangePassword: boolean;
}) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('examguard_session', JSON.stringify(session));
  } catch {
    // Ignore storage errors.
  }
  window.dispatchEvent(new CustomEvent(SESSION_REFRESHED_EVENT, { detail: session }));
}

export async function studioPostJson<T = Record<string, any>>(
  path: string,
  accessToken: string,
  body: unknown,
  fallbackError: string,
  deps: StudioRequestDeps = {}
): Promise<T> {
  const fetchFn = deps.fetchImpl ?? fetch;
  const apiBase = (
    deps.apiBaseUrl ??
    ((typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_URL) || '')
  ).replace(/\/$/, '');
  const onRefreshed = deps.onSessionRefreshed ?? defaultOnSessionRefreshed;

  const doPost = async (token: string) => {
    const response = await fetchFn(`${apiBase}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  };

  let { response, data } = await doPost(accessToken);

  if (response.status === 401 && TOKEN_ERROR_CODES.has(String(data?.error || ''))) {
    // In preview/demo mode (no database), silently mint a fresh preview token and retry once.
    try {
      const modeRes = await fetchFn(`${apiBase}/api/auth/mode`);
      const modeData = await modeRes.json().catch(() => ({}));
      if (modeRes.ok && modeData?.demoMode === true) {
        const refreshRes = await fetchFn(`${apiBase}/api/auth/preview-teacher`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        const refreshData = await refreshRes.json().catch(() => ({}));
        if (refreshRes.ok && refreshData?.accessToken && refreshData?.user) {
          onRefreshed({
            accessToken: refreshData.accessToken,
            user: refreshData.user,
            mustChangePassword: false
          });
          ({ response, data } = await doPost(refreshData.accessToken));
        }
      }
    } catch {
      // Fall through to friendly session-expired message below.
    }
  }

  if (!response.ok) {
    if (response.status === 401 && TOKEN_ERROR_CODES.has(String(data?.error || ''))) {
      throw new Error(data?.message || 'Your session expired. Please sign in again.');
    }
    throw new Error(data?.message || data?.error || fallbackError);
  }

  return data as T;
}
