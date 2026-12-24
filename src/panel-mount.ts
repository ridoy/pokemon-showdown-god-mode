// Mounts the calc panel over the battle room's chat/log and provides a toggle to
// swap between the two. The panel is shown only while a battle is active.
import { CalcPanel } from "./calc-panel";
import { hasActiveBattle, readSnapshot, snapshotSignature } from "./battle-state";

const POLL_MS = 800;

export class PanelMount {
  private panel: CalcPanel;
  private showCalc: boolean;
  private lastSig: string | null;
  private curLog: HTMLElement | null;
  private _mounted: boolean;
  private toggleBtn: HTMLButtonElement;
  private wrap: HTMLDivElement;

  constructor() {
    this.panel = new CalcPanel();
    this.showCalc = false;
    this.lastSig = null;
    this.curLog = null;
    this._mounted = false;

    this.toggleBtn = document.createElement("button");
    this.toggleBtn.className = "godmode-toggle";
    this.toggleBtn.textContent = "Calc";
    this.toggleBtn.addEventListener("click", () => this._toggle());

    this.wrap = document.createElement("div");
    this.wrap.className = "godmode-wrap";
    this.wrap.appendChild(this.panel.el);
  }

  start(): void {
    this._ensureInDom();
    this._tick();
    setInterval(() => this._tick(), POLL_MS);
    window.addEventListener("resize", () => {
      if (this.curLog) this._mirror(this.curLog.getBoundingClientRect());
    });
  }

  private _ensureInDom(): void {
    if (this._mounted) return;
    document.body.appendChild(this.wrap);
    document.body.appendChild(this.toggleBtn);
    this._mounted = true;
    this._applyVisibility();
  }

  // Find the battle log of the currently-focused battle room (the visible one).
  private _findActiveBattleLog(): HTMLElement | null {
    const logs = document.querySelectorAll<HTMLElement>(".battle-log");
    for (const l of logs) {
      if (l.offsetParent !== null) return l; // rendered & visible
    }
    return null;
  }

  private _tick(): void {
    if (!hasActiveBattle()) {
      this._hideEverything();
      return;
    }
    const log = this._findActiveBattleLog();
    if (!log) {
      this._hideEverything();
      return;
    }
    this.curLog = log;
    this._mirror(log.getBoundingClientRect());

    const sig = snapshotSignature();
    if (sig !== this.lastSig) {
      this.lastSig = sig;
      this.panel.sync(readSnapshot());
    }

    // Must be an explicit value: setting `""` falls back to the stylesheet's
    // `.godmode-toggle { display: none }` and the button would stay hidden.
    this.toggleBtn.style.display = "block";
    this._applyVisibility();
  }

  // Mirror the log's on-screen box so the calc occupies the same space.
  private _mirror(rect: DOMRect): void {
    this.wrap.style.top = rect.top + "px";
    this.wrap.style.left = rect.left + "px";
    this.wrap.style.width = rect.width + "px";
    this.wrap.style.height = rect.height + "px";
    // Sit in the empty left side of the log's options bar (the "Battle Options"
    // button is right-aligned, so this avoids overlapping it).
    this.toggleBtn.style.top = rect.top + 4 + "px";
    this.toggleBtn.style.left = rect.left + 6 + "px";
  }

  private _toggle(): void {
    this.showCalc = !this.showCalc;
    this._applyVisibility();
  }

  // The panel is an opaque overlay on top of the log (we never hide the log
  // itself — doing so made the poll think the battle ended and caused flashing).
  private _applyVisibility(): void {
    if (this.showCalc && this.curLog) {
      this.wrap.style.display = "block";
      this.toggleBtn.textContent = "Log";
    } else {
      this.wrap.style.display = "none";
      this.toggleBtn.textContent = "Calc";
    }
  }

  private _hideEverything(): void {
    this.curLog = null;
    this.lastSig = null;
    this.toggleBtn.style.display = "none";
    this.wrap.style.display = "none";
  }
}
