// A small Chrome DevTools Protocol client over --remote-debugging-pipe, with
// no dependency: lanescope-browser's (test/e2e/cdp.ts) without what loads an
// extension, and with a double click.

import { spawn, type ChildProcess } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

interface Reply {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

export class Browser {
  private id = 0;
  private readonly pending = new Map<number, (r: Reply) => void>();
  private readonly listeners: Array<(event: Reply) => void> = [];
  private buffer = '';

  private constructor(
    private readonly chrome: ChildProcess,
    private readonly out: Writable,
    input: Readable,
  ) {
    input.on('data', (d: Buffer) => {
      this.buffer += d.toString('utf8');
      for (let at = this.buffer.indexOf('\0'); at >= 0; at = this.buffer.indexOf('\0')) {
        const m = JSON.parse(this.buffer.slice(0, at)) as Reply;
        this.buffer = this.buffer.slice(at + 1);
        if (m.id !== undefined) this.pending.get(m.id)?.(m);
        else for (const l of this.listeners) l(m);
      }
    });
  }

  static launch(chromePath: string, profile: string, extraArgs: string[] = []): Browser {
    const chrome = spawn(
      chromePath,
      ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1400,1000', ...extraArgs, 'about:blank'],
      { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
    );
    return new Browser(chrome, chrome.stdio[3] as Writable, chrome.stdio[4] as Readable);
  }

  async send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    const id = ++this.id;
    const reply = await new Promise<Reply>((resolve) => {
      this.pending.set(id, resolve);
      this.out.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
    this.pending.delete(id);
    if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
    return (reply.result ?? {}) as T;
  }

  /** Calls `listener` with every event (a message without an id). */
  onEvent(listener: (event: { method?: string; params?: Record<string, unknown>; sessionId?: string }) => void): void {
    this.listeners.push(listener);
  }

  /** Opens a tab and attaches to it. */
  async open(url: string): Promise<Page> {
    const { targetId } = await this.send<{ targetId: string }>('Target.createTarget', { url });
    const { sessionId } = await this.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, targetId, sessionId);
    await page.send('Runtime.enable');
    await page.send('DOM.enable');
    return page;
  }

  /** Stops Chrome; true once its process has exited (false when it did not within `timeoutMs`). */
  async close(timeoutMs = 10_000): Promise<boolean> {
    if (this.chrome.exitCode !== null || this.chrome.signalCode !== null) return true;
    const exited = new Promise<boolean>((r) => this.chrome.once('exit', () => r(true)));
    this.chrome.kill();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = await Promise.race([exited, new Promise<boolean>((r) => (timer = setTimeout(() => r(false), timeoutMs)))]);
    clearTimeout(timer);
    return done;
  }
}

export class Page {
  constructor(
    private readonly browser: Browser,
    readonly targetId: string,
    private readonly sessionId: string,
  ) {}

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.browser.send<T>(method, params, this.sessionId);
  }

  /** Evaluates an expression in the page (a promise is awaited) and returns its value. */
  async eval<T>(expression: string): Promise<T> {
    const r = await this.send<{ result?: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result?.value as T;
  }

  /** Waits until `expression` is truthy; its value. */
  async waitFor<T>(expression: string, what: string, timeoutMs = 20_000): Promise<T> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const v = await this.eval<T>(expression).catch(() => undefined);
      if (v) return v;
      if (Date.now() > until) {
        const body = await this.eval<string>('document.body ? document.body.innerText : ""').catch(() => '');
        throw new Error(`Timed out waiting for ${what}. Page text:\n${body}`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** A real mouse click (`count` 2: a double click) in the middle of the first element matching `selector` (and holding `text`). */
  async click(selector: string, text?: string, count = 1): Promise<void> {
    const at = await this.eval<{ x: number; y: number } | null>(
      `(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.getClientRects().length > 0 && ${text === undefined ? 'true' : `e.textContent.includes(${JSON.stringify(text)})`}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + Math.min(12, r.width / 2), y: r.y + r.height / 2 }; })()`,
    );
    if (!at) throw new Error(`Nothing to click: ${selector}${text ? ` "${text}"` : ''}`);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    for (let n = 1; n <= count; n++) {
      for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: n });
    }
  }

  /** Types text into the focused element. */
  async type(text: string): Promise<void> {
    await this.send('Input.insertText', { text });
  }

  async press(key: 'Enter' | 'ArrowDown' | 'ArrowUp' | 'ArrowLeft' | 'ArrowRight' | 'Escape' | 'Tab'): Promise<void> {
    const codes = { Enter: 13, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Escape: 27, Tab: 9 } as const;
    const base = { key, code: key, windowsVirtualKeyCode: codes[key], nativeVirtualKeyCode: codes[key] };
    await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (key === 'Enter') await this.send('Input.dispatchKeyEvent', { type: 'char', text: '\r', ...base });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  async navigate(url: string): Promise<void> {
    await this.send('Page.navigate', { url });
  }
}
