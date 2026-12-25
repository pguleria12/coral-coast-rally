// Mousepad (Mac trackpad / mouse) ring steering and Xbox controller support, matching Apex Karts.
//
// Mousepad: click the track to grab the ring (the pointer is captured so it can't run off the screen).
//   Hold the click = gas · slide sideways = steer · pull down = brake, then reverse once stopped ·
//   two-finger click (right button) = drift · Shift = nitro. Letting go re-centres the ring.
// Controller (Xbox One or any pad the browser reports with the standard layout):
//   RT or A = gas · LT or X = brake / reverse · left stick or D-pad = steer · B or RB = drift ·
//   Y or LB = nitro · View = back on track · Menu = start / pause menu. In menus the D-pad or stick
//   moves between buttons, A presses, B goes back.

export const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const DEAD = 0.12; // stick travel ignored at the centre; worn sticks do not come back to exactly zero
/** Stick travel to steering: nothing in the dead zone, gentle near the centre, full at the stop. */
export const curve = (x) => { const a = Math.min(1, Math.max(0, Math.abs(x) - DEAD) / (0.97 - DEAD)); return a ? Math.sign(x) * a ** 1.4 : 0; };
const trig = (x) => (x < 0.04 ? 0 : x);

/** One controller: analog steer (+1 left), gas and brake 0..1, drift/nitro held, plus button presses this frame. */
class PadState {
  constructor() { this.raw = null; this.down = []; this.hits = new Set(); this.steer = 0; this.gas = 0; this.brake = 0; this.drift = false; this.nitro = false; this.busy = false; }
  read(p) {
    this.hits.clear(); if (!p || p.index !== (this.raw && this.raw.index)) this.down = []; this.raw = p;
    if (!p) { this.steer = this.gas = this.brake = 0; this.drift = this.nitro = this.busy = false; return; }
    const v = (i) => (p.buttons[i] ? p.buttons[i].value : 0), is = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
    p.buttons.forEach((b, i) => { if (b.pressed && !this.down[i]) this.hits.add(i); this.down[i] = b.pressed; });
    this.busy = p.buttons.some((b) => b.pressed) || Math.abs(p.axes[0] || 0) > 0.3 || Math.abs(p.axes[1] || 0) > 0.3;
    this.steer = is(BTN.LEFT) || is(BTN.RIGHT) ? +is(BTN.LEFT) - +is(BTN.RIGHT) : -curve(p.axes[0] || 0);
    this.gas = Math.max(trig(v(BTN.RT)), v(BTN.A)); this.brake = Math.max(trig(v(BTN.LT)), v(BTN.X));
    this.drift = is(BTN.B) || is(BTN.RB); this.nitro = is(BTN.Y) || is(BTN.LB);
  }
  hit(b) { return this.hits.delete(b); }
  rumble(heavy, light, ms) {
    const cap = (x) => Math.min(1, Math.max(0, x)), a = this.raw && this.raw.vibrationActuator;
    try { if (a) a.playEffect('dual-rumble', { duration: ms, strongMagnitude: cap(heavy), weakMagnitude: cap(light) }).catch(() => {}); } catch (e) { /* no motors */ }
  }
}

