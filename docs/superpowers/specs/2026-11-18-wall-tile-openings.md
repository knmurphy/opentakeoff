# Wall Tile — Openings (M11a): How It Works

**Date:** 2026-11-18 · **Branch:** `feat/tile-patterning`
**Status:** DESIGN — decisions D1–D4 settled (Kevin, 2026-11-18). Not built yet; the build plan
is `docs/superpowers/plans/2026-09-29-wall-tile-m11.md` (M11a, Tasks 1–10).
**Extends:** `docs/superpowers/specs/2026-08-29-wall-tile-patterning-design.md` (v2.2). Lifts its
"hole-free only" boundary (§3.4, §11.9).
**Grounding:** `docs/superpowers/research/2026-09-29-wall-tile-openings-conventions.md`.

---

## 1. In one paragraph

Today a wall tile run is tiled as one solid rectangle, so a wall with a door or window orders
tile for the hole. With M11a you add the wall's **doors, windows and niches** to the run. Each
opening becomes a real hole in the tiled strip. Tiles that fall wholly inside it are not bought,
and tiles it crosses become cuts. A window or niche with depth also adds its **returns** (the
jambs, head and sill that wrap into the opening) as extra tiled area. Finished opening edges get
counted **trim**. The elevation shows each opening where it sits. The measured wall area
(`wall_sf`) stays the gross `length × height`, and the net tile figures are reported beside it.

---

## 2. Decisions (settled 2026-11-18)

| # | Decision | What it means in use |
|---|---|---|
| D1 | `wall_sf` stays **gross** | The takeoff's wall total is unchanged by openings, so a paint or FRP condition on the same wall reads the same as before. Tile reports add `gross_sf`, `openings_sf`, `returns_sf` and `net_sf`. |
| D2 | **No size threshold**, a per-opening "tile through" switch instead | Every opening you enter is deducted by default. Turn **Deduct** off for one you want tiled through and cut on site (a small access panel, say). No hidden "under 10 SF doesn't count" rule; that figure exists only on calculator sites, not in any standard. |
| D3 | **Enter openings in a form** in the Tile panel | Pick the wall, then type its position and size. Drawing an opening on the elevation sheet comes later (the sheet is a snapshot you regenerate). |
| D4 | **Wall-balanced layout by default**, "Center on this opening" as an option | The layout keeps balancing the wall ends, as shipped. Choose one opening to center on when the cuts around it matter more than the cuts at the wall ends. |

---

## 3. What you enter

Select a wall tile run, open **Openings** in the Tile panel, and add one per door, window or
niche:

| Field | Meaning | Default |
|---|---|---|
| Kind | Door, window or niche | — |
| Wall | Which wall of the run (1 = first traced segment, as on the elevation) | 1 |
| Offset | From that wall's start corner to the opening's near edge, along the wall | — |
| Sill | Bottom of the opening above the floor line | Door 0; window/niche required |
| Width × Height | Rough opening size | — |
| Depth | How deep the tiled returns go (jambs, head, sill). 0 = no returns | Door 0; window 0; niche 3½" |
| Edge | **Cased**: tile stops at casing or frame, no trim. **Finished**: the arris gets trim | Door cased; window finished if it has depth, else cased; niche finished |
| Sill finish | Window/niche sill in **tile**, or a separate **stone** piece | Tile |
| Prefab | Niche is a prefab insert (counted each) | Off |
| Deduct | Off = tile through, cut on site (D2) | On |

Positions are tied to the wall you pick, not to the whole run, so moving a different corner
does not slide the opening. The form refuses an opening that crosses a corner, runs past the
wall's ends or top, or overlaps another opening, and says why. It never quietly clips one.

**Pipes, valves and outlets are not openings.** Tile is fitted around them and the escutcheon
or cover plate hides the cut, so nothing is deducted. They arrive with wet-area work (M11c) as a
count for pipe and valve seals.

**`cut_out` is not the tool for a door on a tile wall.** `cut_out` on a wall run removes the
wall's **full height** over the stretch it covers. That is right for a cased opening that goes
floor to ceiling. For a door with tile above it, or any window, use an opening.

---

## 4. What it computes

### 4.1 The hole

Each deducted opening is a rectangle in the wall's unwrapped strip (u along the run, v up from
the floor line). The tile engine already handles holes, so the counts follow from geometry:

- a tile **wholly inside** the opening is a hole and is not bought;
- a tile the opening **crosses** is a cut (an L-cut at an opening corner), and is bought;
- every other tile is unchanged.

Offcuts are not reused on walls (conservative, as for Slice A), so each cut uses one tile. The
wall overage (default 10%) applies to the net count.

### 4.2 Returns and niche interiors (added area)

A window or door with **Depth** adds four faces: two jambs (`depth × height`), the head
(`width × depth`) and the sill (`width × depth`). A stone sill drops the sill face and adds one
stone piece instead. A door never gets a sill face. A niche adds its back (`width × height`)
plus the same four faces.

Each face is tiled as its own small strip with the run's tile and pattern, with no layout
balancing; on faces this narrow nearly every piece is a cut anyway. Faces are counted with the
wall but are not drawn on the elevation, which looks straight at the wall. They are listed
under it instead.

### 4.3 Trim at the opening edge

Only **Finished** edges get trim. A door's bottom edge is the floor and never does. An opening
that is tiled through (Deduct off) gets none.

| Run's edge finish | What the opening edge adds |
|---|---|
| Profile (default) | Profile LF = the finished perimeter, plus 4 corner pieces per opening |
| Bullnose | Bullnose pieces along the edge. Each one replaces the field cut in that slot; it is never counted twice |
| Miter | Miter labor LF = the finished perimeter |

