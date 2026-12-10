// Engine, automated 12-speed gearbox (like ZF TraXon / Volvo I-Shift), brakes.
// Longitudinal only: gives the signed speed of the truck. No DOM code.

const G = 9.81;
const WHEEL_R = 0.5;            // m
const FINAL = 2.85;             // axle ratio
const RATIOS = [14.93, 11.64, 9.02, 7.04, 5.64, 4.4, 3.39, 2.65, 2.05, 1.6, 1.24, 1.0];
const REVERSE = 13.8;
const IDLE = 600, MAX_RPM = 2100;
const SHIFT_TIME = 0.5;         // s without drive torque during a shift
const SERVICE_BRAKE = 5.5;      // m/s^2 at full pedal
const PARK_BRAKE = 3.0;         // m/s^2
const COAST_DRAG = 0.55;         // m/s^2 engine braking in gear with the pedal released
const HOLD_SPEED = 0.15;        // m/s: below this with no gas, auto-hold keeps the truck still

const rpmFrom = (speed, ratio) => (Math.abs(speed) / WHEEL_R) * ratio * FINAL * 60 / (2 * Math.PI);

// Fraction of peak torque at a given rpm (flat 1000-1400, typical modern diesel)
function torqueCurve(rpm) {
  if (rpm < 1000) return 0.55 + 0.45 * Math.max(0, (rpm - IDLE) / 400);
  if (rpm <= 1400) return 1;
  return Math.max(0.45, 1 - ((rpm - 1400) / 700) * 0.55);
}

export class Drivetrain {
  constructor({ mass, torque }) {
    this.mass = mass;
    this.torque = torque;
    this.selector = "N";      // "R" | "N" | "D"
    this.gear = 0;            // index into RATIOS while in D
    this.rpm = IDLE;
    this.v = 0;               // m/s, + forward
    this.parkingBrake = true;
    this.shiftTimer = 0;
    this.message = "";
    this.messageTimer = 0;
    // heavier trucks pull away in 1st, light ones in 2nd
    this.startGear = mass > 20000 ? 0 : 1;
  }

  say(msg) {
    this.message = msg;
    this.messageTimer = 2.5;
  }

  // Selector: like a real one, direction changes only at standstill with the brake down
  select(pos, brakePressed) {
    if (pos === this.selector) return true;
    const changingDirection = pos !== "N" && this.selector !== "N";
    if (Math.abs(this.v) > 0.3 && pos !== "N") {
      this.say("Stop the truck before changing direction");
      return false;
    }
    if (pos !== "N" && !brakePressed && !this.parkingBrake && Math.abs(this.v) < 0.3 && changingDirection) {
      // allowed, but remind
    }
    this.selector = pos;
    this.gear = pos === "D" ? this.startGear : 0;
    this.shiftTimer = 0.3;
    return true;
  }

  togglePark() {
    if (!this.parkingBrake && Math.abs(this.v) > 0.5) {
      this.say("Too fast for the parking brake");
      return;
    }
    this.parkingBrake = !this.parkingBrake;
  }

  get gearLabel() {
    if (this.selector === "N") return "N";
    if (this.selector === "R") return "R1";
    return "D" + (this.gear + 1);
  }

  update(dt, throttle, brake) {
    if (this.messageTimer > 0) this.messageTimer -= dt;
    const dirSign = this.selector === "D" ? 1 : this.selector === "R" ? -1 : 0;
    const ratio = this.selector === "R" ? REVERSE : RATIOS[this.gear];
    let force = 0;

    // --- engine / gearbox ---
    if (this.shiftTimer > 0) this.shiftTimer -= dt;
    if (dirSign !== 0 && !this.parkingBrake && this.shiftTimer <= 0) {
      const wheelRpm = rpmFrom(this.v, ratio);
      const movingRightWay = this.v * dirSign >= -0.05;
      const slipping = wheelRpm < 900 || !movingRightWay; // clutch slips at low speed
      if (slipping) this.rpm += (750 + 600 * throttle - this.rpm) * Math.min(1, dt * 6);
      else this.rpm = Math.min(wheelRpm, MAX_RPM + 200); // clutch closed: engine locked to wheels
      const maxDrive = (this.torque * ratio * FINAL * 0.92) / WHEEL_R;
      if (throttle > 0.02) {
        // rev limiter: no more torque above max rpm
        const full = !slipping && wheelRpm >= MAX_RPM ? 0 : torqueCurve(this.rpm) * (throttle * throttle * 0.7 + throttle * 0.3);
        if (slipping && throttle < 0.9) {
          // manoeuvring: while the clutch slips, the pedal asks for a speed (like an AMT's
          // manoeuvring mode), so a light, steady touch gives a steady crawl
          const clutchSpeed = (880 / 60) * 2 * Math.PI * WHEEL_R / (ratio * FINAL); // just below clutch-closing speed
          const want = (throttle / 0.9) * clutchSpeed;
          const err = want - this.v * dirSign;
          force = dirSign * Math.max(0, Math.min(maxDrive * full + 1, err * this.mass * 1.2 + 0.08 * this.mass * G * 0.1));
        } else {
          force = dirSign * maxDrive * full;
        }
      }
      // automatic shifting (forward only)
      if (this.selector === "D" && !slipping) {
        const up = 1350 + 450 * throttle;
        if (this.rpm > up && this.gear < RATIOS.length - 1) {
          this.gear++;
          this.shiftTimer = SHIFT_TIME;
        } else if (this.rpm < 950 && this.gear > this.startGear) {
          this.gear--;
          this.shiftTimer = SHIFT_TIME * 0.6;
        }
      }
    } else {
      this.rpm += (IDLE + (dirSign === 0 ? throttle * 1200 : 0) - this.rpm) * Math.min(1, dt * 4);
    }

    // --- resistances and brakes ---
    const speed = Math.abs(this.v);
    const roll = 0.007 * this.mass * G;
    const aero = 0.5 * 1.2 * 9 * 0.6 * this.v * this.v;
    const coasting = dirSign !== 0 && throttle <= 0.02 ? COAST_DRAG : 0;
    let decel = (roll + aero) / this.mass + coasting + brake * SERVICE_BRAKE + (this.parkingBrake ? PARK_BRAKE : 0);
    const a = force / this.mass;
    let v = this.v + a * dt;
    // brakes and friction only ever slow down, never reverse the motion
    const s = Math.sign(v);
    const dv = decel * dt;
    if (Math.abs(v) <= dv && Math.abs(a * dt) <= dv) v = 0;
    else v -= s * dv;
    if (this.parkingBrake && Math.abs(v) < 0.05) v = 0;
    // auto-hold: no gas and (nearly) stopped = stay put, no foot on the brake needed
    if (throttle <= 0.02 && Math.abs(v) < HOLD_SPEED && Math.abs(this.v) < HOLD_SPEED) v = 0;
    if (this.parkingBrake && throttle > 0.5 && dirSign !== 0 && speed < 0.05) this.say("Release the parking brake");
    this.v = v;
    return v;
  }

  get kmh() {
    return Math.abs(this.v) * 3.6;
  }
}
