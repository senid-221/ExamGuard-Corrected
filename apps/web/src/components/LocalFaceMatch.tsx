import { useEffect, useRef, useState } from 'react';
import * as faceapi from '@vladmandic/face-api';

type Result = 'possible_match' | 'uncertain' | 'possible_mismatch' | 'no_face' | 'multiple_faces' | 'model_error';
type Props = { accessToken: string; attemptId: string; onReviewPending: (pending: boolean) => void; onApproved: (startedAt: string) => void };
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/';

export function LocalFaceMatch({ accessToken, attemptId, onReviewPending, onApproved }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const reviewPollRef = useRef<number | null>(null);
  const [status, setStatus] = useState('Preparing private identity check…');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [reference, setReference] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    async function setup() {
      try {
        const response = await fetch(`${API}/api/identity/my-reference-photo`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store'
        });
        if (!response.ok) throw new Error('Your SDMS reference photo is unavailable. Ask the school IT Teacher.');
        const data = await response.json();
        const image = await faceapi.fetchImage(data.dataUrl);
        if (stopped) return;
        setReference(image);
        await Promise.all([
          faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL),
          faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
          faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL)
        ]);
        if (stopped) return;
        // After the Agent relaunches Edge in kiosk mode, reuse the teacher's existing approval.
        const priorReviewResponse = await fetch(`${API}/api/identity/match-reviews/attempt/${attemptId}`, {
          headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store'
        });
        if (priorReviewResponse.ok) {
          const priorReviewData = await priorReviewResponse.json();
          if (priorReviewData.review?.status === 'approved' && priorReviewData.review.started_at) {
            setStatus('Your teacher has already confirmed your identity. Reconnecting to the active kiosk session…');
            onReviewPending(false);
            onApproved(priorReviewData.review.started_at);
            return;
          }
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
        });
        if (stopped) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        if (!videoRef.current) throw new Error('Camera preview unavailable.');
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setStatus('Ready. Center your face and select Verify identity.');
      } catch (error) {
        if (!stopped) setStatus(error instanceof Error ? error.message : 'Identity check could not start.');
      }
    }
    void setup();
    return () => {
      stopped = true;
      stream?.getTracks().forEach(track => track.stop());
      if (videoRef.current) videoRef.current.srcObject = null;
      if (reviewPollRef.current !== null) window.clearInterval(reviewPollRef.current);
    };
  }, [accessToken]);

  async function verify() {
    if (!reference || !videoRef.current || busy || result) return;
    setBusy(true);
    setStatus('Comparing locally on this device…');
    let outcome: Result = 'model_error';
    try {
      const options = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.55 });
      const referenceFaces = await faceapi.detectAllFaces(reference, options).withFaceLandmarks().withFaceDescriptors();
      const liveFaces = await faceapi.detectAllFaces(videoRef.current, options).withFaceLandmarks().withFaceDescriptors();
      if (liveFaces.length === 0 || referenceFaces.length === 0) outcome = 'no_face';
      else if (liveFaces.length > 1 || referenceFaces.length > 1) outcome = 'multiple_faces';
      else {
        const distance = faceapi.euclideanDistance(referenceFaces[0].descriptor, liveFaces[0].descriptor);
        // Conservative bands are advisory only; they are not validated biometric thresholds.
        outcome = distance <= 0.45 ? 'possible_match' : distance <= 0.60 ? 'uncertain' : 'possible_mismatch';
      }
    } catch {
      outcome = 'model_error';
    }

    try {
      const response = await fetch(`${API}/api/identity/match-reviews`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ attemptId, result: outcome })
      });
      if (!response.ok) throw new Error('Could not send identity result to your teacher. Retry or ask the supervisor.');
      setResult(outcome);
      onReviewPending(true);
      setStatus(outcome === 'possible_match'
        ? 'The local comparison suggests a possible match. Your teacher will confirm the result.'
        : 'The comparison is uncertain or needs attention. Your teacher must review it before you continue.');

      reviewPollRef.current = window.setInterval(async () => {
        try {
          const statusResponse = await fetch(`${API}/api/identity/match-reviews/attempt/${attemptId}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
            cache: 'no-store'
          });
          if (!statusResponse.ok) return;
          const statusData = await statusResponse.json();
          const review = statusData.review;
          if (review?.status === 'approved' && review.started_at) {
            if (reviewPollRef.current !== null) window.clearInterval(reviewPollRef.current);
            reviewPollRef.current = null;
            onReviewPending(false);
            onApproved(review.started_at);
            setStatus('Your teacher confirmed your identity. You may continue the examination.');
          } else if (review?.status === 'needs_rescan') {
            if (reviewPollRef.current !== null) window.clearInterval(reviewPollRef.current);
            reviewPollRef.current = null;
            onReviewPending(false);
            setResult(null);
            setStatus('Your teacher requested another scan. Center your face and verify again.');
          } else if (review?.status === 'rejected') {
            if (reviewPollRef.current !== null) window.clearInterval(reviewPollRef.current);
            reviewPollRef.current = null;
            setStatus('Your identity could not be confirmed. Please speak to your teacher for a manual check.');
          }
        } catch {
          // Continue waiting for the teacher decision.
        }
      }, 4000);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not request teacher review.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="local-face-monitor" aria-live="polite">
    <div className="local-face-copy">
      <strong>SDMS identity check</strong>
      <p>{status}</p>
      <small>Reference photo and camera frames are compared in this browser. No camera image or face descriptor is uploaded. Only the result category is sent for teacher review.</small>
      <button className="primary" onClick={() => void verify()} disabled={busy || !reference || Boolean(result)}>
        {busy ? 'Checking…' : result ? 'Sent for teacher review' : 'Verify identity'}
      </button>
    </div>
    <video ref={videoRef} muted playsInline autoPlay aria-label="Live identity verification camera" />
  </section>;
}
