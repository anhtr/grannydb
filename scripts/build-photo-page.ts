/**
 * Writes the printable photo page, `public/photo-page.pdf`, from the page's one description in
 * `src/core/image/page.ts` - the same numbers the app looks for in a photo, so the paper and the
 * code that reads it cannot drift apart.
 *
 * Run by hand (`npm run build-photo-page`) with the output committed, like the icons: the page
 * changes when its layout does, which is rarely, and a new layout comes with new marker codes.
 *
 * The PDF is written directly rather than through a library. What is on the page is filled
 * rectangles, one outline and a few lines of text in a font every PDF reader already has
 * (Helvetica is one of the fourteen standard fonts, so nothing is embedded); a PDF of that is a few
 * hundred lines of plain text with a table of byte offsets at the end. Every colour is given as
 * CMYK ink (`k`), so the grey row and the markers ask for black ink alone - which is what the
 * colour correction assumes - rather than an RGB grey a printer may build from three colour inks.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MARKER_CELL,
  MARKER_CELLS,
  MARKERS,
  PAGE_HEIGHT,
  PAGE_VERSION,
  PAGE_WIDTH,
  PATCH_SIZE,
  PATCHES,
  WINDOW,
} from '../src/core/image/page'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = process.argv[2] ?? join(repoRoot, 'public', 'photo-page.pdf')

/** Inches to points, with y flipped: PDF measures up from the bottom of the sheet. */
const pt = (inches: number) => +(inches * 72).toFixed(3)
const ptY = (inches: number) => +((PAGE_HEIGHT - inches) * 72).toFixed(3)

/** A rectangle path from the page's top-left-based inches. */
const rect = (x: number, y: number, w: number, h: number) => `${pt(x)} ${ptY(y + h)} ${pt(w)} ${pt(h)} re`

const ink = ([c, m, y, k]: readonly number[]) => `${c} ${m} ${y} ${k} k`

const ops: string[] = []

// Markers. Every black cell of a marker is one subpath of a single path, filled once: drawn as
// separate rectangles, cells that touch can show a hairline seam where the renderer anti-aliases
// each edge, and a seam is a white line through a black border.
for (const marker of MARKERS) {
  const cells: string[] = []
  for (let row = 0; row < MARKER_CELLS; row++) {
    for (let col = 0; col < MARKER_CELLS; col++) {
      const border = row === 0 || col === 0 || row === MARKER_CELLS - 1 || col === MARKER_CELLS - 1
      if (border || marker.code[row - 1][col - 1] === '1') {
        cells.push(rect(marker.x + col * MARKER_CELL, marker.y + row * MARKER_CELL, MARKER_CELL, MARKER_CELL))
      }
    }
  }
  ops.push(ink([0, 0, 0, 1]), ...cells, 'f')
}

// The frame: a thin grey line, so it guides the square without being mistaken for yarn.
ops.push(`0 0 0 0.5 K 0.75 w ${rect(WINDOW.x, WINDOW.y, WINDOW.size, WINDOW.size)} S`)

for (const patch of PATCHES) {
  ops.push(ink(patch.cmyk), rect(patch.x - PATCH_SIZE / 2, patch.y - PATCH_SIZE / 2, PATCH_SIZE, PATCH_SIZE), 'f')
}

/** PDF strings are bytes in parentheses; these three are the only ones that need escaping. */
const escape = (text: string) => text.replace(/[\\()]/g, (c) => `\\${c}`)

function text(lines: readonly (readonly [string, number, boolean?])[], x: number, top: number): void {
  let y = top
  ops.push(ink([0, 0, 0, 1]))
  for (const [line, size, bold] of lines) {
    y += (size * 1.3) / 72
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${pt(x)} ${ptY(y)} Td (${escape(line)}) Tj ET`)
  }
}

// Between the markers, left-aligned from just past the left-hand ones. The text stays out of the
// frame and away from the ring of paper round it, which the app reads as bare paper.
text(
  [
    ['grannydb photo page', 14, true],
    ['Print at actual size on plain white paper. If the printer asks,', 7.5],
    ['turn colour adjustment off. Lay the square inside the frame and', 7.5],
    ['photograph from above in even light, with all four corner', 7.5],
    ['markers and both rows of patches in the picture.', 7.5],
  ],
  2.05,
  0.72,
)
text(
  [
    ['Top row: black ink alone, 100% down to 10%. The app balances', 7.5],
    ['colours from it and the paper. Bottom row: printed for a later,', 7.5],
    ['calibrated correction, and not read yet.', 7.5],
    [`Layout ${PAGE_VERSION}, US Letter. Keep the sheet flat and clean, use the same`, 7.5],
    ['printout for every square, and reprint it if it gets marked or faded.', 7.5],
  ],
  2.05,
  9.3,
)

const content = ops.join('\n')

const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pt(PAGE_WIDTH)} ${pt(PAGE_HEIGHT)}] ` +
    '/Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>',
  `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  '<< /Title (grannydb photo page) /Creator (scripts/build-photo-page.ts) >>',
]

// The file is the objects in order, then a table of where each one starts, which is how a reader
// finds them without parsing from the top.
let pdf = '%PDF-1.4\n'
const offsets: number[] = []
objects.forEach((body, i) => {
  offsets.push(Buffer.byteLength(pdf, 'latin1'))
  pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
})
const xref = Buffer.byteLength(pdf, 'latin1')
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`

mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, pdf, 'latin1')
console.log(`Wrote ${out} (${Buffer.byteLength(pdf, 'latin1')} bytes)`)
