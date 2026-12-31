# Contributing

Thanks for helping improve Pinch / Cube Sword Arena. The project is a small, build-free static experience, so you can work on it with a text editor and a modern browser.

## Get started

1. Clone the repository and open its folder.
2. Start a local server with `python3 -m http.server 8000`.
3. Visit <http://localhost:8000> and try the changes in a browser.

Camera access is optional. When testing hand tracking, use `localhost` or an HTTPS deployment and choose **Start camera** yourself.

## Before sharing a change

- Run the unit tests with `node --test tests/*.test.mjs` and the browser tests with `npx playwright test`. The [README](README.md#run-the-tests) lists the one-time install steps.
- Check the experience on a desktop-sized and a narrow mobile viewport.
- For interaction changes, try pointer controls and, where available, camera hand tracking.
- For visual changes, include a screenshot or short description of what changed.
- Keep controls labeled, keyboard focus visible, and motion respectful of the reduced-motion preference.
- Keep the project build-free unless a change clearly needs a build tool, and document any new setup steps.
- Preserve the local-only camera experience. Do not add analytics or send camera frames off-device without clear disclosure and an explicit opt-in.
- Runtime libraries are pinned to public versions in `index.html`; explain dependency updates in the change description.

A focused change with a short explanation and the checks you tried makes review easier for everyone.
