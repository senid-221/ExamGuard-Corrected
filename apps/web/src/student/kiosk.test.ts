import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatExamCountdown,
  getRemainingSeconds,
  resolveExamSecurityMode,
  shouldUseWindowsKioskAgent
} from './kiosk.ts';

test('shouldUseWindowsKioskAgent only enables when egKioskSession is present', () => {
  assert.equal(shouldUseWindowsKioskAgent(''), false);
  assert.equal(shouldUseWindowsKioskAgent('?foo=bar'), false);
  assert.equal(shouldUseWindowsKioskAgent('?egKioskSession='), false);
  assert.equal(shouldUseWindowsKioskAgent('?egKioskSession=%20%20'), false);
  assert.equal(shouldUseWindowsKioskAgent('?egKioskSession=abc-123'), true);
});

test('resolveExamSecurityMode handles windows kiosk and browser fullscreen states', () => {
  assert.equal(
    resolveExamSecurityMode({
      windowsAgentRequested: true,
      isFullscreen: false,
      fullscreenSupported: false
    }),
    'windows_kiosk'
  );
  assert.equal(
    resolveExamSecurityMode({
      windowsAgentRequested: false,
      isFullscreen: true,
      fullscreenSupported: true
    }),
    'fullscreen_active'
  );
  assert.equal(
    resolveExamSecurityMode({
      windowsAgentRequested: false,
      isFullscreen: false,
      fullscreenSupported: true
    }),
    'fullscreen_required'
  );
  assert.equal(
    resolveExamSecurityMode({
      windowsAgentRequested: false,
      isFullscreen: false,
      fullscreenSupported: false
    }),
    'fullscreen_unavailable'
  );
});

test('getRemainingSeconds clamps cleanly at zero', () => {
  const start = '2026-12-27T10:00:00.000Z';
  const startMs = new Date(start).getTime();
  assert.equal(getRemainingSeconds(start, 30, startMs), 1800);
  assert.equal(getRemainingSeconds(start, 30, startMs + 65_000), 1735);
  assert.equal(getRemainingSeconds(start, 30, startMs + 31 * 60_000), 0);
  assert.equal(getRemainingSeconds('invalid', 30, startMs), 0);
  assert.equal(getRemainingSeconds(start, 0, startMs), 0);
});

test('formatExamCountdown formats mm:ss and h:mm:ss', () => {
  assert.equal(formatExamCountdown(0), '00:00');
  assert.equal(formatExamCountdown(65), '01:05');
  assert.equal(formatExamCountdown(1800), '30:00');
  assert.equal(formatExamCountdown(3661), '1:01:01');
  assert.equal(formatExamCountdown(-5), '00:00');
});
