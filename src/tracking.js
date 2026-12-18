/**
 * Hand landmark gesture calculations and race-safe camera/MediaPipe lifecycle.
 */

const MEDIAPIPE_WASM_ROOT = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const HAND_LANDMARKER_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export function landmarkToWorld(landmark, aspect) {
  return {
    x: ((1 - landmark.x) * 2 - 1) * aspect,
    y: (0.5 - landmark.y) * 2,
    z: 0.25,
  };
}

export function pinchRatio(points) {
  const pinch = Math.hypot(points[4].x - points[8].x, points[4].y - points[8].y);
  const palmScale = Math.max(0.025, Math.hypot(points[0].x - points[5].x, points[0].y - points[5].y));
  return pinch / palmScale;
}

export function handOpenness(points) {
  const wrist = points[0];
  const scale = Math.max(0.025, Math.hypot(wrist.x - points[5].x, wrist.y - points[5].y));
  return [8, 12, 16, 20].reduce(
    (sum, index) => sum + Math.hypot(points[index].x - wrist.x, points[index].y - wrist.y) / scale,
    0
  ) / 4;
}

export function computeGestureLabel(candidates, grabbed) {
  if (!candidates.length) return '—';
  const pinching = candidates.filter((item) => item.pinching).length;
  if (grabbed && pinching > 1) return 'TWO-HAND SCULPT';
  if (pinching) return 'PINCH';
  if (candidates.some((item) => item.open)) return 'PALM PUSH';
  if (candidates.some((item) => item.fist)) return 'FIST PULL';
  return 'OPEN HAND';
}

export function describeCameraError(error, isSecureContext = true) {
  const name = error?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission was denied. Allow camera access for this page in your browser settings, then try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera was found. Connect or enable a camera, then try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'The camera is busy or unavailable. Close other camera apps and try again.';
  }
  if (name === 'SecurityError' || (error instanceof TypeError && !isSecureContext)) {
    return 'Camera access requires a secure context. Open this page over HTTPS or localhost.';
  }
  return 'Could not start hand tracking. Check your connection and browser settings, then try again.';
}

function stopMediaStream(mediaStream) {
  if (!mediaStream) return;
  for (const track of mediaStream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore tracks that are already stopped.
    }
  }
}

/**
 * Manage webcam + MediaPipe HandLandmarker startup and shutdown with monotonic
 * session IDs so pagehide or stop() mid-startup cannot leak streams or models.
 */
export function createCameraController({
  video,
  mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null,
  loadVision = () => import('@mediapipe/tasks-vision'),
  onStarting = () => {},
  onStatus = () => {},
  onLive = () => {},
  onStopped = () => {},
  onError = () => {},
}) {
  let stream = null;
  let handLandmarker = null;
  let active = false;
  let cameraSessionId = 0;

  function clearStreamAndLandmarker() {
    active = false;
    try {
      handLandmarker?.close();
    } catch {
      // Ignore close errors during teardown.
    }
    handLandmarker = null;
    stopMediaStream(stream);
    stream = null;
    if (video) {
      video.srcObject = null;
      video.style.display = 'none';
    }
  }

  function stop() {
    cameraSessionId++;
    clearStreamAndLandmarker();
    onStopped();
  }

  function handlePageHide() {
    cameraSessionId++;
    clearStreamAndLandmarker();
  }

  async function start() {
    if (!mediaDevices?.getUserMedia) {
      onError('This browser cannot access a camera here. Open the page over HTTPS in a current browser.');
      return;
    }

    const sessionId = ++cameraSessionId;
    let localStream = null;
    let localLandmarker = null;

    onStarting();
    onStatus('Requesting camera permission…');

    try {
      localStream = await mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      });

      if (sessionId !== cameraSessionId) {
        stopMediaStream(localStream);
        return;
      }

      for (const track of localStream.getVideoTracks()) {
        track.addEventListener('ended', () => {
          if (sessionId === cameraSessionId) {
            stop();
          }
        }, { once: true });
      }

      stream = localStream;
      if (video) {
        video.srcObject = localStream;
        video.style.display = 'block';
        await video.play();
      }

      if (sessionId !== cameraSessionId) {
        clearStreamAndLandmarker();
        return;
      }

      onStatus('Loading the hand-tracking model in this browser…');
      const { FilesetResolver, HandLandmarker } = await loadVision();
      if (sessionId !== cameraSessionId) {
        clearStreamAndLandmarker();
        return;
      }

      const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_ROOT);
      if (sessionId !== cameraSessionId) {
        clearStreamAndLandmarker();
        return;
      }

      const baseOptions = { modelAssetPath: HAND_LANDMARKER_MODEL };
      try {
        localLandmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { ...baseOptions, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      } catch (gpuError) {
        if (sessionId !== cameraSessionId) {
          clearStreamAndLandmarker();
          return;
        }
        console.warn('GPU hand tracking unavailable; retrying on CPU.', gpuError);
        localLandmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { ...baseOptions, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      }

      if (sessionId !== cameraSessionId) {
        try {
          localLandmarker?.close();
        } catch {
          // Ignore close error on cancelled session.
        }
        clearStreamAndLandmarker();
        return;
      }

      handLandmarker = localLandmarker;
      active = true;
      onLive();
    } catch (error) {
      if (sessionId !== cameraSessionId) {
        try {
          localLandmarker?.close();
        } catch {
          // Ignore close error on cancelled session.
        }
        stopMediaStream(localStream);
        return;
      }
      console.error('Camera or hand-tracking setup failed:', error);
      clearStreamAndLandmarker();
      onError(describeCameraError(error, typeof window !== 'undefined' ? window.isSecureContext : true));
    }
  }

  return {
    start,
    stop,
    handlePageHide,
    isActive: () => active,
    setActive: (next) => { active = Boolean(next); },
    hasStream: () => Boolean(stream),
    getLandmarker: () => handLandmarker,
    getSessionId: () => cameraSessionId,
  };
}
