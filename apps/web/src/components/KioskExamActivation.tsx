import { useEffect, useRef, useState } from 'react';

type ExamData = { attempt: any; questions: any[] };
type Props = { accessToken: string; attemptId: string; onActivated: (data: ExamData) => void };
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function KioskExamActivation({ accessToken, attemptId, onActivated }: Props) {
  const started = useRef(false);
  const [status, setStatus] = useState('Starting secure Windows kiosk session…');
  const [error, setError] = useState('');

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let cancelled = false;
    const run = async () => {
      if (!navigator.userAgent.includes('Edg/')) throw new Error('Open ExamGuard using the ExamGuard desktop shortcut in Microsoft Edge.');
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const challenge = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
      const local = await fetch(`http://127.0.0.1:17831/status?challenge=${challenge}`, { mode: 'cors', cache: 'no-store' });
      if (!local.ok) throw new Error('ExamGuard Windows Kiosk Agent is unavailable. Contact the school IT Teacher.');
      const device = await local.json();
      if (!device.deviceId || !device.challengeSignature) throw new Error('This Windows PC is not enrolled or could not prove its device identity.');
      const response = await fetch(`${API}/api/kiosk/sessions/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ attemptId, deviceId: device.deviceId, challenge, challengeSignature: device.challengeSignature })
      });
      const preparation = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(preparation.message || preparation.error || 'Could not prepare protected Windows recovery.');
      if (!preparation.sessionId) throw new Error('The server did not issue a protected preparation request.');
      let sessionId = preparation.sessionId;
      if (!preparation.existingSession) {
        if (!preparation.prepareEnvelope) throw new Error('The server did not issue a signed recovery envelope.');
        setStatus('Capturing and verifying the Windows recovery baseline…');
        const localPrepare = await fetch('http://127.0.0.1:17831/prepare-session', {
          method: 'POST',
          mode: 'cors',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(preparation.prepareEnvelope)
        });
        const acknowledgement = await localPrepare.json().catch(() => ({}));
        if (!localPrepare.ok || acknowledgement.Status !== 'BaselineCaptured') {
          throw new Error(acknowledgement.ErrorCode || acknowledgement.error || 'Windows Recovery Service did not capture the required baseline.');
        }

        const acknowledgementForApi = {
          Status: acknowledgement.Status,
          CommandId: acknowledgement.CommandId,
          Command: acknowledgement.Command,
          ErrorCode: acknowledgement.ErrorCode,
          CurrentState: acknowledgement.CurrentState,
          BaselineSha256: acknowledgement.BaselineSha256,
          TransactionId: acknowledgement.TransactionId,
          DeviceId: acknowledgement.DeviceId,
          SessionId: acknowledgement.SessionId,
          AttemptId: acknowledgement.AttemptId,
          JournalSequence: acknowledgement.JournalSequence,
          JournalEntrySha256: acknowledgement.JournalEntrySha256,
          AcknowledgementSignature: acknowledgement.AcknowledgementSignature
        };
        const verifiedResponse = await fetch(`${API}/api/kiosk/sessions/acknowledge`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: preparation.sessionId, acknowledgement: acknowledgementForApi })
        });
        const verified = await verifiedResponse.json().catch(() => ({}));
        if (!verifiedResponse.ok || !verified.verified) {
          throw new Error(verified.message || verified.error || 'The API could not verify the Windows recovery acknowledgement.');
        }
        sessionId = verified.session?.id || '';
      }
      if (!sessionId) throw new Error('The API did not return a verified kiosk session.');
      setStatus('Waiting for Windows Kiosk to secure this device…');
      let ready = false;
      for (let i = 0; i < 60; i++) {
        if (cancelled) return;
        const check = await fetch('http://127.0.0.1:17831/status', { mode: 'cors', cache: 'no-store' });
        if (check.ok && (await check.json()).activeSessionId === sessionId) { ready = true; break; }
        await new Promise(resolve => window.setTimeout(resolve, 500));
      }
      if (!ready) throw new Error('Windows Kiosk did not confirm the session. Ask the IT Teacher to check this enrolled PC.');
      const examResponse = await fetch(`${API}/api/exams/attempts/${attemptId}`, {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store'
      });
      const data = await examResponse.json().catch(() => ({}));
      if (!examResponse.ok) throw new Error(data.message || data.error || 'Could not load examination questions.');
      if (!cancelled) onActivated(data);
    };
    void run().catch(error => {
      if (!cancelled) setError(error instanceof Error ? error.message : 'Could not activate the Windows kiosk session.');
    });
    return () => { cancelled = true; };
  }, [accessToken, attemptId, onActivated]);

  return <section className="local-face-monitor" role="status" aria-live="polite">
    <div className="local-face-copy">
      <strong>Secure Exam Mode</strong>
      <p>{error || status}</p>
      <small>SDMS photos and AI Face Matching are not used. Windows kiosk protection and separate AI camera monitoring remain active.</small>
    </div>
  </section>;
}
