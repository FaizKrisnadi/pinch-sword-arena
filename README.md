<div align="center">

<p><strong>PINCH / CUBE &nbsp;·&nbsp; FIELD NOTES 003</strong></p>

<h1>Pinch / Cube<br>Sword Arena</h1>

<p>A hand-tracked 3D playground for gripping, swinging, and slicing through a field of bouncing shapes.</p>

<p>
  <a href="https://pinch-cube-sword-arena.pages.dev/"><strong>▶ Play the live demo</strong></a>
  &nbsp;·&nbsp;
  <a href="#run-it-locally">Run it locally</a>
  &nbsp;·&nbsp;
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<p><sub>Build-free static site &nbsp;·&nbsp; Camera optional &nbsp;·&nbsp; Hand tracking stays in your browser</sub></p>

</div>

<p align="center">
  <img src="assets/arena-preview.png" alt="Pinch / Cube Sword Arena, showing the glowing sword, colorful targets, gesture guide, and studio controls" width="100%">
</p>

## The idea

Pick up Yoru by its hilt and swing through the arena. Targets split away when struck, bounce off one another, and can be grabbed, thrown, recolored, or reshaped. Use hand tracking when you want it, or control the whole scene with a mouse or trackpad.

## What you can do

- **Grip and swing:** pinch Yoru's hilt with the camera, or click and drag it with a pointer.
- **Slice and throw:** cut through targets with the blade, or grab a shape and flick it into the arena.
- **Make it yours:** choose Cube, Orb, Ring, or Prism; change the selected object's color; and switch between Sculpt, Orbit, and Force field modes.
- **Tune the view:** zoom Yoru with the slider, the **− / +** controls, the mouse wheel, or a two-hand pinch.
- **Reset and play again:** scatter the scene or press **R** to reset.

## Run it locally

The project needs no build tools or package installation. Clone it, start a local static server, and open the page:

```sh
git clone https://github.com/FaizKrisnadi/pinch-sword-arena.git
cd pinch-sword-arena
python3 -m http.server 8000
```

Visit <http://localhost:8000>. The camera is optional; without it, click and drag Yoru's hilt. Camera access is requested only after you select **Start camera** and requires `localhost` or an HTTPS page.

## Run the tests

The site itself ships without dependencies, but the tests need Three.js and Playwright. Install them without saving a package manifest, then run the unit tests:

```sh
npm install --no-save --no-package-lock three@0.169.0 @playwright/test
node --test tests/*.test.mjs
```

The end-to-end suite drives the page in Chromium and starts its own static server on port 4179:

```sh
npx playwright install chromium
npx playwright test
```

Both suites run on every push and pull request through [GitHub Actions](.github/workflows/ci.yml).

## Controls

| Action | Control |
| --- | --- |
| Pick up or swing Yoru | Pinch the hilt, or click and drag it |
| Release Yoru | Open your pinched fingers, or release the pointer |
| Move or throw a target | Pinch the target, then open your fingers; pointer users can drag it |
| Zoom Yoru | Use the slider, **− / +**, mouse wheel over the arena, or a two-hand pinch |
| Select an object | Click or pinch a target; use **1–4** to choose by keyboard |
| Reset the scene | Press **R** or choose **Reset scene** |

## Privacy and requirements

The camera is off until you choose to start it. Hand landmarks and camera frames are processed in your browser; this page does not upload webcam video. Three.js, MediaPipe Tasks Vision, and the hand-tracking model load from their pinned public CDN and model-host URLs, so an internet connection is needed for the full experience.

## Publish with GitHub Pages

This is a static site with `index.html` at the repository root. In GitHub, open **Settings → Pages**, choose **Deploy from a branch**, then select the `main` branch and `/(root)`. Use the resulting HTTPS URL for camera access.

## Built with

[Three.js](https://threejs.org/) powers the 3D scene. [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) provides optional hand tracking.
