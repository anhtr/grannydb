# ADR 0050 - The camera is a file input, not a viewfinder in the page

**Status:** accepted · 2026-11-10

## Context

Most photos will be taken with the phone the app is running on, at the moment a square is finished.
A web page has two ways to get a picture out of a camera, and they are different enough to be an
architectural choice and not a styling one.

## Options

**A viewfinder in the page** (`getUserMedia`). The page asks for the camera, shows the live video
in its own layout, and grabs a frame when a button is pressed. This is the only way to draw
*on top of* the live picture - an outline to fit the square into, so that the corners are known
before the photo is taken and no marking step is needed. What it costs:

- **A permission.** The browser asks, once per origin, whether this site may use the camera. The
  origin is `anhtr.github.io`, shared with every other project page under it, so the grant would be
  shared too.
- **A secure context.** `getUserMedia` does not exist on plain `http`, which is how the dev server
  is reached from a phone on the same network.
- **A worse picture.** A video frame is the camera's preview stream: lower resolution than a
  still, and without the phone's own exposure bracketing, focus and noise handling. The API that
  asks for a real still (`ImageCapture`) is not in every browser.
- **A good deal of state.** Start the stream, stop it on every way out of the screen or the
  indicator light stays on, cope with the camera being in use, with rotation, with the tab going to
  the background.

**A file input with `capture`.** `<input type="file" accept="image/*" capture="environment">` asks
the phone to open its own camera app and hand back what it takes. The page gets a file, exactly as
if one had been uploaded.

**A file input without `capture`, and nothing else.** On iOS the system's chooser already offers
"Take Photo" beside the library. On Android what it offers depends on the browser and the version,
and may be a file manager.

## Decision

Two file inputs, in [`PhotoInput.tsx`](../../src/ui/photo/PhotoInput.tsx): **Take photo** has
`capture="environment"` (the back camera), **Choose photo** does not. Both lead to the same place -
`decodeImage`, then the editor - so there is one path through the code and the camera is only a
different way of producing a file.

"Take photo" is shown only where `(any-pointer: coarse)` matches. `capture` is a hint that desktop
browsers ignore, so there the button would open the same file chooser as the one next to it.

## Consequences

- **The corners are marked after the photo, by hand, every time.** That is the price of having no
  live outline, and it is why the editor exists and is not optional. In return the photo can be
  taken at whatever angle avoids the phone's own shadow, which an outline to fit would not allow.
- **The phone's camera app does the photography**: full resolution, its own focus and exposure, the
  flash, the volume-button shutter. None of that is code here.
- **No permission, no prompt.** Pressing the shutter in the camera app is the consent. The page
  never holds camera access, on an origin that also holds a token.
- **It works on `http` and in the installed app**, with no difference between them.
- **More taps.** Open the camera, take the picture, confirm it in the camera app, mark the corners,
  confirm again. A viewfinder would be two.
- **Camera originals are large** - twelve megapixels and several megabytes. Nothing is stored at
  that size: `decodeImage` scales to 2048 pixels on the long edge, turning the picture upright from
  its EXIF orientation as it does, and the stored JPEG is about 100 KB.
- **The page can be thrown away while the camera is open.** On a phone short of memory the browser
  may discard the tab behind the camera app, and coming back reloads it. Synced data and the queue
  survive, as they survive any reload; whatever was typed into the open form and not saved does
  not. Saving the record's other fields before adding its photo avoids it.
- **Guessing "is this a phone" from the pointer is a guess.** A laptop with a touchscreen is shown
  a "Take photo" button that opens a file chooser. The cost of being wrong is one redundant button,
  which is why this is a media query and not a sniff of the user agent.
- **The viewfinder is not ruled out, only not built.** It would be a third way of producing a
  canvas for the same editor, and the outline it draws would become the editor's starting corners.