export class Pads {
  constructor() { this.p = [new PadState(), new PadState()]; this.main = this.p[0]; this.used = false; this.unknown = false; this.count = 0; this.held = ''; this.next = 0; this.rest = 0; }
  /** Read the controllers; call once a frame. split = two players, each on their own pad. */
  poll(split) {
    const all = [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter((p) => p && p.connected), known = all.filter((p) => p.mapping === 'standard');
    this.unknown = !known.length && all.length > 0; const was = this.count; this.count = known.length;
    if (split) { this.p[0].read(known[0] || null); this.p[1].read(known[1] || null); this.main = this.p[0]; }
    else {
      // whichever pad is being used drives; otherwise stay on the last one
      const cur = this.p[0].raw, busy = (q) => q.buttons.some((b) => b.pressed) || Math.abs(q.axes[0] || 0) > 0.3 || Math.abs(q.axes[1] || 0) > 0.3;
      this.p[0].read(known.find(busy) || known.find((q) => cur && q.index === cur.index) || known[0] || null); this.p[1].read(null); this.main = this.p[0];
    }
    if (this.p[0].busy || this.p[1].busy) this.used = true;
    if (!this.count) this.used = false;
    return { connected: this.count > was, lost: this.count < was };
  }
  on(i = 0) { return !!this.p[i].raw; }
  /** Menu direction from D-pad or stick, repeating while held. */
  direction(now) {
    const p = this.main.raw; if (!p) return null; const is = (i) => p.buttons[i] && p.buttons[i].pressed, x = p.axes[0] || 0, y = p.axes[1] || 0;
    const d = is(BTN.UP) || y < -0.6 ? 'u' : is(BTN.DOWN) || y > 0.6 ? 'd' : is(BTN.LEFT) || x < -0.6 ? 'l' : is(BTN.RIGHT) || x > 0.6 ? 'r' : '';
    if (d === this.held && (!d || now < this.next)) return null;
    this.next = now + (d === this.held ? 150 : 380); this.held = d;
    return d === 'u' ? [0, -1] : d === 'd' ? [0, 1] : d === 'l' ? [-1, 0] : d === 'r' ? [1, 0] : null;
  }
  /** Vibrate player i's pad (heavy = slow motor, light = fast one), not more often than the last effect allows unless forced. */
  rumble(i, heavy, light, ms, force = false) {
    const now = performance.now(), P = this.p[i]; if (!P || !P.raw || (!force && now < (P.rest || 0))) return; P.rest = now + ms * 0.8; P.rumble(heavy, light, ms);
  }
}

/** Move the focus to the nearest visible button in a direction. */
export function moveFocus(panel, [dx, dy]) {
  const all = [...panel.querySelectorAll('button:not(:disabled)')].filter((b) => b.offsetParent !== null), from = document.activeElement;
  if (!all.length) return;
  if (!from || !all.includes(from)) { (panel.querySelector('.btns .go:not(:disabled), .row .go:not(:disabled)') || panel.querySelector('.go:not(:disabled)') || all[0]).focus(); return; }
  const a = from.getBoundingClientRect(); let best = null, cost = 1e9;
  for (const b of all) {
    if (b === from) continue; const r = b.getBoundingClientRect();
    const go = dx ? (dx > 0 ? r.left - a.right : a.left - r.right) : dy > 0 ? r.top - a.bottom : a.top - r.bottom; if (go < -4) continue;
    const off = dx ? Math.max(0, r.top - a.bottom, a.top - r.bottom) : Math.max(0, r.left - a.right, a.left - r.right), mid = dx ? Math.abs(r.top + r.bottom - a.top - a.bottom) : Math.abs(r.left + r.right - a.left - a.right);
    if (dx && off > 0) continue; // sideways stays on the same row
    const c = go + off * 2 + mid * 0.05; if (c < cost) { cost = c; best = b; }
  }
  if (best) { best.focus(); best.scrollIntoView({ block: 'nearest' }); }
}

const RING = 130; // pixels of pointer travel from centre to full lock, or to full brake
const LIFT = 0.3, BITE = 0.42; // pull-down where the gas closes, then where the brake starts

/**
 * Mouse / trackpad ring. Sideways movement pushes the ring's dot off centre and steers; holding the
 * button is gas. Pulling down closes the gas, then brakes (and reverses once stopped). Letting go centres it.
 * Browsers do not report a finger resting on a trackpad, so without the button held the dot centres once movement stops.
 */
export class Ring {
  constructor(canvas) {
    this.on = false; this.dot = 0; this.pull = 0; this.held = false; this.drift = false; this.idle = 0; this.at = [0, 0];
    this.active = () => false; this.onGrab = () => {};
    addEventListener('pointermove', (e) => { if (!this.on || !e.isPrimary || !this.active()) return; this.idle = 0;
      const touch = e.pointerType === 'touch', mx = touch ? e.clientX - this.at[0] : e.movementX, my = touch ? e.clientY - this.at[1] : e.movementY; this.at = [e.clientX, e.clientY];
      if (!this.held && !document.pointerLockElement) return; // a loose pointer wandering over the screen is not steering
      // coming back toward centre counts for more, so the wheel straightens quickly after a bend
      const x = (mx / RING) * (mx * this.dot < 0 ? 1.7 : 1), y = my / RING;
      this.dot = Math.max(-1, Math.min(1, x * this.dot < 0 && Math.abs(x) > Math.abs(this.dot) ? this.dot + x / 1.7 : this.dot + x));
      if (y < 0 || y * RING > 1.3 * Math.abs(mx)) this.pull = Math.max(0, Math.min(1, this.pull + y)); });
    canvas.addEventListener('pointerdown', (e) => { if (!e.isPrimary || e.pointerType === 'touch' || !this.active()) return;
      if (e.button === 2) { this.drift = true; return; } if (e.button !== 0) return;
      e.preventDefault(); this.onGrab(); this.held = true; this.idle = 0; this.at = [e.clientX, e.clientY]; this.dot = this.pull = 0; });
    canvas.addEventListener('contextmenu', (e) => { if (this.active()) e.preventDefault(); });
    addEventListener('pointerup', (e) => { if (e.button === 2) this.drift = false; else if (e.button === 0) { this.held = false; this.idle = 1; } });
    addEventListener('pointercancel', () => { this.held = this.drift = false; this.idle = 1; });
    addEventListener('blur', () => this.reset());
  }
  reset() { this.held = this.drift = false; this.dot = this.pull = 0; }
  /** Returns { steer (+1 left), throttle (-1..1) } for this frame, or null when the ring is not in use. */
  update(dt) {
    if (!this.on) return null;
    this.idle += dt; if (!this.held && this.idle > 0.18) this.dot *= Math.exp(-dt * 16);
    // without the button a pull lingers a little, so a swipe down is a dab of brake; small pulls leak away
    if (!this.held && this.idle > 0.5) this.pull *= Math.exp(-dt * 16); else if (this.pull < LIFT) this.pull *= Math.exp(-dt * 1.5);
    const brake = Math.min(1, Math.max(0, this.pull - BITE) / 0.45), m = Math.max(0, Math.abs(this.dot) - 0.06) / 0.94;
    return { steer: -Math.sign(this.dot) * m ** 1.25, throttle: brake > 0.05 ? -brake : this.held && this.pull < LIFT ? 1 : 0 };
  }
}
