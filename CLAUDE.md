# AC Track Builder — notes for Claude

A desktop app for roughing out Assetto Corsa tracks: trace a circuit, set width, camber and
elevation, add pit lane, kerbs, barriers, scenery and trees, then export a track folder the game
loads (`.kn5` written directly) and a `.glb` for Blender. Projects are `.actrack` files (JSON).

`README.md` is the user's manual and the record of what has and has not been tested. This file is
for working on the code. Read both before a large change.

## Keep this file current

Update this file in the same piece of work as the change that makes it out of date:

- a new or renamed source file, tool or test helper → *Structure*;
- a new step that every feature needs, or a changed way of testing or building → *Adding a
  feature* / *Testing*;
- a bug that took real effort to find, or a trap in the machine, the game or the tools →
  *Pitfalls*, with the cause and the fix, not just the symptom;
- a format version bump, a new surface key, a new limit → the matching line here.

Keep it short: facts that cannot be read off the code quickly. Delete entries that stop being
true. The automated test count and format version below must match `README.md`.

## The machine and the rules of the house

- Windows 11, **no Node.js and no Python**. Only Windows PowerShell 5.1 and Git Bash (perl, sed).
  No npm, no bundler: the app is plain ES modules.
- A git repository since 12 December 2026: branch `main`, `origin` is
  `https://github.com/sam-higton/ac-track-builder.git`. `dist/`, `.cache/` and `*.lnk` are ignored.
  Commit or push only when the user asks. There is no `gh`; git pushes through the saved Windows
  sign-in (set `GIT_TERMINAL_PROMPT=0` and `GCM_INTERACTIVE=never` so a failed sign-in errors
  instead of waiting on a window).
- Assetto Corsa is at `C:\Program Files (x86)\Steam\steamapps\common\assettocorsa`, with Content
  Manager and Custom Shaders Patch (CSP 0.2.11). Blender is not installed.
