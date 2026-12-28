import { useEffect, useRef, useState } from 'react';
import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';

type CameraState = 'starting' | 'ready' | 'no_face' | 'multiple_faces' | 'unsupported' | 'error';

export function LocalFaceMonitor() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>('starting');
  const [detail, setDetail] = useState('Requesting camera permission…');

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let detector: FaceDetector | null = null;
    let interval: number | undefined;

    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setState('unsupported');
          setDetail('This browser does not support camera access. Tell your exam supervisor.');
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
        });
        if (stopped) { stream.getTracks().forEach(track => track.stop()); return; }
        const video = videoRef.current;
        if (!video) throw new Error('Camera preview is unavailable.');
        video.srcObject = stream;
        await video.play();

        const vision = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/wasm'
        );
        detector = await FaceDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite'
          },
          runningMode: 'VIDEO',
          minDetectionConfidence: 0.6
        });
        if (stopped) return;
        setState('ready');
        setDetail('Camera active. Face checks run locally on this device.');
        interval = window.setInterval(() => {
          const currentVideo = videoRef.current;
          if (!detector || !currentVideo || currentVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
          try {
            const result = detector.detectForVideo(currentVideo, performance.now());
            const count = result.detections.length;
            if (count === 0) {
              setState('no_face');
              setDetail('No face detected. Sit facing the camera so the supervisor can verify you.');
            } else if (count > 1) {
              setState('multiple_faces');
              setDetail('More than one face detected. Please ensure only the exam student is in camera view.');
            } else {
              setState('ready');
              setDetail('One face detected. This is a presence signal, not identity proof.');
            }
          } catch {
            setState('error');
            setDetail('Local face detection stopped. Ask your supervisor for help.');
          }
        }, 700);
      } catch (error) {
        if (stopped) return;
        setState('error');
        setDetail(error instanceof Error ? error.message : 'Camera or local face model could not start.');
      }
    }

    void start();
    return () => {
      stopped = true;
      if (interval !== undefined) window.clearInterval(interval);
      detector?.close();
      stream?.getTracks().forEach(track => track.stop());
      if (videoRef.current) videoRef.current.srcObject = null;
    };
  }, []);

  const statusLabel = state === 'ready' ? 'Camera check active' : state === 'no_face' ? 'Face not visible' : state === 'multiple_faces' ? 'Multiple faces' : state === 'starting' ? 'Starting camera' : 'Camera check needs attention';

  return <section className={`local-face-monitor ${state}`} aria-live="polite">
    <div className="local-face-copy">
      <strong>{statusLabel}</strong>
      <p>{detail}</p>
      <small>Privacy: video frames are analyzed in this browser only. ExamGuard does not upload or record camera video.</small>
    </div>
    <video ref={videoRef} muted playsInline autoPlay aria-label="Local camera preview" />
  </section>;
}
