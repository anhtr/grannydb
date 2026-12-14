# ADR 0044 - Error boundaries around the screen and around the app

**Status:** accepted · 2026-12-14

## Context

In December the app opened to a blank page on a phone while the same build loaded normally in
desktop Chrome. Every deploy had passed, GitHub Pages was serving the right files, and nothing in
the page said what was wrong. That is how React 19 treats an error thrown while rendering: it
unmounts the whole root. The app had no error boundary anywhere, so any render error on any screen
looked the same: the background colour and nothing else.

Two things make that especially bad here. A phone has no console to read the error from. And the
edits that have not synced live only in that phone's storage, so the one way to rescue them,
Settings → Download backup ([06](../06-operations.md#backups)), disappears along with every other
screen.

## Options

**One boundary around the whole app.** Simplest, and it turns a blank page into a message. But it
replaces the nav too, so a crash on the Squares list still leaves no way to reach Settings, and the
only exit is a reload that will crash the same way. Not enough on its own.

**A global `window.onerror` handler that writes a message into the page.** Catches more than render
errors, but it runs after React has already removed the tree, has to draw outside React, and cannot
tell a fatal render error from a failed request that the app already handles. Rejected.

**A boundary per component.** Finer isolation than anyone needs: a list half-drawn is no more useful
than a clear message, and dozens of boundaries are dozens of fallbacks to keep honest. Rejected.

**One boundary around the screen, keyed by route, and one around the app.**

## Decision

`ErrorBoundary` ([`app/ErrorBoundary.tsx`](../../src/app/ErrorBoundary.tsx)) wraps `<Screen>` in
`App` with `key={path}`, so a crash is confined to the screen that crashed and moving to another
route mounts a fresh boundary. A second one, marked `whole`, wraps `<App>` in `main.tsx` for crashes
in the nav, the status bar or `App`'s own hooks. Both show the error's name and message, Reload,
and Download backup once data has loaded. The fallback reads the store once with `getState()` and
uses no hooks or shared components, so it does not depend on the parts of the app that may be broken.

## Consequences

- A render failure is now visible and has a message to report, on any device.
- Unsynced edits can be saved from the failure screen itself, and with a screen-level crash, from
  Settings too.
- A screen that throws on every render keeps throwing after Reload. The boundary reports a bug; it
  does not fix one.
- Errors outside rendering (event handlers, rejected promises) are not caught and still go to the
  console. None of them blanks the page, so that is acceptable.
