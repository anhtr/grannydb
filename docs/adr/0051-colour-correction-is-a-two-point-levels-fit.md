# ADR 0051 - Colour correction is a two-point levels fit, in linear light

**Status:** accepted · 2026-11-10

## Context

The squares are made from a fixed set of yarns, and telling them apart by colour is most of what a
photo is for. But a camera does not record the colour of a thing. It records the light that came
off it: the thing's colour multiplied by whatever lit it, then adjusted by the phone's own guess at
white balance and exposure. The same square photographed under a lamp in the evening and by a
window at noon comes out as two different colours, and over a year of squares that is exactly what
will happen.

The owner's answer is a printed card to photograph each square on, with a white dot and a black dot
on it. Something of known colour in every frame is a **reference standard**; the question is what
to compute from it.

## Options

**Nothing: trust the camera.** Automatic white balance is good, and it is at its worst on exactly
this subject - a frame filled with one saturated colour, which it reads as a colour cast and
"corrects". Rejected as the only answer, kept as the default: correction is off until asked for.

**Automatic, with no card** ("grey world": assume the picture averages to grey and scale each
channel until it does). Needs nothing in the frame. A red square on a brown table does not average
to grey, and this would turn it towards cyan. Rejected.

**White dot only.** Divide each channel by what the white dot read: the classic white balance. It
fixes the colour of the light and the exposure. It cannot fix an offset - glare off the table,
haze, a camera that lifts its blacks - because one known point fixes a scale and nothing else.
The card has a black dot; not using it would be leaving a measurement on the table.

**A full colour chart**, twenty-four patches, fitted with a 3×3 matrix. This is what colour-managed
photography does and it corrects what the two-dot method cannot: a camera that mixes channels,
seeing some green in a pure red. It also needs a chart that is printed accurately, which an office
printer does not do, and twenty-four markers to place. Rejected as out of proportion; the card
would become the project.

**Two dots, a straight line per channel.**

**And, for any of them: on the file's numbers, or in linear light.** The bytes in an image are
gamma-encoded - roughly the square root of the light - so that the steps are spent where eyes
notice them. Lighting multiplies *light*. A scale applied to the encoded bytes is a different, and
wrong, operation: it over-corrects mid-tones relative to highlights.

## Decision

[`core/image/levels.ts`](../../src/core/image/levels.ts). With correction ticked in the editor, two
markers are placed by hand on the white dot and the black dot. Each reads the mean of a small disc
of pixels, **in linear light**. For each channel, the two readings define the line that sends them
to two fixed targets:

```
out = blackTarget + (in − black) × (whiteTarget − blackTarget) / (white − black)
```

The white dot sets each channel's scale (the colour of the light, and exposure); the black dot sets
its offset. This is the **levels** adjustment of any photo editor with the eyedroppers placed on
known patches, and as a pattern it is **two-point calibration** - the same as checking a
thermometer in ice and in boiling water and drawing the line between.

- **Decode, correct, encode.** The line is computed and applied on linear values and the result
  encoded back, once per possible byte, into a 256-entry lookup table per channel. The warp applies
  the table as it writes each pixel, so correction costs no second pass.
- **The targets are 240 and 32, not 255 and 0.** Paper is not a perfect reflector and ink is not a
  hole. Aiming at the extremes would clip any yarn brighter than the paper.
- **It refuses rather than guesses.** If the white reading is at or above 250 in any channel it has
  clipped, and its true level is unknown. If the two readings are closer than a tenth of the range
  in any channel - both markers on the table, or the wrong way round - the line is mostly noise.
  Either way "Use photo" is disabled and the editor says which.
- **Whether it is on is remembered per device** (`Prefs.correctColours`), off by default. It is a
  habit - someone who uses the card uses it every time - not a fact about any one photo.

## Consequences

- **Consistent, not accurate.** Two squares photographed on the same card under different light
  come out the same, which is the goal. Neither is promised to match the yarn held up to the
  screen: a line per channel removes a tint, and cannot fix a camera or a printer that confuses
  one colour with another. The exact targets matter less than their being the same for every photo.
- **A different card gives a different result.** The targets assume the card's white and black are
  about what an ordinary print is. Change paper or printer part-way through and the later squares
  shift together. The app does not supply the card or check it.
- **The dots have to be lit as the square is.** A shadow across the white dot and not the square
  makes the whole picture too bright. Nothing can detect that.
- **"Linear light" is an approximation here.** The decode assumes the file is plain sRGB. A phone's
  picture has already been through its own tone curve and local contrast, which no formula
  inverts. Correcting in linear is still closer to right than not, and the tests pin it against a
  synthetic tint, where the true colours come back to within a few levels of rounding.
- **The correction is baked in.** The stored JPEG is the corrected picture; the original is not
  kept ([ADR 0045](0045-photos-are-files-in-the-repo.md) is about how little is stored). A photo
  corrected badly is fixed by taking it again.
- **Stretching eight bits shows.** A dim photo corrected to full range has fewer distinct levels
  than a well-exposed one, and its noise is scaled up with it. The minimum gap between the dots
  limits how far this can go.
- **The markers are placed by hand**, two more things to drag. Finding the dots automatically was
  not attempted: it is a detection problem with its own ways of being confidently wrong, and the
  loupe shows the sampled disc to scale so that placing it by hand is exact.
- **Photos without the card are unaffected.** Off is the default, the markers are not shown, and
  the warp runs with no table.
