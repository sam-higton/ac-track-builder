# AC Track Builder

Rough out an Assetto Corsa circuit in a few minutes: trace it over a reference image, set width,
camber and elevation, add a start line and pit lane, and export a track folder the game loads
directly, plus a `.glb` of the same model for further work in Blender.

It is a first-pass tool. The result is a drivable, correctly scaled track with generated textures
(asphalt with rubber on the racing line, layered grass, armco barriers), meant to be tested in the
game early and dressed up later.

## Run it

Double-click **AC Track Builder.lnk** in this folder (or `dist\AC Track Builder\AC Track Builder.exe`).

To rebuild after changing the code:

```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

No Node.js is needed. The build unpacks the official prebuilt Electron (version 45.6.1, reused from
`..\tyov-companion\.cache` if it is there, otherwise downloaded once and checksum-verified) and
copies the app into it. Close the app first: the build replaces the folder the app runs from, and
refuses, changing nothing, while a copy of the app is open.

## Making a track

1. **Reference** (optional). Either a **satellite map** of the real place, already to scale (see
   *Satellite map and real heights* below), or your own picture: drop a map or aerial photo onto
   the editor, paste one with Ctrl+V, or use *Reference image and map › Load image*, then
   *Calibrate scale*: click two points a known distance apart and type the real distance. Opacity,
   rotation and lock are in the same panel.
2. **Draw.** With the *Draw* tool, click round the lap in the direction of travel. Click the ringed
   first node (or press Enter) to close the loop. The road is a smooth curve through the nodes.
3. **Shape.** With *Select*, drag nodes; double-click the road to add one; Delete removes the
   selection. Each node has a **width**, **camber** and **elevation** (panel on the right, or drag
   the dots in the strip at the bottom); values blend smoothly from node to node. Positive camber
   lifts the left edge as you drive.
   - **Width handles.** Zoomed in, every node shows a small bar on each edge of the road. Drag one
     in or out to set the width there; the other edge follows, because the road is always centred
     on the line you drew. With several nodes selected, dragging a handle of one widens them all by
     the same amount.
   - **Selecting several nodes.** Ctrl-click adds a node to the selection, or takes it out again.
     Shift-click selects every node from the one picked last up to the one clicked; on a closed
     track that is the shorter way round, through the start line if need be. Ctrl+Shift-click adds
     such a run to what is already selected. Dragging a box selects what is inside it (hold Ctrl
     or Shift to add). Clicking one of several selected nodes without dragging keeps just that one.
     The same clicks work on the dots in the strip at the bottom, where Shift takes the dots in
     between as they are laid out there.
   - **The strip at the bottom** can be made taller or shorter: drag its top edge (double-click
     the edge to put it back). The height is remembered.
   - **Zooming the strip.** Turn the mouse wheel over it to zoom in along the lap, around the
     pointer, down to 20 m of track across the window; the − and + buttons at its right do the
     same. Ctrl + wheel zooms the height axis (up to 40 times, separately for elevation, camber
     and width). When zoomed in, drag the background to move about, use Shift + wheel, or drag
     the bar along the bottom edge. *Whole lap* puts it all back. Picking a node in the track
     editor scrolls a zoomed strip to it. Dragging a dot in a zoomed strip moves it by smaller
     amounts for the same hand movement, which is the way to make fine changes.
4. **Start line.** *Start line* tool, then click the track. Grid size and spacing are in the panel.
5. **Pit lane.** *Pit lane* tool: click where it leaves the track, then where it rejoins. Drag the
   diamond nodes to reshape it; side, width and number of boxes are in the panel. A row of garages
   is built behind the boxes, one bay per box (see *Pit lane, garages and the speed limit* below).
6. **Runoff, trees, service roads, barriers and scenery** (all optional; see *Runoff, barriers
   and scenery* below): paint tarmac runoff and gravel traps and mark out areas of trees with
   *Area*, draw service roads with *Road* and extra barriers with *Barrier*, and place buildings,
   grandstands, gantries, cranes and the rest with *Scenery*.
7. **The racing line** (optional; see *Racing line and AI* below): the *Racing line* tool shows
   the line cars are expected to take and lets you drag it. It is exported as the AI line.
8. **Check the scale.** The reference car (GT, formula, hatchback or kart) can be dragged anywhere;
   it lines up with the road when placed on it. The *Measure* tool and the scale bar help too.
9. **Look at it in 3D.** *Split* or *3D* view; *Drive* flies a driver's-eye camera round the lap,
   on the racing line (or down the middle of the road: the choice is beside the speed). The speed
   can be fixed, or *As a car would*: slow into the corners and flat out down the straights.
10. **More layouts** (optional; see *Layouts* below): a second way round the same circuit, such
    as a short circuit, sharing everything that is not the track itself.
11. **Save** the project (`.actrack`), then **Export**.

Kerbs appear on corners tighter than the radius set under *Lines, kerbs and barriers* (each node
can override this), and can then be changed one by one: see *Kerbs* below. Terrain is generated
around the track and follows its height and banking; *Background hills* adds relief away from the
road.

### Kerbs

There are four kinds, set under *Lines, kerbs and barriers › Kind of kerb* for the automatic ones
and per kerb once you pick one up:

| Kind | Shape | In the game |
| --- | --- | --- |
| *Painted (flat)* | Red and white paint on flat tarmac | Its own surface: part of the track, a touch less grip than the road, nothing to feel |
| *Normal* | A low ramp, 3.5 cm at its highest | The game's kerb surface (rumble) |
| *Raised* | Climbs to 8.5 cm near the back and drops away behind | Kerb surface; unsettles a car that uses all of it |
| *Sausage* | A normal kerb with a yellow hump 11 cm tall along its outer part | Kerb surface; the hump is solid and will launch a car that rides over it |

- **Select** a kerb by clicking it with the *Select* tool (zoom in if a node is in the way: nodes
  win). The *Selected object* panel then has its kind, side, width and length. **Drag** it to
  slide it along the track; drag one of its two **round end handles** to make it longer or
  shorter. **Delete** removes it.
- **Add** one with the *Kerb* tool (K): press on an edge of the track and drag along it; a plain
  click makes one 24 m long. The buttons above the view pick the kind. A kerb laid over another
  shows where it is at least as wide.
- **Automatic or kept by hand.** To begin with a layout's kerbs are found from its corners and
  follow them as the track changes. The first time you change, add or delete one, all the kerbs
  of that layout become yours to keep: they are stored in the project, stay where they are when
  the track is reshaped (each end is remembered as a place, not a distance round the lap), and no
  new ones appear by themselves. The radius setting and the nodes' *Kerbs here* are then not
  used. *Automatic kerbs again* throws the kept ones away and goes back to finding them (Undo
  brings them back).
- Automatic kerbs are left out where the pit lane joins the road. Kerbs kept by hand are laid
  wherever you put them, the pit lane's mouth included.
- Each layout has its own kerbs. *Reverse direction* swaps their sides to match.

### Runoff, barriers and scenery

Four tools add things round the track. While one is picked, a small bar at the top left of the
editor chooses what it makes. Everything made this way is picked up again with *Select*: click it
and the *Selected object* panel shows its settings and a Delete button; the Delete key works too,
and so do Undo and the arrow keys (Shift = 10 m).

**When an area, a road or a barrier is finished, the tool changes back to *Select* with the new
shape selected**, its points showing, so it can be adjusted straight away: drag a point, change
its settings in the panel, or press Delete. To draw another, pick the tool again (keys A, O, B).
Later, click a shape to pick it up again: anywhere inside a painted area or an area of trees, or
on the line of a road or barrier.

- **Area** (key A): *Tarmac runoff*, *Gravel trap* or *Trees*. Click round the outline, then click the
  ringed first point, press Enter or double-click to finish. Let the outline overlap the edge of
  the track a little: the part under the road is cut away, and no strip of grass is left between.
  Afterwards drag a corner, or the middle to move the whole thing; double-click an edge to add a
  corner; Delete removes the selected corner. Outlines must not cross themselves.
  - Gravel uses the game's own `SAND` surface: little grip and a lot of drag.
  - Tarmac runoff grips like the track but counts as **off the track** (a lap that uses it is
    cut). Untick *Tarmac runoff is off the track* under *Lines, kerbs and barriers* to make it
    part of the track instead.
  - The barriers round the track move out to the far side of anything painted next to it.
  - **Trees** fill the outline with trees instead of painting the ground. With the area selected,
    the panel has:
    - *Trees*: *Mixed woodland* (stands of conifers, birches, poplars and broadleaved trees that
      run into each other), or one kind only: *Broadleaf*, *Conifer*, *Birch*, *Poplar*.
      For Western Australia there is *Perth bushland (mixed)* and its kinds one by one:

      | Kind | What it is | Height at a *Tree height* of 10 m |
      | --- | --- | --- |
      | *Jarrah / marri* | Rough dark trunk, bare to a fork, leaves in clumps on the limb ends | 15 m |
      | *White gum (tuart, wandoo)* | Pale smooth trunk, slimmer and more open | 17 m |
      | *Paperbark* | Stout cream trunks under a dense dark crown: lakes and swamps | 8 m |
      | *Sheoak* | Wispy grey-green needles that hang | 10.5 m |
      | *Banksia* | Low and gnarled, stiff leaves, yellow flower cones | 6 m |
      | *Grass tree* | Black trunk, a ball of grass-like leaves, often a flower spike | 2.8 m |
      | *Low scrub* | Bushes to head height, some in yellow flower. Nothing to hit: a car goes through | 1.6 m |
      | *WA Christmas tree* | Covered in orange blossom | 7 m |

      *Perth bushland* mixes them the way the coastal plain does: stands of jarrah and marri
      with white gums among them, banksia and sheoak on the sand between, grass trees and scrub
      under it all, and the odd paperbark and Christmas tree. Set *Tree height* to 10 m or so
      for it: the gums then stand 15 to 17 m and the scrub at knee to head height.
    - *Density*, a slider from open parkland (a tree every 30 m) to thick wood (one every 3 m);
      the spacing is shown beside it, and the note below says about how many trees that makes.
    - *Tree height*: the usual height. Every tree comes out between about three quarters and
      five quarters of it, one in eight is a young tree about two thirds the size, and each kind
      has its own build (conifers and poplars taller, poplars much narrower).
    - *Thick at the edges, thin inside* (on to begin with). A wood is only ever seen from
      outside, or from the track running through it, so the trees stand at their full density
      for 30 m in from every edge of the area and from the clearing round the track and pit
      lane, thin out over the next 30 m, and only 15% of them are left beyond that. A big wood
      comes out with a third to a half of the trees for the game to draw, and looks the same
      from the road. Switch it off for a wood that is seen from above or through gaps. The note
      under the settings gives the number of trees actually planted.

    Each kind is drawn four different ways, and every tree is one of those, mirrored or not,
    turned its own way and a little wider or narrower, so no two neighbours look the same. The
    outline can be as rough as you like, and can cover the track itself: trees never stand on the
    road, the pit lane, runoff, gravel or a building, and they stay behind the automatic barriers
    (2.5 m beyond them; 6 m from the paving where there are none). The 2D view shows every tree
    as a dot. **Click anywhere inside an area of trees to pick it up** (its outline works too).
    Woods are large and usually have the track inside them, so anything else under the pointer
    (a node, a road, a building, a painted area) is picked first, a drag that starts inside a wood
    still draws a selection box, and the wood is moved as a whole by dragging its outline. Esc
    deselects. The next area of trees you draw starts with the settings of the last one you
    changed.

    A track holds at most 30,000 trees. If the areas ask for more, all of them are thinned by
    the same share and a warning says so. Trunks within 40 m of the paving are solid; the rest,
    and all crowns, are not.
- **Road** (key O): a **service road**, in *Tarmac*, *Concrete* or *Gravel*. Click along its
  line; double-click, press Enter or click the last point again to finish, or click the ringed
  first point to make it a loop. The panel sets the surface, the width (2 to 30 m, 5 m to begin
  with) and whether it curves smoothly through its points. Afterwards drag a point, or the road
  to move it all; double-click it to add a point. A service road lies on the ground as it is
  (it does not level it), can be driven on, and is **not part of the track**: tarmac and
  concrete grip like the track but a lap over them is cut, and gravel is loose
  (the surface `DIRT`). Start one a little inside the edge of the track so no grass is left
  between. Where a service road passes through the automatic barriers they stop either side of
  it, leaving a gateway; barriers drawn by hand stay as drawn. Trees keep off it.
- **Barrier** (key B): *Armco*, *Concrete wall*, *Catch fence*, *Tyre wall* or *Hay bales*. Click
  along its line; double-click or press Enter to finish, or click the ringed first point to close
  it into a loop. Afterwards drag a point, or the line to move it all; double-click the line to add
  a point; Delete removes the selected point, or the whole barrier when none is. The panel changes
  what it is made of, whether it curves smoothly through its points or runs straight between them,
  and whether it is a closed loop. Barriers face the track by themselves.
- **The barriers round the track** are still made automatically (*Lines, kerbs and barriers ›
  Barriers round the track*, and *Made of* for the kind). To change them by hand, press *Make
  barriers editable*: they become ordinary hand-drawn barriers, in a few pieces, that can be moved,
  reshaped, changed to another kind or deleted, and the automatic ones are switched off. Undo
  brings the automatic ones back.
- **Scenery** (key T): *Grandstand*, *Garages*, *Marshal post*, *Tyre wall*, *Hay bales*,
  *Building*, *Gantry*, *Crane*. Click to place one, turned to face the track; keep the button
  down to slide it into place. Pressing on something that is already there picks that up
  instead of dropping another on top of it. Afterwards drag it to move it, and drag the round
  handle to turn it. The panel sets the length of a grandstand, garage block, tyre wall or row
  of bales. Buildings, marshal posts, tyre stacks and bales are solid. (Single trees are no
  longer placed here: trees are an area. Single trees in a project from an earlier version stay
  where they are and can still be moved or deleted.)
  - **Building**: a plain rectangular block in one of four styles: *Office block* (rendered
    walls, rows of windows, flat roof), *Warehouse* (metal cladding, shallow pitched roof,
    roller doors), *Brick building* (brick, sash windows, pitched roof) and *Glass pavilion*
    (curtain glazing, flat roof). The panel sets the style, length (4 to 200 m), depth (3 to
    120 m) and height (2.5 to 60 m); windows repeat every 3 m along and one row per 3 m storey.
    The front, with the door, faces the way the building is turned.
  - **Gantry**: two posts and a beam over the road, carrying either a *Sign board* (blue
    with white arrows) or *Start lights* (five pairs of red lamps). **Dropped on or beside the
    track it jumps to the middle of the road, turns across it and takes a span that clears the
    road** with a post on each verge; dragged along the track it stays on it. Further from the
    track it stays where it is put. The panel sets the span (6 to 45 m) and the clearance under
    the beam (4.5 to 12 m, 6 m to begin with). The posts and the beam are solid. The automatic
    barriers know nothing of them: where a post stands in the barrier's line, widen the span or
    move the barrier.
  - **Crane**: a *Mobile crane* (a truck on outriggers with a raised boom) or a *Tower crane*
    (lattice mast and jib with a counterweight). The panel sets the reach (6 to 60 m) and the
    height (6 to 70 m); the boom or jib points the way the crane is turned. The truck, or the
    foot of the tower, is solid.
- **Several scenery items at once.** With *Select*, Ctrl-click (or Shift-click) scenery items to
  add them to the selection or take them out; or drag a box round them (a box with track nodes in
  it selects the nodes instead; hold Alt while dragging to take the scenery only). Drag any one
  of them to move them all, use the arrow keys, or press Delete to remove them all; Undo brings
  them back. A plain click on one of them selects just that one again.

### Layouts

A circuit can have up to eight **layouts**: different ways round the same place, such as a Grand
Prix circuit and a short circuit that leaves out part of it. The *Layout* section at the top of
the panel shows which one is being worked on.

- **Add…** makes a new layout, named as you like, as a copy of the one being worked on, and
  switches to it. Then move, add and delete nodes to make it go a different way.
- Each layout has **its own** track (nodes, widths, camber, heights), start line and grid, pit
  lane, and racing line. **Everything else is shared** by all of them: runoff, gravel, trees,
  service roads, barriers drawn by hand, scenery, terrain settings, the reference picture and car.
- The other layouts are drawn faintly in the 2D view. In 3D, and in the game, their road lies on
  the ground as plain tarmac that is not part of the track being driven, so the circuit looks
  whole whichever layout is loaded. Where layouts share a stretch of road, keep their nodes there
  the same (they are, after *Add…*, until moved).
- The automatic barriers, kerbs, edge lines, rubber and the ground are made for each layout by
  itself. A barrier therefore runs across the mouth of a part of the circuit that the layout does
  not use, as it would on the day.
- *Working on* switches between them, **Rename…** and **Delete** do what they say (Undo brings a
  deleted layout back). Scaling the map or the heights scales every layout together.
- Exporting to Assetto Corsa writes all the layouts as one track with a layout to choose in the
  game (see *Export to Assetto Corsa*); every layout must be a closed loop. *Export for Blender*
  writes the layout being worked on.

### Racing line and AI

The app works out a racing line for every closed track: the smoothest way round that stays on the
road. The rubber on the road follows it, and it is exported as the line the game's AI cars drive.

- Pick **Racing line** (key L) to see it: red where a car brakes, green where it is on the power,
  amber in between. *Always show the line in the 2D view* (*Racing line and AI*) keeps it visible
  with the other tools too.
- **To change it, press on the road and drag.** That puts a point on the line there, and the line
  is drawn through it, staying as smooth as it can either side. Drag a point to move it;
  double-click it, or select it and press Delete, to remove it. A few points are enough: one at
  an apex you want moved, or one to hold the car to one side of a straight. *Back to the automatic
  line* removes them all. Undo and redo work as usual.
- *Keep from the edge* is how close the line may come to the edge of the road (1.3 m unless
  changed: half a car and a little more).
- The panel shows what a quick road car would do on it: a rough lap time and the slowest and
  fastest speeds. These come from a simple model and are for comparing one line with another,
  not a prediction.
- *Write it as the AI line when exporting* (on unless unticked) writes `ai\fast_lane.ai` from
  this line and `ai\pit_lane.ai` for the way through the pits: along the track towards the pit
  entry, through the lane, and back onto the line after the exit. Unticked, both files are the
  empty placeholders that Kunos ships with its Drift track, which is enough for Practice and Hotlap.

### Pit lane, garages and the speed limit

- **Garages.** *Pit lane › Garages behind the pit boxes* (on by default) builds one open-fronted
  bay per pit box on a strip of paving of its own. Untick it for a bare pit lane.
- **Pit barriers** are the same kind as the track's by default (*Pit barriers › Same as the
  track*); pick another kind there to have, say, a concrete pit wall with armco round the circuit.
- **Where the speed limit starts and ends.** The pit lane is ordinary road from where it leaves
  the track up to the first white line across it, limited from there to the second line, and
  ordinary road again back to the track. The two lines are placed automatically, clear of the
  track and before the first and after the last box. To move one, drag its marker in the editor
  (the small bar across the pit lane, with *Select*), or type *Limit starts (m in)* and *Limit ends
  (m before exit)* in the panel. *Automatic limit lines* puts both back. A line cannot be put
  where it would leave a pit box outside the limit.

### Satellite map and real heights

In *Reference image and map › Satellite map*:

1. In the Google Maps website, right-click the middle of the circuit and click the coordinates at
   the top of the menu (that copies them), or copy the whole link from the address bar. Paste into
   *Coordinates or Google Maps link*. Plain `52.07330, -1.01470`, links containing `@lat,lng`,
   and `52°04'23.9"N 1°00'52.9"W` are all understood; the line underneath shows what was read.
   Short `maps.app.goo.gl` links do not contain the coordinates and cannot be used.
