# Silent Microphone Check Implementation Plan

> **For agentic workers:** Use executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The room page notices a microphone that delivers nothing but digital silence, restarts it once by itself and says so if that did not help; the lobby shows the microphone's level, so a dead or wrong microphone is seen before the call.

**Status: completed 2026-12-29**

**Tech Stack:** Plain JavaScript and CSS in `resources/public/room.html`, `resources/public/app.css` and `resources/public/i18n.js`; Web Audio (`AnalyserNode`); livekit-client 2.22.3 (vendored; `LocalTrack.restartTrack`); Playwright via `lgx e2e`. No server change.

---

## Design

### The problem

On macOS, probably in Safari, the other side sometimes hears nothing from
the start of a call, and picking a microphone in the settings brings the
sound back. Not reproduced, and the cause is not confirmed. The leading
suspect:

- Safari captures through Apple's voice-processing unit whenever echo
  cancellation is on, which is the default. While that unit starts, the
  track is live and delivers exact zeros; another project measured about
  2.5 s (https://github.com/SkillfulAgents/Gamut/pull/2283).
- WebKit's own watchdog checks that buffers keep arriving, not that they
  hold sound (`CoreAudioCaptureUnit::verifyIsCapturing`). A capture stuck
  on zeros would raise no event the page could react to.
- Picking a device calls `restartTrack`, which rebuilds the capture.

So the page looks at the sound itself. The check helps whatever produces
the zeros, in any browser. It does **not** help when the wrong microphone
is open and works; the lobby's level is what shows that.

### What the person sees

- **Lobby:** a thin level bar under the Microphone picker, on every
  device, moving with the voice. It is hidden while nothing is measured:
  the microphone is off, there is none, or the browser has not let the
  page's audio start yet (below). An empty bar therefore always means
  "on, and silent".
- **Lobby, still silent after the restart:** a line under the pickers:
  "No sound from your microphone. Check it or pick another one."
- **Call, still silent after the restart:** the same sentence in the
  status line while the other person is there. Alone, the line keeps
  saying who we wait for, with the link to send.
- Either message goes away by itself as soon as there is any sound, when
  the microphone is turned off, or when another one is picked.
- The automatic restart itself says nothing.

Out of scope: a level meter in the call; following the system's default
microphone when it changes; remembering a chosen microphone; turning echo
cancellation off (people on speakers would echo); a microphone first
acquired in the call by someone who joined without one (it never enters
`lobby.tracks`, so the pickers do not see it today either).

### What counts as silent

Every sample is exactly `0` for 5 s in a row. A quiet room is not silent:
a working microphone has a noise floor. 5 s is twice the start-up silence
measured in Safari, so a normal start is not mistaken for a dead one.

Measured on 2026-12-29 in headless Chromium with the vendored client: the
fake microphone beeps with at most 0.5 s of zeros in between; a track that
is muted, or fed through a gain of 0, reads exact zeros; a restarted track
reads sound again.

A false alarm (a headset muted by its own switch gives zeros too) costs
one restart of about a second and a sentence that is true.

### The check: `micCheck`

One object and a few functions in a new section of `room.html`,
`// ---- microphone check ----`, between the lobby and blur sections.

```js
const MIC_TICK = 100;          // ms between two looks
const MIC_SILENT = 50;         // looks in a row with nothing but zeros: 5 s
const MIC_CALL = 200;          // looks a healthy microphone gets in a call: 20 s
const micCheck = {
  ctx: null, analyser: null, samples: null,
  source: null, track: null,   // the MediaStreamTrack being read, and its node
  timer: null,
  zeros: 0,                    // looks in a row with nothing but zeros
  left: 0,                     // healthy looks left before a call's check ends
  restarted: false,            // the one automatic restart is spent
  silent: false,               // the message is up
};
```

Functions:

- `watchMic()` starts a fresh check: `zeros = 0`, `left = MIC_CALL`,
  `restarted = false`, message down. It creates the `AudioContext` and an
  `AnalyserNode` (`fftSize` 8192, about 170 ms at 48 kHz, so looks 100 ms
  apart miss nothing) the first time, resumes the context, and starts the
  interval if it is not running. No `AudioContext`, or no audio track:
  it does nothing, and the bar stays hidden. The context is made once and
  kept for the page's life.
- `lookAtMic()` is one tick:
  1. **Not measurable** → `zeros = 0`, message down, bar hidden, return.
     That is: no audio track; `track.isMuted`; `busy.audio`;
     `lobby.switching`; a join in progress (`lobby.joining &&
     !window.call.joined`, the guard `switchDevice` uses); the context is
     not `running`; or the `MediaStreamTrack` itself is `muted` (the
     browser's own microphone switch, which a restart must not override).
     `left` does not count down here, so someone who joins muted is still
     checked once they unmute.
  2. The track's `mediaStreamTrack` is not the one being read (first look,
     or a restart replaced it) → disconnect the old source, connect a new
     `createMediaStreamSource`, `zeros = 0`, return. If connecting throws
     (Firefox can refuse a different sample rate), stop the check.
  3. Read the samples (`getFloatTimeDomainData`), draw the bar.
  4. Any non-zero sample → `zeros = 0`, message down. In a call, `left`
     goes down by one, and at 0 the check stops.
  5. All zeros → `zeros += 1`. At `MIC_SILENT`: if `restarted` is false,
     set it and restart; otherwise put the message up.
- `stopMicCheck()` clears the interval, disconnects the source, suspends
  the context, hides the bar.

Looks are counted, not clock time, so a sleeping laptop or a throttled
background tab makes the check slower. Looks spread out by a throttled tab
miss sound between them, which does not matter: a working microphone's
noise floor shows in every look.

**The restart** goes through `switchDevice(Track.Kind.Audio, { deviceId:
{ exact: id } })` with the id of the device in use: the request the picker
makes, which is known to bring the sound back, and it cannot land on
another microphone. `switchDevice` already serialises with mute, blur and
joining, and revives the old device if the new capture fails. It gets a
third parameter, `byHand = true`; the check passes `false`, which

- skips "Could not switch microphone.": the person switched nothing. If
  the restart failed the capture is dead, reads zeros, and the check's own
  message follows 5 s later;
- does not start a fresh check. A switch by hand of the microphone does
  call `watchMic()` when it is done, so the new device gets its own check
  and its own restart. Without this difference a dead microphone would be
  restarted for ever.

With no `deviceId` in the settings, the check passes `{}`, and
`restartTrack({})` asks for the default device.

**When a check starts:**

- the lobby has its tracks (`acquireTracks` done). In the lobby it has no
  end: the bar needs it.
- the call is up (`joined = true`).
- the other side's audio arrives (`TrackSubscribed`, audio) while joined:
  the page starts playing sound then, and Safari's voice processing spans
  the microphone and the speakers. Not while the message is already up: a
  microphone known to be dead is not restarted, nor its message taken
  down, each time the other side comes back.
- the microphone was switched by hand.

In a call it ends after 20 s of a healthy microphone, so no audio graph
runs through a whole call. While the message is up it goes on, or the
message could never go away.

**Starting audio without a click.** A browser may keep an `AudioContext`
suspended until the person has clicked or typed. Listeners on `click` and
`keydown` on the document resume it while a check is running. Until then
the bar is hidden and nothing is called silent. Clicking Join is a click,
so the call's check always runs.

### The message in the call

`refreshStatus(room)` decides the status line; it gains one case: alone →
waiting; else `micCheck.silent` → the sentence; else sharing; else
nothing. `setMicSilent(on)` returns at once if nothing changes, sets the
flag, toggles the lobby's line, and calls `refreshStatus` when joined and
not reconnecting ("Reconnecting…" must not be overwritten; `Reconnected`
calls `refreshStatus` anyway).

### The level

`level = clamp((dB + 60) / 50, 0, 1)` of the RMS of the samples: -60 dBFS
is empty, -10 dBFS is full. Written as `--level` on the bar, which scales
its fill.

```html
<label><span data-i18n>Microphone</span> <select id="mic-select"></select>
  <span id="mic-level" class="level" aria-hidden="true"></span></label>
```

- `.level`: block, 4 px high, 6 px above, rounded, `background:
  var(--line)`, `visibility: hidden` unless `data-on`, so nothing moves
  when it comes and goes. `::before` is the fill: `background:
  var(--call)`, `transform: scaleX(var(--level, 0))`, origin left, a
  100 ms linear transition (none under `prefers-reduced-motion`).
- `.devices` gets `align-items: start`, so the two pickers stay level.
- After `.devices`: `<p id="mic-silent" class="notice" role="status"
  data-i18n hidden>`. Its own element: `#notice` belongs to other messages
  that must not be overwritten.
- `aria-hidden` on the bar: it changes ten times a second, and the message
  carries its meaning.

### Testing

A new spec, `e2e/tests/microphone.spec.js`, with a new helper in
`helpers.js`:

`fakeMic({ dead = 0 })`, an `init` for `openLobby`/`joinAs`. It wraps
`getUserMedia`: for a request with audio, the real audio track is stopped
and replaced by an oscillator through a gain into a
`MediaStreamAudioDestinationNode`, with `getSettings` reporting the real
track's `deviceId`. The first `dead` requests get a gain of 0. The page
gets `window.fakeMic = { asks, silence() }`: how many times audio was
asked for, and a way to silence the capture in use. Video passes through.

No test reproduces Safari. They prove the page's reaction to zeros; the
real fault needs the Mac (Task 4).

## File Structure

- `resources/public/room.html` — modify: the bar and the message in the
  lobby's markup; the "microphone check" section; `byHand` in
  `switchDevice`; `refreshStatus`; the calls to `watchMic()`.
- `resources/public/app.css` — modify: `.level`, `.devices` alignment,
  reduced motion.
- `resources/public/i18n.js` — modify: the sentence in Russian.
- `e2e/tests/helpers.js` — modify: `fakeMic`.
- `e2e/tests/microphone.spec.js` — create.
- `docs/KNOWLEDGE.md`, `docs/ROADMAP.md` — modify.

Commands, from the repository root (if `lgx` or `go` is missing or old on
this machine, see "Dev tooling gotchas" in `docs/KNOWLEDGE.md`; check that
the build printed `built ...` before trusting a test run):

- One spec: `lgx build && (cd e2e && npx playwright test microphone)`
- Everything: `lgx e2e`, `lgx test`, `lgx i18n-check`
- Once, if `e2e/node_modules` is missing: `lgx e2e-setup`

Work on a branch, `silent-microphone-check`, not on master.

---

### Task 1: The level in the lobby

**Files:**
- Modify: `resources/public/room.html`
- Modify: `resources/public/app.css`
- Modify: `e2e/tests/helpers.js`
- Create: `e2e/tests/microphone.spec.js`

- [x] **Step 1: Add the `fakeMic` helper** as described under Testing.

- [x] **Step 2: Write the failing tests** ("the lobby" describe)
  - *The level follows the microphone:* with `fakeMic()`, `#mic-level` is
    visible and its `--level` goes above 0.5; after `fakeMic.silence()` it
    falls to 0 and the bar stays visible.
  - *No level while the microphone is off:* click `#mic-preview`, the bar
    is hidden; click again, it is visible.

- [x] **Step 3: Run them to see them fail**
  Run: `lgx build && (cd e2e && npx playwright test microphone)`
  Expected: FAIL, `#mic-level` not found.

- [x] **Step 4: Implement**
  The markup and CSS of the bar. The `micCheck` object, `watchMic()`,
  `stopMicCheck()`, and `lookAtMic()` steps 1 to 3 (the zeros come in
  Task 2). Call `watchMic()` in `startLobby`'s chain right after
  `acquireTracks()`. Resume on `click` and `keydown`. Leave the call for
  Task 3: until then, stop the check when `joined` becomes true.

- [x] **Step 5: Run the tests, and the lobby's neighbours**
  Run: `lgx build && (cd e2e && npx playwright test microphone lobby mobile camera)`
  Expected: PASS

- [x] **Step 6: Commit**
  `git commit -m "Lobby: the microphone's level under its picker"`

### Task 2: A silent microphone in the lobby restarts once

**Files:**
- Modify: `resources/public/room.html`
- Modify: `resources/public/i18n.js`
- Modify: `e2e/tests/microphone.spec.js`

- [x] **Step 1: Write the failing tests**
  - *A dead microphone is restarted, and nothing is said:* `fakeMic({
    dead: 1 })`; `asks` becomes 2, the level goes above 0.5, `#mic-silent`
    is hidden, and `asks` is still 2 after another 6 s.
  - *Still dead: the lobby says so until another one is picked:*
    `fakeMic({ dead: 2 })`; `#mic-silent` appears, `asks` is 2; pick the
    last option of `#mic-select`; the message goes, `asks` is 3.
  - *A microphone that is off is left alone:* `fakeMic({ dead: 1 })`,
    click `#mic-preview` at once; after 7 s `asks` is 1 and `#mic-silent`
    is hidden.
  - *A working one is left alone:* `fakeMic()`; after 7 s `asks` is 1.

- [x] **Step 2: Run them to see them fail**
  Run: `lgx build && (cd e2e && npx playwright test microphone)`
  Expected: the first two FAIL (`asks` stays 1).

- [x] **Step 3: Implement**
  `lookAtMic()` steps 4 and 5, `setMicSilent()` (the lobby half), the
  `#mic-silent` line, `byHand` in `switchDevice`, `watchMic()` after a
  switch of the microphone by hand. The Russian: "Микрофон не передаёт
  звук. Проверьте его или выберите другой."

- [x] **Step 4: Run the tests and the sentence check**
  Run: `lgx build && (cd e2e && npx playwright test microphone lobby camera i18n) && lgx i18n-check`
  Expected: PASS, no sentence listed

- [x] **Step 5: Commit**
  `git commit -m "Lobby: a silent microphone is restarted once, then reported"`

### Task 3: The same in a call

**Files:**
- Modify: `resources/public/room.html`
- Modify: `e2e/tests/microphone.spec.js`

- [x] **Step 1: Write the failing tests** ("in a call" describe; alice
  joins with `fakeMic()`, bob without)
  - *It dies after joining: restarted, then reported.* `silence()`;
    alice's `asks` becomes 2 and bob's inbound audio packets keep growing.
    `silence()` again: `#status` shows the sentence. Alice clicks `#mic`:
    the sentence goes.
  - *The check runs, then ends:* once bob has arrived, alice's
    `micCheck.ctx.state` is `running`; within 30 s it is `suspended`, and
    `asks` is 1.

- [x] **Step 2: Run them to see them fail**
  Run: `lgx build && (cd e2e && npx playwright test microphone)`
  Expected: both new tests FAIL: `asks` stays 1, and the context is
  already `suspended` when bob arrives.

- [x] **Step 3: Implement**
  Replace Task 1's stop on join with `watchMic()`; call it again on
  `TrackSubscribed` of audio when joined and `micCheck.silent` is false; the `left` count-down; the case
  in `refreshStatus` and the call half of `setMicSilent()`.

- [x] **Step 4: Run everything**
  Run: `lgx e2e && lgx test && lgx i18n-check`
  Expected: PASS

- [x] **Step 5: Commit**
  `git commit -m "Call: a silent microphone is restarted once, then reported"`

### Task 4: Docs

**Files:**
- Modify: `docs/KNOWLEDGE.md`
- Modify: `docs/ROADMAP.md`
- Modify: `docs/plans/2026-12-29-1202-silent-microphone-check.md`

- [x] **Step 1: KNOWLEDGE**, beside the other capture facts, each marked
  with how it is known:
  - Read in WebKit's source on 2026-12-29: Safari has no microphone with
    the id `default` and tries the system default first; it captures
    through the voice-processing unit while echo cancellation is on; its
    watchdog counts buffers, not sound; it has no `voiceIsolation`.
  - Reported by others, not tried here: about 2.5 s of zeros at the start
    of a capture in Safari on macOS.
  - Verified in Chromium: `restartTrack` with an exact id that does not
    exist leaves the track `ended`; muted tracks read exact zeros.

- [x] **Step 2: ROADMAP**, a "Done" entry under "After v1": what the check
  does, and that the fault it is for has not been reproduced. To try on
  the Mac: Safari with the built-in microphone, with AirPods, and with an
  iPhone nearby; does the bar move, and is a dead start repaired without
  touching the picker?

- [x] **Step 3: Mark this plan completed**, with a short summary of what
  differed from it.

- [x] **Step 4: Commit**
  `git commit -m "Docs: the silent microphone check"`

---

## Completion summary

Built as designed: the level bar in the lobby, one automatic restart after
5 s of exact zeros, the message if that did not help, and the same check
early in a call. Eight browser tests in `e2e/tests/microphone.spec.js`.
Not tried in Safari or on a Mac: whether this repairs the real fault is
open.

Verification: `lgx test` and `lgx i18n-check` pass. The browser suite ran
with `--fully-parallel`: 89 passed, and 3 blur specs timed out on a machine
at a load of 23. Run alone with one worker those 3 pass, on this branch and
on master alike.

Deviations: none that change the design. A microphone whose restart failed
is `ended` and still counts as silent, on purpose, so it ends in the
message (a review suggested leaving it out).

What the plan could have specified better: that a test must wait for the
message to be visible before it reads its text (the sentence is in the
markup all along), and for the other side's audio before it silences a
microphone in a call.
