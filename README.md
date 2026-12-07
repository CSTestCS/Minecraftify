# Minecraftify

A Windows desktop app for editing Minecraft textures with **selections and materials**.

1. **Import** a texture (or File → New).
2. **Select** what you want to edit: rectangle, ellipse, lasso, polygon lasso, magic wand,
   select-by-color, brush/pixel select, plus all / none / invert / grow / shrink / border /
   opaque / transparent. Shift = add, Alt = subtract, Shift+Alt = intersect.
   The selection is shown only as a dashed marching-ants outline. Turn on **Focus tint** (T)
   to darken everything *outside* the selection.
3. **Pick a material**: 20 built-in seamless 16×16 noise textures, plus any image (any size) you
   drop into the `materials` folder next to the exe (📂 button). They show up automatically.
4. **Adjust the material** (remembered per material across sessions, each section resettable):
   * **Color override**: hue/saturation, colorize, gradient map, *match canvas* (auto-palette from
     the selected area), palette from another material, grayscale, invert, posterize, with a
     base ↔ recolor strength %, plus brightness/contrast.
   * **Random rotation**: per-tile random 90° / 180° / 270° (and optional mirror), reroll seed.
   * **Opacity**: raw % or the material used as an alpha map (strength %, invert).
   * **Brush**: 20 procedural shapes (round, square, grass, fur, hair, stone, cobble, wood grain,
     cracks, droplets, splatter, speckle, moss, leaves, scratches, vines, bark, roots, drips,
     crystals), each in vertical / horizontal / radial variants. Size *extends* the shape (longer
     blades, longer cracks, a larger scatter area) rather than scaling it up, and lengths vary strongly within and between dabs. Falloff,
     density (strands / pieces per dab), flip (vertical upside down / horizontal mirrored), anti-aliasing (off = crisp pixel-exact shapes with no
     partial pixels), spacing, flow,
     per-dab randomization.
5. **Paint** with the material brush (B). The material behaves as if it were already tiled over the
   whole canvas under a black mask, and the brush *reveals* it, clipped to the selection.
   Right-drag or Alt-drag hides it again. Painted pixels keep the look they were painted with, so
   you can change the material or its settings between strokes and layer different looks; painting
   over an area again applies the current settings there.
6. **Confirm** (Enter) or **Discard** (Esc).

Standard tools are also available: pencil, eraser, line, paint bucket, shade (darken/lighten),
eyedropper, and pan/zoom.

**3D preview**: Split (F3) or 3D (F2) view; drag the divider in split view to resize the two sides. Import a block/item `.json` model or a Java entity
model `.java` (Blockbench exports in Mojang mappings, Yarn, or legacy MCP). The texture updates
live. With **Paint on model** (on by default) every tool also works directly on the model surface:
material brush, pencil, eraser, line, bucket, shade, eyedropper and the selection tools. Drag empty
space (or hold Space) to orbit. Strokes restart cleanly where they cross onto an unrelated part of
the texture. JSON models can be tiled 3×3 / 5×5 as a floor, wall or cube, with each copy treated as a
16×16×16 block. If you don't import a model, a default cube is shown.

**Tiling**: *Tile view* (Ctrl+T) draws the texture tiled around itself, and painting wraps across
the edges seamlessly. The *Tiling preview* panel shows a 3×3 repeat of the selection's bounds (or of
the whole texture).

**Projects**: Ctrl+S saves a `.mcfy` project. It stores the image, selection, pending edits,
material settings and the loaded model. Ctrl+E exports a lossless PNG.

See `samples/` for example models.

## Build

```bash
npm install
npm run vendor          # copies three.js into renderer/vendor
npm start               # run in development
npm run dist:win        # builds dist/Minecraftify-<ver>-portable.exe and -setup.exe
```

Each push to GitHub also builds the Windows executables in GitHub Actions
(artifact "Minecraftify-windows").