### 4.4 Layout origin

- **Default (D4):** the run is balanced on its ends exactly as before. Cuts at an opening's
  jambs do not move the layout.
- **Center on this opening:** the layout shifts so the cuts on both sides of the opening match.
  It tries a joint on the opening's centerline and a tile center on it, and keeps whichever
  leaves the larger jamb cuts. A joint landing exactly on a jamb counts as best (no cut there).
  Height is never balanced; the floor datum stays pinned (design spec §4.4).
- Any jamb or head cut under half a tile is **flagged**, not auto-fixed, following ANSI A108.02
  §4.3 ("usually, no cuts smaller than half size"), the same rule as the end-cut flag.

### 4.5 What the report shows

Per tile wall condition, beside the existing counts:

- `gross_sf` = run length × height (equals `wall_sf`)
- `openings_sf` = sum of deducted opening areas
- `returns_sf` = sum of return and niche faces
- `net_sf` = `gross_sf − openings_sf + returns_sf`, the area actually tiled
- trim lines: `wall_opening_edge` (LF or pieces by finish), `wall_opening_corner` (each),
  `wall_sill_stone` (each, with size), `wall_niche_prefab` (each, with size)

The check that the tiling matches the measurement becomes: the tiled extent equals `net_sf`
exactly, and the bought tile face area sits within the existing grout tolerance of it.

---

## 5. Worked examples

These are hand-worked from the rules above. Task 3's test (d) pins the first one against the
engine; if the engine disagrees, the test decides and this section is corrected.

**Setup:** 12 ft × 8 ft straight wall, 12×12 tile, zero joint (so the figures read in whole
tiles).

### A. A door, default layout

Door 3 ft × 7 ft, offset 4 ft 6 in, sill 0, cased.

- The wall is a whole number of tiles long, so the balanced layout puts joints on every foot:
  12 columns × 8 rows = **96 slots**.
- The door spans 4.5–7.5 ft. Columns 5–6 and 6–7 are wholly inside it for the 7 courses below
  its head: **14 holes**.
- Columns 4–5 and 7–8 are half covered for those 7 courses: **14 jamb cuts**, each 6 in wide.
  Exactly half a tile, so not flagged.
- The door head lands on a joint (7 ft), so the course above it is full.
- **Bought: 96 − 14 = 82 pieces** before overage. `gross_sf` 96, `openings_sf` 21, `net_sf` 75.
- Cased edge: no trim.

### B. The same door, "Center on this opening"

- A tile center on the door's centerline (6 ft) puts joints at 4.5 and 7.5 ft, exactly on the
  jambs, so there are no jamb cuts. (A joint on the centerline would leave 6 in jamb cuts.)
  The tile center wins.
- The wall ends now land mid-tile: half-tile cuts at both ends. 13 columns (11 full + 2 half)
  × 8 = **104 slots**.
- The door covers 3 whole columns × 7 courses: **21 holes**, no jamb cuts.
- **Bought: 104 − 21 = 83 pieces**: one more than A, in exchange for full tiles at the door.
  That trade-off is why centering is an option and not the default.

### C. A window with returns

Window 3 ft wide × 4 ft high, sill 3 ft, depth 4 in, finished edge, tile sill, profile edging.

- Hole: 12 SF.
- Returns: two jambs 4 × ⅓ = 2.67 SF, head 3 × ⅓ = 1 SF, sill 3 × ⅓ = 1 SF → **4.67 SF**.
- `net_sf` = 96 − 12 + 4.67 = **88.67 SF**.
- Trim: profile **14 LF** (4 + 4 + 3 + 3) and **4 corner pieces**.

### D. A niche

Niche 12 in wide × 24 in high, sill 4 ft, default depth 3½ in, finished, not prefab.

- Hole: 2 SF.
- Interior: back 2 SF + jambs 2 × (2 × 0.292) = 1.17 SF + head and sill 2 × (1 × 0.292) =
  0.58 SF → **3.75 SF** added.
- Net change to the wall: **+1.75 SF** of tile. A niche adds tile; it never saves any.
- Trim: profile **6 LF** around the face, 4 corner pieces.

---

## 6. On the elevation

Openings are drawn in place on the panel preview and the elevation sheet: an outlined rectangle
painted over the tile, labeled with its kind. The cut tiles around it stay visible at its edges.
Each opening sits on its own wall's panel and follows the same view-side mirror as the tiles,
so a window that is 2 ft from the left corner, seen facing the tile, is drawn 2 ft from the left
corner. The sheet has no gap at corners, so an opening's position measured on it is exact.
Return and niche faces are listed under the elevation with their areas.

Adding or moving an opening changes the sheet's content but not its size, so regenerating does
not trigger the "size changed" warning. Follow-up F1 (Slice C review) covers warning on that
kind of change too.

---

## 7. For agents (MCP)

- `edit_shape` gains `wall_openings` (the whole list, replaced on each edit), alongside the
  Slice A wall fields (`face_side`, `endpoint_exposed`, `wall_corner_overrides`), which MCP does
  not expose today. Undo restores the previous list.
- `export_takeoff` carries the openings; `export_report` carries the new SF columns and trim lines.
- The `cut_out` tool description says it removes a wall run's full height and points to
  `wall_openings` for doors and windows.

---

## 8. Not in M11a

- Drawing or dragging openings on the elevation sheet.
- Arched or other non-rectangular openings.
- An opening that wraps a corner.
- A different tile or border inside an opening's returns.
- Reading door and window positions from the plan.
- Pipe and valve penetrations, membrane and wet-area items (M11c).
- Base course, wainscot cap and bands (M11b).
