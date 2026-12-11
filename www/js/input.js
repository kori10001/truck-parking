// All player input: 4 touch/controller schemes, plus keyboard for testing on a PC.
//
// Schemes:
//   controller   - gamepad: left stick steers (analog), RT gas, LT brake,
//                  RB/LB move the gear selector, X parking brake, Y camera, Start pause
//   wheel        - drag the on-screen steering wheel; it stays where you leave it
//   arrows       - hold left/right; steering returns to centre when you let go
//   arrowsWheel  - left/right turn the on-screen wheel, which stays where it is
//
// Output each frame: steer (-1..1, + = left), throttle (0..1), brake (0..1),
// plus one-shot actions via callbacks.

const $ = (s) => document.querySelector(s);

export class Input {
  constructor(actions) {
    this.actions = actions; // { selector(dir|pos), park(), camera(), mirrors(), pause(), confirm() }
    this.scheme = "wheel";
    this.turns = 3; // steering wheel turns lock to lock
    this.wheelReturn = "moving"; // "off" | "moving" | "always": does the wheel recentre by itself?
    this.wheelHeld = false;      // a finger is on the on-screen wheel
    this.wheelDeg = 0;
    this.ctl = { left: false, right: false, padSteer: null, keyTurn: false, held: false };
    this.pedalCtl = { gas: { analog: true, target: 0 }, brake: { analog: true, target: 0 } };
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.keys = new Set();
    this.held = { left: false, right: false };
    this.pedal = { gas: 0, brake: 0 }; // analog touch pedals, 0..1
    this.padPrev = [];
    this.padSeen = false;
    this._bindTouch();
    this._bindKeys();
  }

  get maxWheelDeg() { return (this.turns / 2) * 360; }

  setScheme(s) {
    this.scheme = s;
    const hud = $("#hud");
    hud.classList.remove("scheme-controller", "scheme-wheel", "scheme-arrows", "scheme-arrowsWheel");
    hud.classList.add("scheme-" + s);
  }

  reset() {
    this.wheelDeg = 0;
    this.steer = 0;
    this.throttle = this.brake = 0;
    for (const k in this.held) this.held[k] = false;
    this.pedal.gas = this.pedal.brake = 0;
  }

