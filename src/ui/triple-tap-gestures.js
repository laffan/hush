/**
 * The triple-tap gestures and what each one does — Settings → Shortcuts
 * → Triple taps assigns them; triple-tap-triggers.js runs them. Pure data,
 * so the settings window can import it without the app.
 *
 * A gesture is the tapped modifier, optionally with one other modifier
 * held down throughout: "Meta" is ⌘ tapped three times; "Shift+Meta" is
 * ⇧ held while ⌘ is tapped three times (ui/triple-tap.js). A `*5` suffix
 * makes it five taps: "Alt*5" is ⌥ tapped five times.
 *
 * Stored as `settings.tripleTaps`, action → gesture ("" = none). Each
 * gesture belongs to one action at most.
 */

export const TRIPLE_TAP_GESTURES = [
  { id: "Shift", label: "⇧ Shift ×3" },
  { id: "Alt", label: "⌥ Option ×3" },
  { id: "Meta", label: "⌘ Command ×3" },
  { id: "Control", label: "⌃ Control ×3" },
  { id: "Shift+Meta", label: "⇧ + ⌘ Command ×3" },
  { id: "Shift+Alt", label: "⇧ + ⌥ Option ×3" },
  { id: "Alt+Meta", label: "⌥ + ⌘ Command ×3" },
  { id: "Alt*5", label: "⌥ Option ×5" },
  { id: "Shift+Alt*5", label: "⇧ + ⌥ Option ×5" },
  { id: "Shift*5", label: "⇧ Shift ×5" },
  { id: "Meta*5", label: "⌘ Command ×5" },
  { id: "Control*5", label: "⌃ Control ×5" },
];

/** Gestures made of five taps rather than three. */
export const FIVE_TAP_SUFFIX = "*5";

export const TRIPLE_TAP_ACTIONS = [
  { id: "courier", label: "Courier" },
  { id: "writeNow", label: "Write Now" },
  { id: "campfire", label: "Campfire Cursor" },
  { id: "edgeLights", label: "Edge Lights" },
  // Write Now without the desk switch: the new document lands on the
  // desk in front. Last, so a gesture an older install already gave
  // another action stays with it.
  { id: "writeNowHere", label: "Write Now (this desk)" },
];

export const DEFAULT_TRIPLE_TAPS = Object.freeze({
  courier: "Shift",
  // Five taps, not three: Write Now opens a new document and can switch
  // desks, so it takes a gesture no one makes by accident.
  writeNow: "Alt*5",
  campfire: "Meta",
  edgeLights: "Shift+Meta",
  writeNowHere: "Shift+Alt*5",
});

const KNOWN = new Set(TRIPLE_TAP_GESTURES.map((g) => g.id));

/** Every action's gesture, stored values over the defaults; a gesture
 *  claimed twice stays with the first action that has it. */
export function readTripleTaps(settings) {
  const raw = settings?.tripleTaps && typeof settings.tripleTaps === "object" ? settings.tripleTaps : {};
  const out = {};
  const used = new Set();
  for (const { id } of TRIPLE_TAP_ACTIONS) {
    let g = typeof raw[id] === "string" ? raw[id] : DEFAULT_TRIPLE_TAPS[id];
    if (g && (!KNOWN.has(g) || used.has(g))) g = "";
    if (g) used.add(g);
    out[id] = g;
  }
  return out;
}

/** Assign `gesture` to `action`, taking it from whichever action had it. */
export function assignTripleTap(settings, action, gesture) {
  const next = { ...readTripleTaps(settings) };
  if (gesture) for (const k of Object.keys(next)) if (next[k] === gesture) next[k] = "";
  next[action] = gesture || "";
  return next;
}

/** The five-tap gestures some action has — the taps the detector waits
 *  past three for (ui/triple-tap.js), as the plain gesture ("Alt"). */
export function fiveTapBases(settings) {
  return Object.values(readTripleTaps(settings))
    .filter((g) => g.endsWith(FIVE_TAP_SUFFIX))
    .map((g) => g.slice(0, -FIVE_TAP_SUFFIX.length));
}