2. Choose how much ground to cover (*Area across*, 500 m to 8 km) and press *Load satellite map*.
   The picture arrives **true to scale**, so there is nothing to calibrate. A smaller area gives a
   sharper picture (500 m: about 0.2 m per pixel; 2 km: about 0.7 m).
3. Trace the track over it. If a track was already drawn, slide the map under it with the *Image*
   tool. Loading another map of the same place later (a bigger area, say) keeps it lined up.
4. **Apply map elevation to track** sets every node's elevation from the real height of the
   ground under it. The lowest point of the lap becomes 0 m. Undo puts the old heights back.
5. **Map scale** makes the track bigger or smaller than the real one. The slider runs from 50% to
   500%; the box beside it takes any figure from 10% to 1000%. It resizes the map and everything
   drawn on it together: the track, pit lane, start line and the heights (so hills stay as steep
   as they really are). Road and pit lane widths are not changed.
6. **Height scale** exaggerates the rises and falls, or flattens them. At 200% every hill is twice
   as tall and twice as steep; the lowest point of the track stays where it is. Same range as the
   map scale. It works on any track, with or without a map, and on heights set by hand: 100% is
   always the heights as they were measured or typed in, so setting it back to 100% takes the
   exaggeration out again. *Apply map elevation* keeps whatever height scale is set.

