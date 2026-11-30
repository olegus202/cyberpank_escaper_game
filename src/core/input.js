/**
 * Keyboard + touch input.
 * Actions: left / right / jump / slide / pause / confirm.
 */
export class Input {
  constructor(canvas, handlers = {}) {
    this.handlers = handlers;
    this.canvas = canvas;
    this.enabled = true;
    this.swipe = null;
    this.pointerStart = null;

    this.onKeyDown = this.onKeyDown.bind(this);
    this.onPointerDown = this.onPointerDown.bind(this);
    this.onPointerMove = this.onPointerMove.bind(this);
    this.onPointerUp = this.onPointerUp.bind(this);

    window.addEventListener("keydown", this.onKeyDown, { passive: false });
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerUp);
  }

  setEnabled(value) {
    this.enabled = value;
    if (!value) {
      this.pointerStart = null;
      this.swipe = null;
    }
  }

  emit(action) {
    const fn = this.handlers[action];
    if (fn) fn();
  }

  onKeyDown(event) {
    const target = event.target;
    const tag = target && target.tagName;
    // let form controls (volume sliders, switches, buttons) handle their own keys
    if (tag === "INPUT" || tag === "BUTTON" || tag === "SELECT" || tag === "TEXTAREA") {
      if (event.code === "Escape") this.emit("pause");
      return;
    }
    if (event.repeat) {
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(event.code)) {
        event.preventDefault();
      }
      return;
    }
    const code = event.code;
    let handled = true;
    switch (code) {
      case "ArrowLeft":
      case "KeyA":
        this.emit("left");
        break;
      case "ArrowRight":
      case "KeyD":
        this.emit("right");
        break;
      case "ArrowUp":
      case "KeyW":
      case "Space":
        this.emit("jump");
        break;
      case "ArrowDown":
      case "KeyS":
        this.emit("slide");
        break;
      case "Escape":
      case "KeyP":
        this.emit("pause");
        break;
      case "Enter":
      case "NumpadEnter":
        this.emit("confirm");
        break;
      default:
        handled = false;
    }
    if (handled && code !== "Escape") event.preventDefault();
  }

  onPointerDown(event) {
    if (!this.enabled) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    this.pointerStart = {
      x: event.clientX,
      y: event.clientY,
      time: performance.now(),
      id: event.pointerId,
    };
    this.swipe = { used: false };
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      /* not all pointers support capture */
    }
  }

  onPointerMove(event) {
    if (!this.enabled || !this.pointerStart || !this.swipe || this.swipe.used) return;
    if (event.pointerId !== this.pointerStart.id) return;
    const dx = event.clientX - this.pointerStart.x;
    const dy = event.clientY - this.pointerStart.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    const threshold = 26;
    if (Math.max(absX, absY) < threshold) return;

    this.swipe.used = true;
    if (absX > absY) {
      this.emit(dx > 0 ? "right" : "left");
    } else {
      this.emit(dy > 0 ? "slide" : "jump");
    }
    // allow chained swipes without lifting the finger
    this.pointerStart = {
      x: event.clientX,
      y: event.clientY,
      time: performance.now(),
      id: event.pointerId,
    };
  }

  onPointerUp(event) {
    if (!this.pointerStart) return;
    if (event.pointerId !== this.pointerStart.id) return;
    const dt = performance.now() - this.pointerStart.time;
    const dx = event.clientX - this.pointerStart.x;
    const dy = event.clientY - this.pointerStart.y;
    const tap = Math.max(Math.abs(dx), Math.abs(dy)) < 14 && dt < 300;
    if (tap && this.handlers.tap) this.handlers.tap();
    this.pointerStart = null;
    this.swipe = null;
  }

  destroy() {
    window.removeEventListener("keydown", this.onKeyDown);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerUp);
  }
}
