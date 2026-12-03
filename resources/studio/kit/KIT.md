# ComposeVC Motion Kit — the fast path to a great video

You do NOT animate by hand. You write WHAT to say (plan.json). The kit decides HOW:
timing from reading speed, energy curve, beat-snapped cuts, transitions, camera,
typography, grain, vignette, sound effects, loudness. Weak model → strong film.

## Workflow (4 commands, no back-and-forth)
```
KIT=<kit dir>            # given in your system prompt
mkdir -p studio
# 1. write studio/plan.json (schema below). Long brief / book / script? Either:
#    a) write the plan yourself (best), or
#    b) save the text to studio/script.txt and run:
node "$KIT/direct.mjs" --from-text studio/script.txt --theme noir --aspect 16:9   # → studio/plan.json, then improve it
# 2. direct: plan → timeline (prints a shot table — read it)
node "$KIT/direct.mjs" studio/plan.json
# 3. preview: one still per scene + contact sheet → open with read_image, fix plan, repeat 2-3 if needed
node "$KIT/render.mjs" studio/timeline.json --preview
# 4. final render (+ auto soundtrack) and QA
node "$KIT/render.mjs" studio/timeline.json --out renders/final.mp4
node "$KIT/study.mjs" renders/final.mp4
```
Use `study.mjs` also on any REFERENCE video the user gives: it prints cut times + average
shot length and makes a contact sheet. Copy its rhythm (ASL) via `bpm`/`energy`/`targetDuration`.

## plan.json
```json
{
  "title": "Why sleep matters",
  "format": { "aspect": "16:9", "fps": 30 },
  "theme": "noir",
  "energy": "medium",
  "bpm": 100,
  "targetDuration": 45,
  "music": "assets/music.mp3",
  "sfx": true,
  "scenes": [
    { "type": "title", "kicker": "Science of rest", "text": "You are not lazy. You are tired.", "emphasis": ["tired"] },
    { "type": "stat", "value": 33, "suffix": "%", "label": "of adults sleep less than 7 hours" },
    { "type": "image", "image": "assets/city_night.jpg", "text": "The city never sleeps. Neither do we.", "emphasis": ["never"] },
    { "type": "chapter", "index": 1, "text": "What happens at night" },
    { "type": "list", "text": "While you sleep the brain", "items": ["Clears waste", "Stores memories", "Resets emotions"] },
    { "type": "split", "image": "assets/brain.jpg", "side": "left", "kicker": "Memory", "text": "Sleep turns today into tomorrow's skill." },
    { "type": "quote", "text": "Sleep is the best meditation.", "author": "Dalai Lama" },
    { "type": "compare", "text": "One week later", "items": [ { "label": "6 hours", "text": "Slower, foggy, irritable" }, { "label": "8 hours", "text": "Sharp, calm, creative" } ] },
    { "type": "timeline", "text": "A perfect night", "items": [ { "label": "22:30", "text": "Screens off" }, { "label": "23:00", "text": "Lights off" }, { "label": "07:00", "text": "Sunlight" } ] },
    { "type": "outro", "text": "Go to sleep.", "sub": "Tomorrow will thank you." }
  ]
}
```
Scene types: `title` `statement` `quote` `list` `stat` `image` `split` `chapter` `compare`
`timeline` `grid` (images: [...]) `typewriter` `outro`.
Optional on any scene: `kicker`, `sub`, `emphasis` (words in accent colour), `align`
(left|center|right), `duration` (override), `transition` (fade|blur|push-left|push-right|push-up|
zoom-through|wipe|mask-circle|bars|flash|cut), `camera` (push-in|pull-out|drift-left|drift-right|rise|static),
`serif: true` (statement in serif), `bg` (scene colour).
Themes: noir · mono · paper · editorial · neon-night · sunset · forest · blueprint · crimson · cinema
(letterbox), or an object `{ "bg","bg2","fg","muted","accent","font","serif","grain","vignette" }`.
Aspect: 16:9 · 9:16 · 1:1 · 4:5 · 21:9. Energy: calm · medium · high.

## Writing a plan that looks expensive
1. HOOK in the first 2 s: a bold title or a shocking number. Never start with a logo or "Welcome".
2. ONE idea per scene. Statements ≤ 18 words (longer ones are split automatically).
3. Give every text scene 1 `emphasis` word — the word the viewer must remember.
4. Alternate rhythm: text → image → number → text → list. Never 3 identical types in a row.
5. Use real images from the project folder whenever they exist (image / split / grid scenes).
6. Chapters every 4–6 scenes in videos longer than 40 s; 1 stat or compare per chapter.
7. End with an outro that resolves the hook (callback to the first line).
8. Write in the user's language. No fake HUDs, no "LOADING", no filler words.

## QA checklist (look at contact.png with read_image)
- every text fully visible, nothing clipped, no overlaps, strong contrast
- each frame has one clear focal point; images are not stretched/blurry
- final: ffprobe shows correct size/fps, audio stream present, duration as planned
