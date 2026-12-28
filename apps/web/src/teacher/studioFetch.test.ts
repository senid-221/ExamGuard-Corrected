import test from 'node:test';
import assert from 'node:assert/strict';
import { studioPostJson } from './studioFetch.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

test('studioPostJson returns parsed data on success', async () => {
  const result = await studioPostJson<{ ok: boolean }>(
    '/api/teacher-studio/generate-exam',
    'good-token',
    { topic: 'Cells' },
    'Failed',
    {
      apiBaseUrl: 'http://localhost:3000',
      fetchImpl: async () => jsonResponse({ ok: true }),
      onSessionRefreshed: () => {}
    }
  );
  assert.deepEqual(result, { ok: true });
});

test('studioPostJson refreshes preview token once on INVALID_OR_EXPIRED_TOKEN in demoMode', async () => {
  const calls: Array<{ url: string; auth: string | null }> = [];
  let refreshedToken = '';

  const result = await studioPostJson<{ exam: { title: string } }>(
    '/api/teacher-studio/generate-exam',
    'stale-token',
    { topic: 'Biology' },
    'Failed',
    {
      apiBaseUrl: 'http://localhost:3000',
      onSessionRefreshed: (s) => {
        refreshedToken = s.accessToken;
      },
      fetchImpl: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        const auth = headers.get('Authorization');
        calls.push({ url, auth });
        if (url.endsWith('/api/teacher-studio/generate-exam') && auth === 'Bearer stale-token') {
          return jsonResponse({ error: 'INVALID_OR_EXPIRED_TOKEN' }, 401);
        }
        if (url.endsWith('/api/auth/mode')) {
          return jsonResponse({ demoMode: true });
        }
        if (url.endsWith('/api/auth/preview-teacher')) {
          return jsonResponse({
            accessToken: 'fresh-token',
            user: { id: 'preview-teacher-001', role: 'teacher' }
          });
        }
        if (url.endsWith('/api/teacher-studio/generate-exam') && auth === 'Bearer fresh-token') {
          return jsonResponse({ exam: { title: 'Biology Exam' } });
        }
        return jsonResponse({ error: 'UNEXPECTED' }, 500);
      }
    }
  );

  assert.equal(refreshedToken, 'fresh-token');
  assert.equal(result.exam.title, 'Biology Exam');
  assert.equal(calls.length, 4);
});

test('studioPostJson throws friendly error when non-demo token expires', async () => {
  await assert.rejects(
    () =>
      studioPostJson(
        '/api/teacher-studio/generate-exam',
        'expired-prod-token',
        { topic: 'Math' },
        'Failed',
        {
          apiBaseUrl: 'http://localhost:3000',
          onSessionRefreshed: () => {
            throw new Error('Should not refresh in production mode');
          },
          fetchImpl: async (input) => {
            const url = String(input);
            if (url.endsWith('/api/auth/mode')) return jsonResponse({ demoMode: false });
            return jsonResponse({ error: 'INVALID_OR_EXPIRED_TOKEN' }, 401);
          }
        }
      ),
    /session expired/i
  );
});
