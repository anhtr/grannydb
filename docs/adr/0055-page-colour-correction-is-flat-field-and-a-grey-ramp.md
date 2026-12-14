# ADR 0055 - Colour correction on the photo page is a flat field and a grey ramp

**Status:** accepted · 2026-12-14 · extends [ADR 0051](0051-colour-correction-is-a-two-point-levels-fit.md)

## Context

[ADR 0051](0051-colour-correction-is-a-two-point-levels-fit.md) corrects colour from two dots the
person places by hand: one on something white, one on something black. The photo page
([ADR 0056](0056-the-photo-page-is-drawn-from-the-layout-the-app-reads.md)) puts known things in
every frame without anyone placing anything, and more of them: a ring of bare paper round the
square, a row of ten black-ink greys, and a row of colour patches.

The owner asked whether printed CMYK patches, with the paper as white, could closely recover the
true colour of a square. The goal, settled after, is narrower and more useful: **exact colour is not
needed, but squares in very similar yarns must not come out differently because one was photographed
under a lamp and the other by a window.** That is consistency between photos, not agreement with a
colour meter.

What can be computed depends on what is known about the patches. The app knows what was *sent* to
the printer. It does not know what came out: the ink, the paper and the printer's own colour
handling all move it, and published measurements put the difference between uncalibrated printers
at around 10 CIELAB units for the same file (Melgosa et al., 2007), several times the
just-noticeable difference.

## Options

**Use the CMYK patches as targets** (fit a 3 × 3 matrix, or a root-polynomial, that maps what each
patch read to what it should be). This is what colour-checker charts do, and with a measured chart
it gets photographs to within about 2 units (Varghese et al., 2014; Sakinah et al.). Here the
targets would be guesses: a matrix fitted to colours ten units out puts that error into every photo,
and on whichever hue the printer happens to get most wrong. Rejected *with unmeasured patches*. The
colour row is printed anyway, and nothing reads it yet: with the printout measured once (a shop with
a spectrophotometer, or one photo of the page beside a real colour chart) it becomes the data for
this option, as a later change.

**Match each photo to a reference photo of the same printout.** The first photo of the page fixes
what each patch looks like; every later one is corrected to agree. Consistency is exactly what the
owner asked for, and it needs no measurement. It also needs a reference stored somewhere and kept in
step with whichever printout is in use, and a matrix fitted to patches that differ only in lighting
is close to the grey-axis correction below anyway. Deferred, not rejected.

**Two points, as ADR 0051.** The paper is the white dot; the darkest grey is the black dot. Works,
and the photo page does better with the same inputs.

**Grey world, or the camera's own white balance.** Rejected in ADR 0051 for the same reasons.

**Flat field plus a grey ramp.** Chosen; below.

## Decision

[`core/image/pageShading.ts`](../../src/core/image/pageShading.ts), in linear light throughout.

1. **Flat field.** About 30 spots of bare paper are read, all round the placement window and beside
   both patch rows. A plane - brightness as a straight-line function of position on the page - is
   fitted to them per channel by least squares, the samples furthest off are dropped, and the plane
   fitted again. Dividing by the plane removes a lamp that is brighter at one end of the page, which
   a single white dot cannot: the dot only knows the light where it is. This is **flat-field
   correction**, which astronomers and microscopists do with a photo of a blank, evenly lit target;
   here the blank target is the margin of the page itself, in the same photo.
2. **Grey ramp.** The ten black-ink greys, after the flat field, give each channel a curve from the
   darkest patch to the paper. Each channel is mapped so that every grey lands where its own
   brightness says it should: the paper at ADR 0051's white (240), and the black patch at what
   black ink on office paper really reflects, about 4% of the paper (`INK_REFLECTANCE`, about 52
   out of 255). Ten points instead of two fit a camera's tone curve, which is not a straight line, and make
   every grey neutral on the way, not just the ends.
3. **Applied in the warp.** The page-to-photo mapping already tells the warp where each output pixel
   came from on the page, so it divides by the plane at that point and looks up the curve as it
   writes the pixel ([`shading.ts`](../../src/core/image/shading.ts)). Nothing is held but two small
   tables per channel.

