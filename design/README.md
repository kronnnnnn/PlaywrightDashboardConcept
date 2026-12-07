# Design: graphics gallery and logo concepts

Open the `.html` files in a browser. Each one has a `.png` beside it for a quick look on GitHub.

| File | What it is |
|---|---|
| `gallery.html` | The finished graphics set: the logo (mark, lockups, app icon, favicon), each system's car in every status, the locomotive per trigger, the caboose per verdict, the couplers, the points and whole trains. Light and dark, with Copy SVG on every drawing. Preview: `gallery.png` |
| `couplers.html` | The coupler drawings in each handoff state (held, waiting, broken, skipped, design), light and dark |
| `contact-sheet.html` | Every car in every status on one page, light and dark |
| `logo-concepts/` | The five rounds of logo exploration below, as reviewed |

The shipping SVGs are generated from code, not from these pages: `switchyard/src/graphics.ts`
draws everything, and `node tools/export-graphics.mjs` (after `npm run build`) writes them to
`switchyard/assets/graphics/light` and `dark`. To rebuild the gallery:
`node tools/gallery.mjs ../design/gallery.html`, run from `switchyard/`.

## The logo: how it was chosen

The brief was "too plain, but a good start". After round 2, the direction became **the cars
coming together**.

| Round | Concepts | Outcome |
|---|---|---|
| 1 `round-1.html` | A Yard ladder · B Track S · C Engine front · D Points, refined | A and D kept, B dropped |
| 2 `round-2.html` | A1-A3 ladder variants · D1-D3 points variants · A + D | Rejected: "these all look the same" |
| 3 `round-3.html` | Reimagined as two cars coming together: 1 Zipper merge · **2 The handshake** · 3 Isometric · 4 Merge line · **5 S of two cars** · 6 Fan | Refine 2 and 5 |
| 4 `round-4.html` | 2A-2C S-lock · 5A-5C two cars | "The old 2 was better": refine from round 3's 2 only |
| 5 `round-5.html` | 2 As before · **2.1 Balanced** · 2.2 Soft · 2.3 The link · 2.4 Jaws · 2.5 Heavy · 2.6 In a tile | **2.1 locked** |

**2.1, the locked mark:** two interlocking L shapes, one blue (the web system colour) and one
orange (the AWS colour). They meet like two cars coupling, with a purple bar (the accent) as the
coupling between them and a pin in each. Geometry is `MARK` in `switchyard/src/graphics.ts`. The
colours come from the palette, so a company theme recolours it.

`logo-concepts/scripts/` holds the script that drew each round (`node round-3.mjs` writes
`round-3.html` beside it). `couplers.mjs` reads `switchyard/dist`, so run `npm run build` in
`switchyard/` first.