Things to know:

- **The picture is not Google's.** Google's terms do not allow its imagery to be copied into other
  programs or traced from, so Google Maps is only used as the place you copy coordinates from. The
  picture comes from [Esri World Imagery](https://goto.arcgis.com/maps/World_Imagery)
  and the heights from [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (open data
  hosted by AWS). It will often be a different photo, taken on a different day, from the one
  Google shows.
- **What is sent.** Pressing either button fetches map tiles from `server.arcgisonline.com`
  (picture) or `s3.amazonaws.com` (heights). The request says which tiles are wanted, that is,
  where the track is, and nothing else. Nothing is fetched until a button is pressed.
- **Use of the picture.** Esri allows tracing from World Imagery and asks for its credit to be
  shown (the editor shows it in the corner). It does not allow passing the picture on, and the
  picture is stored inside the `.actrack` file and in the `REF_image` of a Blender export, so keep
  those to yourself or remove the reference first. Check Esri's terms before using it for
  anything beyond your own reference.
- **How good the heights are.** The terrain data has one measured height every 10 to 30 m
  depending on the country, accurate to a few metres, and it can include buildings and trees. The
  app smooths it over about 40 m along the track. Expect the overall rise and fall to be right
  and the detail (crests, dips, a bridge or an embankment) to need tidying by hand in the strip
  at the bottom. Only nodes get a height, so add nodes where the profile needs more detail and
  apply again.
- Moving, rotating or rescaling the map by hand moves where the app thinks the track is on Earth,
  which is what you want while lining it up, and what *Apply map elevation* then uses. Replacing
  the map with an ordinary image forgets the location.

### What the surfaces are made of

- **Rubber on the racing line** (*Lines, kerbs and barriers*). The app works out a racing line
  (the smoothest path that stays 1.3 m inside the road edges), then how a car would drive it: how
  fast each corner can be taken, where it has to brake for it and where it accelerates out. Rubber
  goes down accordingly: a broad, streaky band that is darkest in the braking zones, medium
  through the corners and thin down the straights. On top of it lie hundreds of single passes:
  pairs of tyre marks of different lengths and darkness that wander a little off the line, more of
  them where more rubber goes down. In the game these are the *groove* meshes (`groove` and
  `groove_marks_…`): they start partly laid and darken as cars run, like Kunos' tracks.
  *Amount of rubber* (a slider, 10% to 150%) turns all of it up or down, skid marks included:
  100% is a heavily used circuit, and a project starts at 60%. It changes how dark and how filled
  in the rubber is, not where it lies.
- **Skid marks** (`tyre_marks_…`) are separate and always there: straight lock-up marks that carry
  on where the line turns in for a corner, and pairs swinging wide on the way out.
- **Armco barriers** follow the road at a set distance. *Armco height* is the height of the top
  of the rail: 0.55 m by default, a single beam. Each beam is 0.31 m tall, so a second one appears
  from 0.76 m and a third from 1.1 m. The steel is only for looking at; what the car hits is a
  plain wall just inside it that the game does not draw (`1WALL_barrier`), and that wall is never
  lower than 1.1 m however low the rail is. The wall round the edge of the terrain
  (`1WALL_boundary`) is not drawn either.
- **The other barriers.** A concrete wall is 1 m tall and is its own collision. A catch fence is
  3.4 m of chain-link mesh, leaning in at the top, on a 0.9 m concrete wall; the mesh is
  see-through and has an unseen wall behind it. Tyre walls (four tyres high, 0.92 m) and hay bales
  (0.45 m) are for looking at, with the same unseen 1.1 m wall to hit: they do not move or give
  when a car hits them.
- **Trees** are crossed pictures of a tree with the background cut out: three of them, 60° apart,
  for every tree within 120 m of the paving, two for those further off. The pictures come from
  one texture holding sixteen drawings, four kinds with four of each, 512 pixels a tree (four
  times the detail of the previous version): trunks with bark and limbs showing through gaps in
  the crown, foliage built up from hundreds of small clumps lit from above, tiers of drooping
  boughs on the conifers, hanging strands on the birches. Each tree is lit like a round crown,
  bright on the side towards the sun, rather than evenly. In the game's model the texture is
  stored compressed (DXT5, as Kunos stores its own), 5.3 MB instead of 21, with smaller copies
  that keep the same share of leaf to gap so far-off trees neither thin out nor fill in.
- **Service roads and the other layouts' road** are thin sheets of tarmac, concrete or gravel
  7 cm above the ground, which is lowered beneath them (`1RUNOFF_road`, `1RUNOFF_concrete`,
  `1DIRT_road`).
- **Buildings, gantries and cranes** are simple boxes with a drawn texture: walls one window bay
  by one storey repeated, a sign board, plain yellow paint, and a cut-out lattice for the tower
  crane's mast and jib. Building walls are their own collision (`1WALL_office`, `1WALL_brick`,
  `1WALL_glass`, and `1WALL_buildings` for the warehouse).
- **Grass** is a blade texture with two thin layers over it: large dry and lush patches that
  break up the repeat (`grass_tint_…`), and a worn, dusty strip along the road edges (`edge_wear`).
  With *3D grass in game* ticked (*Terrain*), the export also asks Custom Shaders Patch to grow
  its 3D grass on it. That needs CSP with GrassFX switched on; without CSP the option does nothing.
- **Other ground.** *Ground* (*Terrain*) swaps the pictures of those three layers, for the whole
  project: *Green grass*, *Dry summer grass* (straw coloured), *Sandy grass* (tussocks of dry
  grass over about half of pale sand), *Sand* (bare, with a few tufts) and *Red dirt*. The
  meshes, their names and the materials (`tb_grass`, `tb_tint`, `tb_wear`) stay the same, so it
  drives as grass whichever you pick; only the textures inside the model differ
  (`tb_grass_sandy.dds` and so on). 3D grass is asked for on the three kinds of grass and not on
  sand or red dirt. For a gravel trap or a sealed runoff, paint an area on top as before.

### Keys

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| V | Select | Ctrl+Z / Ctrl+Y | Undo / redo |
| D | Draw | Ctrl+S / Ctrl+Shift+S | Save / save as |
| S | Start line | Ctrl+O / Ctrl+N | Open / new |
| P | Pit lane | Ctrl+A | Select all nodes |
| A | Area: runoff, gravel, trees | Enter | Finish the outline, road or barrier being drawn |
| O | Service road | Alt + drag a box | Select the scenery inside it, not the nodes |
| B | Barrier | Backspace | Take back the last point while drawing |
| T | Scenery | Delete | Delete selected nodes, the selected object, kerb or its selected point, or the selected point of the racing line |
| L | Racing line | K | Kerb: press on an edge of the track and drag along it |
| R | Move reference image | Arrows (Shift = 10 m) | Nudge selection |
| M | Measure | | |
| C | Place car | F | Fit track in view |
| Esc | Cancel / deselect | Space or right-drag | Pan (wheel zooms) |
| Ctrl-click | Add a node or a scenery item to the selection, or take it out | Shift-click | Select every node up to that one |
| Wheel over the strip | Zoom in along the lap | Ctrl + wheel over the strip | Zoom its height axis |

## Export to Assetto Corsa

*Export to Assetto Corsa* writes `content\tracks\<folder name>\` (the game folder is found through
Steam; any folder can be chosen instead):

| File | What it is |
| --- | --- |
| `<name>_<8 characters>.kn5` | The model: road, rubber, kerbs, pit lane and garages, runoff, gravel, grass, barriers, scenery, textures, and the spawn and timing points (about 29 MB for the example; most of it is the textures). The eight characters change whenever the track does; see below |
| `models.ini` | Tells the game to load that model |
| `ui\ui_track.json`, `ui\preview.png`, `ui\outline.png` | Name, length, pit count and pictures for the track list |
| `map.png`, `data\map.ini` | The in-game track map |
| `data\surfaces.ini` | Marks the pit lane (speed limiter), the tarmac runoff and service roads (off the track), gravel roads (loose) and painted kerbs (flat, part of the track) |
| `data\groove.ini` | Names the rubber meshes (`groove`, `groove_marks_…`) and how fast they darken |
| `extension\ext_config.ini` | Settings for Custom Shaders Patch only: which materials grow 3D grass and which keep it off. The game itself ignores this file |
| `data\lighting.ini`, `crew.ini`, `audio_sources.ini`, `cameras.ini` | Small required settings and a basic set of replay cameras |
| `ai\fast_lane.ai`, `ai\pit_lane.ai` | The AI's racing line and its way through the pits (see below); empty placeholders if that is switched off |
| `ac-track-builder.json` | Marks the folder as made by this app, so re-exporting replaces it without asking |

Then pick the track in Content Manager or the game launcher and drive it in **Practice** or
**Hotlap**, or try a race. Restart the game if it was already open.

**A circuit with several layouts** is written the way Kunos lays out its own (Brands Hatch, for
one): no `models.ini`, `map.png`, `data\`, `ai\` or `ui\ui_track.json` at the top, but for each
layout, under a short folder name made from the layout's name (`main`, `short`, …):

| File | What it is |
| --- | --- |
| `<name>_<layout>_<8 characters>.kn5` | That layout's model, complete: its own road, kerbs, barriers and ground, plus everything shared |
| `models_<layout>.ini` | Tells the game which model that layout loads |
| `<layout>\map.png`, `<layout>\data\…`, `<layout>\ai\…` | The same files as above, for that layout |
| `ui\<layout>\ui_track.json`, `preview.png`, `outline.png` | The entry in the track list, named "*track* - *layout*" |

`extension\ext_config.ini` and `ac-track-builder.json` stay at the top, shared. Each layout's
model carries its own copy of the textures, so the folder grows by a whole model per layout.

**Exporting again clears out what the app wrote before and no longer needs**: earlier models,
and, when the number or names of the layouts have changed (or a one-layout track has gained a
second, or the other way round), the files and folders of the old arrangement. It goes by the
list of files in `ac-track-builder.json` from the previous export, so only files this app wrote
are ever removed, and only in a folder that carries that marker. Anything you added yourself
stays, as long as it does not have the name of a file the app writes.

**The AI line.** `ai\fast_lane.ai` is the racing line from the editor, one point about every
1.5 m starting at the start line, with for each point the speed, throttle and brake of a generic
car, the corner radius, the distance to both edges of the track, the banking and the gradient,
and at the end the lookup grid the game uses to find the nearest part of the line. `ai\pit_lane.ai`
is the way through the pits. Both are laid out exactly as the files Kunos ships with Magione,
whose layout was worked out by reading them to the last byte; `tools\ai-dump.ps1` reads and checks
any such file, Kunos' or this app's. **Whether the game's AI drives these files well has not been
tried** (see *What has and has not been tested*). If a track will not load, or the AI cars behave
badly, untick *Write it as the AI line when exporting* and export again: the track then works in
Practice and Hotlap as before. A line recorded in the game itself (with the game's own AI tools)
can replace `fast_lane.ai` at any time; exporting again would overwrite it, so untick the option
first. Lap timing, the pit limiter and the track map do not depend on the AI files.

If the game refuses to load the track, the reason is in
`Documents\Assetto Corsa\logs\log.txt`.

**Why the model's name changes.** Custom Shaders Patch remembers the bounding box of every mesh of
a track in `assettocorsa\cache\meshes_metadata` and does not notice when a model file is replaced.
A changed track exported under the same model name was drawn with the previous version's boxes for
some meshes: long stretches of road disappeared and came back as the camera turned. So each export
that changes the model writes it under a new name, points `models.ini` at it, and removes the
models this app wrote into that folder before (`<name>_<8 characters>.kn5`, and `<name>.kn5` from
earlier versions). Nothing else in the folder is removed. A track exported with an earlier version
that shows the vanishing road only needs exporting again.

## Export for Blender

*Export for Blender* saves a `.glb` (binary glTF). In Blender: *File › Import › glTF 2.0*.

- Mesh names are the ones Assetto Corsa wants (`1ROAD_…`, `1KERB_…`, `1GRASS_…`, `1WALL_…`,
  `1PITLANE_…`, `1SAND_gravel_…`, `1RUNOFF_tarmac_…`, and `1PAINT_…` for painted kerbs, whose
  surface is defined in `data\surfaces.ini`); keep the number-and-keyword prefix on
  anything that should stay drivable or solid. `1ROAD_pit_in` and `1ROAD_pit_out` are the parts of
  the pit lane outside the speed limit.
- The `AC_START_n`, `AC_PIT_n`, `AC_HOTLAP_START_0` and `AC_TIME_…` empties are the spawn and timing
  points. Their local +Z axis points along the direction of travel.
- `REF_car_…` and `REF_image` are the reference car and reference image at true scale. Delete them
  before sending the model back to the game.
- `armco_…` is the visible steel. The walls the car actually hits (`1WALL_barrier_…`,
  `1WALL_boundary_…`) come in with a see-through pink material, `tb_collision`, so they are easy
  to pick out; the game never draws them.
- `groove`, `groove_marks_…`, `tyre_marks_…`, `edge_wear_…` and `grass_tint_…` are thin
  see-through layers lying a few centimetres above the road and grass. The `groove…` meshes must
  keep exactly those names: `data\groove.ini` finds them by name. How dark the rubber is at each
  point is in its texture coordinates (the V value picks a row of the rubber texture), so editing
  its UVs changes that.
- `catch_fence_…` uses a see-through material (`tb_fence`) and `trees_…` a cut-out one
  (`tb_tree`; the Western Australian trees are `trees_treeAu_…` with `tb_treeAu`); all come into
  Blender with the right blend mode set.
- If Blender is installed, the app offers to save a `.blend` next to the `.glb` as well.

To get an edited model back into the game, the usual route is Blender › export FBX › open it in
Kunos' editor (`assettocorsa\sdk\editor\ksEditor.exe`) › assign shaders and textures › save as a
track `.kn5` in the track folder under a name of your own (not `<name>.kn5` or
`<name>_<8 characters>.kn5`, which the next export from this app would remove) and put that name
in `models.ini`. Exporting from this app again rewrites `models.ini`. In ksEditor, to match what this app writes: give the
see-through layers the shader `ksPerPixelAlpha` with alpha blending on and a depth mode that
tests but does not write, keep them last in the list so they are drawn after the road and grass,
and switch *Renderable* off on the collision walls. The catch fence is `ksPerPixel` with alpha
blending on and its meshes marked transparent; the trees are `ksPerPixelAT` with alpha test on.
(The exact wording of those options in ksEditor has not been checked here.)

## Limits

- Closed circuits only (no point-to-point stages).
- The track must not cross over itself: there are no bridges, and the terrain assumes one road level.
- Kerbs follow an edge of the main track only (not the pit lane or service roads), are red and
  white, and are smooth: the raised kind has no teeth. A layout keeps up to 400 by hand. A kerb's
  ends snap to the track's sampling (about 1.5 m), and it tapers in over its first and last 4 m.
- The AI line is the editor's racing line with speeds from a simple model of one car. The game
  works out its own speeds for each car from the shape of the line, so the shape matters most.
  There are no AI hints (`ai_hints.ini`), and the pit lane line is not editable. Each layout has
  its own racing line and its own AI files.
- Scenery is a small fixed set of simple shapes (grandstand, garage block, marshal post,
  rectangular buildings in four styles, gantry, two cranes). Tyre walls and hay bales are solid:
  nothing moves when hit. Buildings have no interiors, and one cannot be an L or have a wing:
  put two side by side. Crane booms and jibs have no collision (the truck and the foot of the
  tower do).
- Trees are flat pictures, twelve kinds with four drawings each, at most 30,000 on a track. They do
  not follow the seasons or sway, and an area cannot have a hole cut in it (draw two areas).
  The Western Australian kinds are a second texture (2048 × 4096, about 11 MB in the model),
  which only goes into a track that plants one of them.
- The ground is one kind for the whole project: there is no painting sand here and grass there,
  other than with gravel and runoff areas.
- Layouts: at most eight; each must be a closed loop to export; each is a whole model of its
  own, so the exported folder and the export time grow with every layout. The road of the other
  layouts is laid flat on this layout's ground: where two layouts cross at different heights, or
  one is banked where the other is not, the unused one will not sit right. The pits can differ
  between layouts but are not shared automatically: a change to one layout's pit lane has to be
  repeated in the others. Several selected scenery items cannot be turned or resized together.
- Service roads follow the ground as it is and have no kerbs, lines or camber of their own. A
  road across a steep bank is as steep as the bank. Only the automatic barriers open for them.
- Painted areas and scenery sit on the generated ground; they do not flatten or reshape it. A
  building placed on a slope is level, with its footing sunk into the ground on the low side.
- The automatic barriers go round painted areas that touch the track, but know nothing of scenery:
  a grandstand put where the barrier runs will have the barrier through it until one of them is moved.
- Corners tighter than half the road width fold the inside edge; the app warns about these.
- All textures are generated by the app (asphalt, rubber, grass, gravel, kerb, steel, concrete,
  tyres, hay, mesh fence, cladding, trees); there are no photo textures, normal maps or
  multi-layer shaders.
- The racing line is geometric (smoothest path within the road), and the speeds used to place the
  rubber and written into the AI line come from a simple model of one generic car on a flat
  road: no gradient, camber or gearing.
- The automatic barriers are one kind all the way round (and one kind in the pits); for a mix,
  make them editable and change the pieces, or draw more.
- Road width is the same on both sides of the line you drew; to move one edge only, move the nodes.
- The satellite map needs an internet connection, and its picture is limited to 4096 pixels across.
- Scaling a track up makes everything around it bigger too. An export keeps the terrain grid you
  asked for up to a million points (about 4 km by 4 km of ground at the default 4 m); a larger
  area gets a coarser grid, and the export says so. The example circuit at 500% (a 7.8 km lap)
  exports as a 72 MB track.
- The height scale multiplies the node heights themselves. Heights changed by hand while it is not
  at 100% are divided along with the rest when it is set back.

## Project files

`.actrack` files are plain JSON with the reference picture inside. This version writes format
version 7 (the Western Australian trees and ground other than green grass are new in it; an
older copy of the app refuses a version 7 file rather than lose them; version 6 added kerbs kept
by hand and their kinds, the amount of rubber, and woods that are thin inside; version 5 layouts, service roads, and the style, depth and height of
buildings, gantries and cranes; version 4 areas of trees and the racing line). A version 5 file
opens with its kerbs automatic and of the normal kind, as they were; its rubber comes out lighter
(60%: set *Amount of rubber* to 100% for what it was) and its areas of trees thin inside (untick
*Thick at the edges, thin inside* on an area for what it was). A file from before
layouts opens as a circuit with one layout, *Main*, holding its track, start line, pit lane and
racing line. Files from
earlier versions open as they are, with these changes: a version 1 file had
its barriers drawn twice as tall as the number now means, so the stored height is halved on
opening (1.1 m becomes 0.55 m); and any earlier file gains what is now on by default: garages
behind the pit boxes, and pit barriers of the same kind as the track's (armco, where there used
to be concrete walls). Both can be changed back under *Pit lane*. Earlier versions of the app
cannot open files saved by this one.

The height scale is stored as `track.heightScale`. A copy of the app from before it existed opens
such a file with the heights as they are and simply forgets the figure.

## What has and has not been tested

Tested on this machine: the geometry and file writers (48 automated checks in `tests\`), the editor
tools, and in the built desktop app saving, reopening, both exports, the unsaved-changes prompt and
crash recovery. An exported `.kn5` was read back with an independent reader (`tools\kn5-dump.ps1`),
which also reads Kunos' own tracks and applies the same convention checks to both.

The satellite map, the heights and the map scale were run for real in the built app against one
place (a 500 m and a 1 km map of Silverstone): the picture arrived and lined up with the scale
bar, and the heights came out at 153 to 155 m above sea level with a few metres of rise, which
matches the place. Other parts of the world, and areas where the most detailed pictures are
missing, were not tried.

Selecting with Ctrl and Shift, zooming and moving the strip, the two scale controls (map scale to
500% and beyond, height scale) and adding a node in a zoomed strip were tried by hand with real
clicks, wheel turns and typing in the browser build, and again by script in the built desktop
app. A track at a large scale was not driven in the game.

The first version of the example track was driven in the game: it loaded and ran well. Tracks
from the second version were driven too, which is where the pit lane problem and the notes on the
rubber and the barrier height came from.

The rubber, the invisible collision walls and the see-through layers are written the way Kunos'
Magione track stores its own (same shader, blend and depth settings, same mesh flags, same
`groove.ini` layout), and they look right in the app's 3D preview.

The Area, Barrier and Scenery tools, moving, turning and deleting what they make, dragging a pit
speed-limit marker, *Automatic limit lines* and *Make barriers editable* were tried with real
clicks and drags in the browser build, and the results looked at in the 3D preview. The catch
fence and the trees are written the way Magione stores its own fences and tree lines.

Areas of trees (drawing one, picking it up by its outline, the density slider, the kind and the
height) and the Racing line tool (dragging the line, moving a point, removing it by double-click
and by Delete, undo) were tried with real clicks and drags in the browser build, and the trees
looked at in the 3D preview. The exported `fast_lane.ai` and `pit_lane.ai` were read back with
`tools\ai-dump.ps1`, which shares no code with the app and passes Kunos' Magione files by the same
rules.

The Western Australian trees and the kinds of ground were looked at in the 3D preview (every kind
of tree, bushland on sandy grass from above, from the trackside and from among the trees), picked
from the panel's two lists with undo and redo, and exported from the built app; the model was read
back with `tools\kn5-dump.ps1`.

Kerbs (clicking an automatic one, dragging an end, sliding it, changing its kind, side, width and
length, Delete and undo, laying new ones with the Kerb tool by dragging and by a click, *Automatic
kerbs again*, reversing the direction), the *Amount of rubber* slider, the tree areas' *Thick at
the edges* switch and the Drive view on the racing line were tried with real clicks and drags in
the browser build and looked at in the 3D preview. Automated checks cover the shape of each kind
of kerb, that taking over the automatic kerbs moves none of them, that a kerb holds its corner
when the track changes elsewhere, the share of trees left at each depth of a wood, and that the
Drive camera is on the racing line all the way round.

Layouts, service roads, buildings, gantries, cranes and selecting several scenery items were tried
with real clicks, drags and typing in the browser build: drawing an area and a road and adjusting
them straight afterwards, picking an area of trees up by a click inside it, placing each new kind
of scenery (the gantry jumping onto the road), Ctrl-click and a box to select several, moving,
nudging and deleting them and undoing that, picking an existing item up with the Scenery tool,
and adding, reshaping, renaming, switching between and deleting layouts. In the built desktop app
a circuit with two layouts, three service roads, four buildings, two cranes and a gantry was
exported to the app's own test folder; both models passed `tools\kn5-dump.ps1 -Check` and all
four AI files `tools\ai-dump.ps1 -Check`. Exporting the same folder as one layout and then as two
again left exactly the files of the arrangement exported last. The layout folder structure was
copied from Kunos' Brands Hatch, and the compressed tree texture's header from the DXT5 textures
inside Kunos' Magione model.

Not tested here:

- **Layouts in the game**: that Content Manager and the game list both layouts and load each,
  and how the unused road of the other layout looks and drives where it meets the track.
- **Service roads, buildings, gantries and cranes in the game**: how they look, the grip of the
  roads, and hitting the buildings and gantry posts.
- **The new trees in the game**: the compressed texture loading, the look of the three-plane
  trees and their lighting, and the frame rate (trees near the track now have half as many
  triangles again).
- **The AI line in the game.** The files have the right layout and sensible values, but no AI car
  has been watched driving them: whether the cars stay on the road, how fast they go, and whether
  they find the pit lane and their boxes are all unknown until someone runs a race.
- **Areas of trees in the game**: how the kinds look there, and the frame rate with many
  thousands of them.
- **The Western Australian trees and the other grounds in the game**: their colours under the
  game's lighting (they were only seen in the app's preview), and what Custom Shaders Patch's 3D
  grass does on dry and sandy grass. It decides where to grow from the colour of the texture, so
  it may grow thinly or not at all on straw-coloured ground, and its blades may be greener than
  the ground under them. If it looks wrong, untick *3D grass in game*.
- **The kinds of kerb in the game**: how painted, raised and sausage kerbs feel and what the hump
  does to a car, whether the game takes the painted kerb's own surface (`PAINT` in
  `data\surfaces.ini`, written like the app's other surfaces of its own), and how much the
  thinner woods help the frame rate.
- **Anything from the round before in the game**: gravel and runoff (grip, drag, and whether a
  lap over the runoff is cut), the speed limiter switching on and off at the two lines, the new
  barrier kinds and scenery (how they look, and hitting them), the garages, the new tyre marks,
  and how the fence and the trees are drawn against the rest.
- **In the game, since the last round of changes**: the pit lane fix (grass no longer lies level
  with a pit lane that runs far from the track; an automated check covers the geometry, but the
  bumpy ride itself was only ever seen in the game), the rubber that now varies round the lap,
  and the lower armco.
- **How the newer surfaces look and behave in the game** more generally: how the rubber darkens
  with laps, the grass layers at a distance, hitting the walls that are not drawn, and CSP's 3D
  grass.
- **Opening the `.glb` in Blender, the `.blend` button, and the FBX › ksEditor route.** Blender is
  not installed on this machine. The `.glb` structure is checked by the automated tests.

## For development

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\serve.ps1 -Port 8765
```

then open `http://localhost:8765/` (the app, with downloads instead of file dialogs) or
`http://localhost:8765/tests/tests.html` (the automated checks).

- `tools\kn5-dump.ps1 <file.kn5> [-Check]` lists what is inside any `.kn5` and checks a track's conventions.
- `tools\ai-dump.ps1 <file.ai> [-Check]` does the same for a `fast_lane.ai` or `pit_lane.ai`.
- `tools\cdp.ps1` runs JavaScript in, or screenshots, the desktop app when it is started with
  `--remote-debugging-port=9333`.

| Folder | Contents |
| --- | --- |
| `js\` | The app: `app.js` (shell), `editor2d.js`, `objects2d.js` (editing areas, roads, barriers and scenery), `roads.js` (service roads and the other layouts' road), `profile.js`, `view3d.js`, `model.js`, `spline.js`, `track.js`, `line.js` (racing line and the speed model), `line2d.js` (editing the line), `kerbs.js` (the kinds of kerb and the ones kept by hand), `kerbs2d.js` (editing them), `trees.js` (filling an area with trees), `road.js`, `field.js`, `terrain.js`, `ground.js`, `areas.js`, `barriers.js`, `scenery.js`, `build.js`, `car.js`, `textures.js`, `geo.js` (satellite map and heights) |
| `js\export\` | `kn5.js`, `dds.js`, `glb.js`, `ai.js` (the AI line files), `acfolder.js` |
| `electron\` | Desktop shell: window, file dialogs, export to disk, finding Assetto Corsa and Blender |
| `tests\`, `tools\` | Automated checks and helper scripts |