- **Only write into the game folder at `content\tracks\tb_test_circuit`** (the app's own test
  track; it holds the app's marker file `ac-track-builder.json`). Kunos' files, other tracks, the
  user's exported tracks, CSP's `cache\` and the game's logs are read-only.
- The user's own `.actrack` files are read-only unless they ask otherwise.
- **Never stop a copy of the app the user started.** Check for one before building
  (`Get-Process | Where-Object { $_.ProcessName -like '*Track Builder*' }`).
- Nothing here can be driven in the game. Say plainly in the closing message, and in the README's
  *What has and has not been tested*, what only the user can confirm.

## Structure

```
index.html, css/app.css     the page: toolbar, views, side panel, profile strip
js/app.js                   the shell: tools, selection, undo, panel wiring, actions
js/model.js                 project schema, defaults, normalize (load/migrate), layouts
js/spline.js                path through the nodes, arc length, projectToPath, sampleAt
js/track.js                 deriveTrack(project) -> D: per-sample arrays (Y, W, half, camber,
                            cosB/sinB/tanB), pit lane, start
js/build.js                 buildScene(project, D) -> { meshes, dummies, overlay, warnings, info }
js/road.js                  road, rubber, edge lines, kerbs (computeKerbs/buildKerbs), start and
                            grid, pit lane, verges, armco
js/kerbs.js, kerbs2d.js     kinds and shapes of kerb, kerbs kept by hand; editing them in 2D
js/line.js, line2d.js       racing line, speed model, rubber amount; the Racing line tool
js/trees.js, scenery.js     scattering trees in an area; scenery items, buildings, planting
js/areas.js, barriers.js, roads.js   painted ground, barriers, service roads and other layouts
js/field.js, ground.js, terrain.js   distance to paving, ground height, terrain mesh
js/textures.js              MATERIALS and every procedural texture; GROUND_STYLES (kinds of ground)
js/flora.js                 the Western Australian trees: their shapes and the picture of them
js/editor2d.js, objects2d.js, draw2d.js, profile.js, view3d.js   the views
js/export/                  kn5.js, dds.js, ai.js, glb.js, acfolder.js (the track folder's files)
js/io.js, geo.js, zip.js, car.js, mesh.js, sample.js
electron/main.js, preload.js   the desktop shell: files, dialogs, export to a folder, close prompt
tests/tests.html, tests.js  in-browser checks (48 at present)
tools/serve.ps1             static server for the browser build and the tests (port 8765)
tools/kn5-dump.ps1, ai-dump.ps1   independent readers of what the exporter writes (-Check)
tools/cdp.ps1               run JavaScript in, or screenshot, the desktop app over a debug port
build.ps1                   assembles dist\AC Track Builder from prebuilt Electron (45.6.1)
```

How it hangs together:

- One scene feeds everything: the 3D preview, the `.kn5` and the `.glb` all come from
  `buildScene`. Fix geometry there, never in an exporter.
- Every change to the project goes through `app.edit(fn, { light })` (re-derives the track,
  schedules a scene build) and ends with `app.commit()` (one undo step). `light: true` is for
  mid-drag updates.
- The scene build is debounced. `app.scene.overlay` can lag the project by a moment; code that
  needs it current checks `app.sceneTimer` and calls `app.buildNow()`.
- Layouts: `project.layouts[]` each hold `track, start, pit, line, kerbs`. `project.track` etc.
  are non-enumerable accessors to the current layout (`LAYOUT_PARTS` in model.js). Use
  `layoutView(project, i)` to build another layout without switching. Everything else is shared.
- Selections exclude each other: `selection` (track nodes), `pitSel`, `objSel` (area, barrier,
  road, item), `multi` (several items), `kerbSel`, `pinSel`. A new kind of selection must be
  cleared by all the other `select…` methods, `restore`, `loadProject` and `setLayout`.
- Conventions: X right, Y up, Z down the screen, metres. Lateral offsets are positive to the
  **left** of travel; side `1` is left, `-1` right. Samples are about 1.5 m apart (`path.ds`).
- Mesh names decide physics in the game: `<digit><KEY>…`. The game's own keys in use are `ROAD`,
  `KERB`, `GRASS`, `SAND`, `WALL`; the app defines `PITLANE`, `RUNOFF`, `DIRT` and `PAINT` in
  `data\surfaces.ini` (`SURFACES` in acfolder.js). Anything else is visual only.
- Project format version is **7** (`VERSION` in model.js). A newer file is refused on load.
- Textures are painted the first time something asks for them (`getTexture`), and the 3D view
  uploads one when a scene first uses it (`View3D.texture`). Nothing may loop over
  `textureNames()` at start-up: the rarely used ones are big.
- The ground's look (`terrain.ground`) changes no mesh and no material: `scene.skin` maps the
  texture names `grass`, `tint`, `wear` to other pictures (`groundSkin`), and whoever turns a
  material into a picture goes through `texOf(scene, name)` (the 3D view, the kn5 and the glb).
  The tint and wear pictures have the same alpha for every ground, because `tintOverlay` cuts its
  mesh by the plain `tint` picture's alpha.
- Trees are in two pictures, each with a material and a mesh builder of the same name
  (`TREE_ATLASES`: `tree`, `treeAu`). A kind's `TREE_SHAPES` entry says which (`atlas`), how much
  of its square is empty above it (`top`) and what a car hits (`solid`). `treeCell` returns the
  atlas with the UVs. A new picture of trees also needs its name in `ddsOf` (acfolder.js), or it
  is stored uncompressed.

## Adding a feature

1. **Model** (`model.js`): default in `newProject`/`newLayout`, and a line in `normalize` /
   `normLayout` that clamps it and gives older files a sensible value. If an older copy of the
   app would silently lose the new data, bump `VERSION` and add a line to the comment beside it.
2. **Geometry**: a generator returning meshes, called from `build.js`. New surfaces need a
   material in `MATERIALS` and a texture generator in `textures.js`; a new physics surface needs a
   `SURFACES` entry; anything that should keep 3D grass off goes in `extConfig`.
3. **Editor**: toolbar button in `index.html`, `TOOL_HINTS`, `KIND_LABELS` (the option chips), the
   key in `onKey`, mouse handling hooked into `editor2d.js` (`down`/`move`/`up`/`updateCursor`/
   `draw`). Panel inputs are declarative: `data-path="extras.x"` for project settings,
   `data-node` for the selected nodes, `data-obj` for the selected object (shown and filled in
   `refreshUi`, applied in `onObjectPanel`), `data-options` for select lists.
4. **Tests** in `tests/tests.js`: the saved form and its limits, geometry invariants
   (`checkMeshes`, `checkEdgesMeet`), and what goes into the export.
5. **Mouse test** in the browser build, with real clicks and drags, including undo.
6. **README**: the feature's section, the keys table, limits, format version, the test count,
   and both halves of *What has and has not been tested*.
7. **Built app** and an export check (below).

## Testing

Start the server in the background and stop it by its task id when done:

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\serve.ps1
```

- **Automated**: open `http://localhost:8765/tests/tests.html?r=<new number>` in the Browser pane.
  Poll `window.__results.done`, then read `#out`; the last line is `all N passed` or
  `X failed, Y passed`. A run takes over a minute: poll in calls of under 45 s.
- **The app**: `http://localhost:8765/index.html?r=<n>`. `window.app` is the shell
  (`app.project`, `app.D`, `app.scene`, `app.editor`, `app.view3d`, `app.action('example')`,
  `app.setTool`, `app.setView`, `app.buildNow()`). `app.editor.toScreen(x, z)` gives canvas
  pixels; `app.editor.view` is `{ x, z, zoom }` with x, z the **centre** of the view.
- **Clicking by coordinate**: with the viewport emulated at 1400×900 the click frame is 800×515,
  so `screenX = (canvasRect.left + sx) * 800 / innerWidth`. Take a screenshot after each
  navigation. Reset the viewport (`preset: desktop`) when finished.
- **Desktop app**: build, or copy the source into the build (next section), then start a second
  instance of your own with its own profile and a debug port, and drive it with `tools\cdp.ps1`:

  ```powershell
  Start-Process '.\dist\AC Track Builder\AC Track Builder.exe' -ArgumentList '--remote-debugging-port=9333', '--user-data-dir="<scratchpad>\tb-userdata"' -PassThru
  ```

  Export the test track to `tb_test_circuit`, then run `tools\kn5-dump.ps1 <file.kn5> -Check` on
  every model and `tools\ai-dump.ps1 <file.ai> -Check` on every AI file. Close only that instance.

## Building

`build.ps1` rebuilds `dist\AC Track Builder` and **refuses, changing nothing, while a copy of the
app is open**. When the user has it open, copy the source over the built files instead and tell
them to restart:

| Source | In `dist\AC Track Builder\resources\app` |
| --- | --- |
| `index.html`, `css\`, `js\` | the same paths |
| `electron\main.js`, `electron\preload.js` | `main.js`, `preload.js` at the app root |

Then compare every file (hashes or `cmp`) and copy `README.md` to `dist\AC Track Builder\`.

## Pitfalls

Game and export

- **CSP's stale mesh cache.** Custom Shaders Patch keeps each mesh's bounding box in
  `assettocorsa\cache\meshes_metadata` and does not notice a replaced model: after a re-export
  under the same name, stretches of road vanished as the camera turned. Fix: the model's file
  name carries a hash of its contents (`<slug>_<8 hex>.kn5`, `modelFile` in acfolder.js),
  `models.ini` points at it, and the desktop shell removes the models an earlier export left.
  Never go back to a fixed model name.
- A save and reload rounds numbers, so the model's hash changes once after reopening a project.
  The same project in memory exports identically every time.
- `.kn5` limits: 16-bit indices (at most 65,535 vertices a mesh, so long ribbons are chunked),
  only dummy nodes have children, alpha-blended meshes go after every solid one (nothing sorts
  them later).
- `extension\ext_config.ini` and the marker are shared by all layouts; a material named there may
  exist in only one layout's model. `kn5-dump.ps1 -Check` allows for that.
- Tree texture: stored as DXT5 with mips whose alpha is rescaled to keep the same share of solid
  texels (`keepCoverage` in dds.js); without that, distant trees thin to nothing. The scaling has
  to be able to go down as well as up.
- Layout folder names: strip combining accents after `normalize('NFKD')`, or "Côte" becomes
  `co_te`.

Geometry

- `PavedField.query` only sees about one cell (24 m): beyond that it returns null and
  `ground.probe(x, z).e` is `Infinity`. For anything that needs the distance to the track further
  out (thinning woods), build a coarser field (`pavingDistance` in build.js).
- Snap a range of arc length to samples with `Math.round`, not `ceil`/`floor`: positions saved to
  the centimetre and projected back land a hair either side of a sample, and the range shifts by
  one.
- Per-sample kind arrays (`TL`/`TR` for kerbs) default to 0, which is a real kind: always test
  the width as well.
- A kerb, barrier or wood must stay put when the track changes elsewhere: store places in the
  world and project them onto the path, not distances round the lap.

Editor

- A double-click that finishes a drawing also reaches the Select tool's double-click handler
  after the tool switches, adding a stray point: `finishDraft` stamps `ed.finishedAt` and `dbl`
  ignores the next 600 ms.
- Track nodes win clicks over anything near them. At whole-track zoom a node's hit circle covers
  the road edge, so test kerbs and edge handles zoomed in.
- `requestAnimationFrame` does not fire while the window or the Browser pane is hidden. Do not
  hang logic on it; `requestUi` only repaints the panel.
- The 3D bar must wrap (`#bar3d` is `flex-wrap`): in Split view at 1400 px it has under 560 px.
- Objects pushed straight into `app.project` from a test script skip `normalize`: give them
  every field, or defaults such as `edge !== false` decide.

Testing

- A syntax error in `tests.js` leaves the page at "running…" for ever: read the console.
- Console errors marked "from an earlier page load" are stale. Use a fresh `?r=` each time.
- `minFaceUp` in the tests returns `{ min, tris }`, not a number.
- Compare floats with a tolerance (`1 - 0.85` is not `0.15`).
- Keep a comparison tree for tree under `MAX_TREES` (30,000), or the even wood is thinned too
  and the numbers mean nothing.
- A drawing of a tree that stops short of the top of its part of the picture makes that kind
  shorter than its `tall` says. The first drawing of each Australian kind is made to reach the
  top, and the tree test measures it; a new kind's painter has to do the same.
- To look at a texture, put a throwaway page in `tests\` that imports `getTexture` and draws it
  on a canvas, open it through the server, and delete it afterwards.
- Closing the desktop test instance with `window.host.closeWindow()` works only when nothing is
  unsaved; otherwise the native "save changes?" prompt blocks it. Then stop **your own** process
  by the pid `Start-Process -PassThru` gave you, after checking its path is the build's.
- `sed -i` and scripted replacements need the file re-read before the Edit tool will touch it.
