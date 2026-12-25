# Orbit

Your sessions as a live solar system: each one is a planet circling your Pi, with a surface of its own, made from its id.

## What it adds

- **The app Orbit** (`ankit.orbit.app`): on Home's tiles and in ⌘K's Switch app. It shows every session you may see in
  this Pi, the most recently active closest to the sun, 48 at most.
- **The Selection `ankit.orbit.sessions`**: the list it draws. The server gives each reader only the sessions they may see.

## Reading the sky

| You see | The session |
| --- | --- |
| a cyan comet tail | is working |
| gold rings going out | has an answer you haven't read |
| a red, quick pulse | failed |
| a calm planet | is quiet |
| moons | one per conversation at work (its subagents too) |

Point at a planet for its status and age; pick it to land in the session. Drag to spin, scroll to zoom. The buttons at
the bottom light up one status. With reduced motion set on your device the scene stands still.

## Files

`scene.ts` draws and moves everything, `planet-art.ts` computes the pictures, `orbit-app.tsx` is the page part. There are
no image files and no dependencies.