What a black-ink grey is *meant* to be does not matter: the ramp only uses the order of the patches
and how bright each reads, and **the targets come from the photo**. That is why a printer's own
error does not leak in, and why the same printout must be used for every square: a second printer's
greys are a different ramp, and its squares will be consistent with each other but not with the
first set.

**It refuses**, rather than guess, when the paper is too bright to measure (glare or overexposure;
a clipped channel cannot be divided by), when too little paper shows, when the light falls off
across the page faster than a plane can describe, and when the greys cannot be read in order. A
refusal leaves the editor's ordinary two-dot correction available.

## Consequences

- **How close it gets.** In the tests, a square photographed under a warm lamp and under cool
  window light comes out within 3 levels of 255 in every channel, and a red square within 4 of what
  it was rendered as. In a simulation from the real printed page with blur and JPEG, the same red
  square under the two lights read [143, 42, 37] and [143, 43, 39]. That is the consistency the owner
  asked for. Absolute colour is as good as the printer and the camera allow and is not claimed:
  research on phone photos of colour charts lands between 2 and 5 CIELAB units *with* a measured
  chart (Sakai, 2013; Meng et al., 2024), and this page is not measured.
- **What it cannot fix.** Light of a very different spectrum (some LED and fluorescent lamps) can
  make two yarns that match under daylight differ under the lamp, or the reverse - metamerism - and
  no correction from greys undoes that. A yarn that throws a strong colour onto the paper around it
  tints the flat field slightly; the samples furthest from the plane are dropped for this reason.
  Glare on the square itself is not seen at all.
- **Every reading looks for its patch.** The first real photo came out far too dark: the sheet was
  lying on a bed, the flat-page fit put the grey row a tenth of an inch off, and the black patch was
  read half on the paper beside it. Its reading came out far too light, so every colour
  darker than that was sent to black. Each paper and patch reading now moves, within the patch's own
  margin, to the most even spot near where the fit puts it - the middle of the patch - and reads a
  smaller disc there (`samplePage`, `PATCH_SEARCH`). A test shifts the fit by up to 0.14 inch and
  expects the same colours. The general lesson is the one behind **robust estimation**: a
  measurement that one modelling error can move a long way should be found, not assumed.
- **The greys must be black ink.** They are drawn as K-only (`0 0 0 k`). A printer that builds greys
  from colour inks gives a ramp with its own tint, which this removes as if it were the light's. The
  printed instructions ask for actual size, plain white paper, and the printer's colour adjustment
  off where it offers one.
- **On by default on the page.** There, the correction is on unless the person unticks it,
  because the page exists to make it possible. Off the page, `Prefs.correctColours` decides, as
  before.
- **Black ink is a dark grey, not black.** The first version sent the black patch to ADR 0051's
  black (32), as a two-dot correction does with a dot it cannot know the true darkness of. But
  solid black on plain office paper reflects 3 to 5% of what the paper does (an optical density of
  1.3 to 1.5), which lands between 44 and 58. Sending it to 32 made every photo more contrasty than the page
  looks. The black patch now goes to 4% of the paper. That is still a fixed target, not the
  photo's own reading, on purpose: the reading includes haze, which differs from photo to photo,
  and a fixed target is what keeps two photos of the same yarn alike. If the owner's printer lays
  a lighter or darker black, every photo's darks are off by the same small amount.

## References

- Melgosa et al., 2007, colour of the basic elements of printing:
  https://scispace.com/papers/caracterizacion-del-color-en-los-elementos-basicos-de-xes7an13fi
- Sakai, 2013, colour measurement with digital cameras:
  https://scispace.com/papers/accuracy-of-color-measurement-by-using-digital-cameras-and-h8ifrhp48v
- Varghese et al., 2014, colorimetric calibration of HDR images:
  https://scispace.com/papers/colorimetric-calibration-of-high-dynamic-range-images-with-a-3bbhd35c5q
- Meng et al., 2024, smartphone colorimetric detection:
  https://scispace.com/papers/smartphone-based-colorimetric-detection-platform-using-color-1w4lfm64gi
- Sakinah et al., colour correction with an artificial colour board:
  https://scispace.com/papers/color-correction-technique-using-an-artificial-color-board-suvqv76oroai
- Fyfe et al., 2025, RGB colour correction in smartphones:
  https://scispace.com/papers/rgb-color-correction-and-gamut-limitations-in-smartphone-z9dozd3u4feb