  _hold(el, key) {
    const on = (e) => { e.preventDefault(); this.held[key] = true; el.classList.add("held"); };
    const off = () => { this.held[key] = false; el.classList.remove("held"); };
    el.addEventListener("pointerdown", on);
    el.addEventListener("pointerup", off);
    el.addEventListener("pointercancel", off);
    el.addEventListener("pointerleave", off);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  // Analog pedal: the higher up you press, the harder. Slide your finger to modulate.
  _pedal(el, key) {
    const fill = document.createElement("div");
    fill.className = "pedal-fill";
    el.appendChild(fill);
    let id = null;
    const set = (e) => {
      const r = el.getBoundingClientRect();
      const frac = (r.bottom - e.clientY) / r.height; // 0 at the bottom edge, 1 at the top
      this.pedal[key] = Math.max(0.12, Math.min(1, 0.12 + frac * 1.0));
      fill.style.height = `${this.pedal[key] * 100}%`;
    };
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      id = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      el.classList.add("held");
      set(e);
    });
    el.addEventListener("pointermove", (e) => { if (e.pointerId === id) set(e); });
    const off = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      this.pedal[key] = 0;
      fill.style.height = "0";
      el.classList.remove("held");
    };
    el.addEventListener("pointerup", off);
    el.addEventListener("pointercancel", off);
    el.addEventListener("lostpointercapture", off);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  _bindTouch() {
    this._hold($("#leftBtn"), "left");
    this._hold($("#rightBtn"), "right");
    this._pedal($("#gasPedal"), "gas");
    this._pedal($("#brakePedal"), "brake");
    $("#centerBtn").addEventListener("click", () => { this.wheelDeg = 0; });

    // draggable steering wheel
    const wrap = $("#wheelWrap");
    let active = null, lastAng = 0, lastTap = 0;
    const angleAt = (e) => {
      const r = wrap.getBoundingClientRect();
      return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI;
    };
    wrap.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      active = e.pointerId;
      this.wheelHeld = true;
      lastAng = angleAt(e);
      try { wrap.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      const now = performance.now();
      if (now - lastTap < 300) this.wheelDeg = 0; // double tap: centre
      lastTap = now;
    });
    wrap.addEventListener("pointermove", (e) => {
      if (e.pointerId !== active) return;
      const a = angleAt(e);
      let d = a - lastAng;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      lastAng = a;
      // screen clockwise = steer right = negative
      this.wheelDeg = Math.max(-this.maxWheelDeg, Math.min(this.maxWheelDeg, this.wheelDeg - d));
    });
    const end = (e) => { if (e.pointerId === active) { active = null; this.wheelHeld = false; } };
    wrap.addEventListener("pointerup", end);
    wrap.addEventListener("pointercancel", end);

    document.querySelectorAll("[data-sel]").forEach((b) =>
      b.addEventListener("click", () => this.actions.selector(b.dataset.sel))
    );
    $("#parkBtn").addEventListener("click", () => this.actions.park());
  }

  _bindKeys() {
    window.addEventListener("keydown", (e) => {
      if (this.keys.has(e.code)) return;
      this.keys.add(e.code);
      const a = this.actions;
      if (e.code === "KeyE" || e.code === "PageUp") a.selector(+1);
      if (e.code === "KeyQ" || e.code === "PageDown") a.selector(-1);
      if (e.code === "Space") a.park();
      if (e.code === "KeyC") a.camera();
      if (e.code === "KeyM") a.mirrors();
      if (e.code === "Escape" || e.code === "KeyP") a.pause();
      if (e.code === "Enter") a.confirm();
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => this.keys.clear());
  }

  _pad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  // How the steering wheel angle moves during dt with the given controls held, at the given
  // speed (m/s, signed). Pure: the game uses it every frame, and the path prediction uses it to
  // simulate the wheel ahead (self-centring, arrows still held...), so the lines match reality.
  advanceWheel(wheelDeg, dt, speed, ctl) {
    const max = this.maxWheelDeg;
    const { left, right, padSteer, keyTurn, held } = ctl;
    if (padSteer !== null && (this.scheme === "controller" || padSteer !== 0)) {
      wheelDeg = padSteer * max;
    } else if (this.scheme === "arrows") {
      // like a keyboard in a car game: steer while held, self-centre when released
      const rate = max * 1.1; // deg/s
      if (left && !right) wheelDeg = Math.min(max, wheelDeg + rate * dt);
      else if (right && !left) wheelDeg = Math.max(-max, wheelDeg - rate * dt);
      else {
        const back = max * 1.6 * dt;
        wheelDeg = Math.abs(wheelDeg) <= back ? 0 : wheelDeg - Math.sign(wheelDeg) * back;
      }
    } else if (this.scheme === "arrowsWheel" || keyTurn) {
      // arrows turn the wheel
      const rate = 360; // deg/s, like turning a real wheel hand over hand
      if (left && !right) wheelDeg = Math.min(max, wheelDeg + rate * dt);
      if (right && !left) wheelDeg = Math.max(-max, wheelDeg - rate * dt);
    }

    // Self-centring (setting) for the on-screen wheel, when nobody is turning it.
    // "moving" works like a real truck's caster: the faster you go, the quicker it comes back
    // (a bit weaker in reverse). "always" returns at a steady pace even when standing still.
    const touching = held || left || right;
    const wheelScheme = this.scheme === "wheel" || this.scheme === "arrowsWheel";
    if (wheelScheme && !touching && (padSteer === null || padSteer === 0) && this.wheelReturn !== "off") {
      const v = Math.abs(speed);
      const rate = this.wheelReturn === "always" ? 300 : Math.min(540, v * (speed >= 0 ? 160 : 100));
      const back = rate * dt;
      wheelDeg = Math.abs(wheelDeg) <= back ? 0 : wheelDeg - Math.sign(wheelDeg) * back;
    }
    return Math.max(-max, Math.min(max, wheelDeg));
  }

  // Called every frame with the real frame time and the truck's speed (m/s, signed)
  update(dt, speed = 0) {
    const k = this.keys;
    const kLeft = k.has("ArrowLeft") || k.has("KeyA");
    const kRight = k.has("ArrowRight") || k.has("KeyD");
    const left = this.held.left || kLeft;
    const right = this.held.right || kRight;

    const kGas = k.has("ArrowUp") || k.has("KeyW") ? 1 : 0;
    const kBrk = k.has("ArrowDown") || k.has("KeyS") ? 1 : 0;
    let gas = kGas, brk = kBrk;

    // ---- gamepad ----
    const pad = this._pad();
    let padSteer = null;
    if (pad) {
      this.padSeen = true;
      const btn = (i) => pad.buttons[i] || { pressed: false, value: 0 };
      const x = pad.axes[0] || 0;
      const dz = 0.08;
      if (Math.abs(x) > dz) {
        const m = (Math.abs(x) - dz) / (1 - dz);
        padSteer = -Math.sign(x) * (0.4 * m + 0.6 * m * m * m); // fine control near centre
      } else if (this.scheme === "controller") padSteer = 0;
      gas = Math.max(gas, btn(7).value);
      brk = Math.max(brk, btn(6).value);
      const edge = (i) => btn(i).pressed && !this.padPrev[i];
      if (edge(5)) this.actions.selector(+1);
      if (edge(4)) this.actions.selector(-1);
      if (edge(2)) this.actions.park();
      if (edge(3)) this.actions.camera();
      if (edge(8)) this.actions.mirrors();
      if (edge(9)) this.actions.pause();
      if (edge(0)) this.actions.confirm();
      if (edge(12)) this.actions.selector("D");
      if (edge(13)) this.actions.selector("R");
      this.padPrev = pad.buttons.map((b) => b.pressed);
    }

    // ---- steering per scheme ----
    this.ctl = { left, right, padSteer, keyTurn: kLeft || kRight, held: this.wheelHeld };
    this.wheelDeg = this.advanceWheel(this.wheelDeg, dt, speed, this.ctl);
    this.steer = this.wheelDeg / this.maxWheelDeg;

    this.pedalCtl = {
      gas: (this.pedal.gas > 0 || (pad && btnAnalog(pad, 7))) ? { analog: true, target: Math.max(this.pedal.gas, gas) } : { analog: false, target: gas },
      brake: (this.pedal.brake > 0 || (pad && btnAnalog(pad, 6))) ? { analog: true, target: Math.max(this.pedal.brake, brk) } : { analog: false, target: brk },
    };
    [this.throttle, this.brake] = this.advancePedals(this.throttle, this.brake, dt, this.pedalCtl);
  }

  // Pure pedal response (also used by the path prediction):
  // keyboard keys are on/off, so they ramp like a foot; touch pedals and triggers are analog
  advancePedals(throttle, brake, dt, ctl) {
    const rampUp = (cur, target, up, down) => (target > cur ? Math.min(target, cur + up * dt) : Math.max(target, cur - down * dt));
    const smooth = (cur, target) => cur + (target - cur) * Math.min(1, dt * 12);
    throttle = ctl.gas.analog ? smooth(throttle, ctl.gas.target) : rampUp(throttle, ctl.gas.target, 1.0, 5);
    brake = ctl.brake.analog ? smooth(brake, ctl.brake.target) : rampUp(brake, ctl.brake.target, 3, 6);
    return [throttle, brake];
  }
}

function btnAnalog(pad, i) {
  const b = pad.buttons[i];
  return b && b.value > 0.01;
}
