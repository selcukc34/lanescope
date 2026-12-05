// A small Chrome DevTools Protocol client over --remote-debugging-pipe, with
// no dependency (as Lanescope's webview browser test). The pipe is needed to
// load an unpacked extension: branded Chrome ignores --load-extension, and
// Extensions.loadUnpacked works only with --enable-unsafe-extension-debugging
// over the pipe.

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
      ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=420,900', ...extraArgs, 'about:blank'],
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

  /** Loads an unpacked extension; its id. */
  async loadExtension(dir: string): Promise<string> {
    const { id } = await this.send<{ id: string }>('Extensions.loadUnpacked', { path: dir });
    return id;
  }

  /** Calls `listener` with every event (a message without an id). */
  onEvent(listener: (event: { method?: string; params?: Record<string, unknown>; sessionId?: string }) => void): void {
    this.listeners.push(listener);
  }

  /** A session of a target attached some other way (e.g. Target.setAutoAttach), as a Page. */
  session(targetId: string, sessionId: string): Page {
    return new Page(this, targetId, sessionId);
  }

  /** Attaches to a running target (a service worker) whose URL matches; for Runtime.evaluate. */
  async attach(match: (target: { type: string; url: string }) => boolean, what: string, timeoutMs = 10_000): Promise<Page> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const { targetInfos } = await this.send<{ targetInfos: Array<{ targetId: string; type: string; url: string }> }>('Target.getTargets');
      const target = targetInfos.find(match);
      if (target) {
        const { sessionId } = await this.send<{ sessionId: string }>('Target.attachToTarget', { targetId: target.targetId, flatten: true });
        const page = new Page(this, target.targetId, sessionId);
        await page.send('Runtime.enable');
        return page;
      }
      if (Date.now() > until) throw new Error(`No target: ${what}`);
      await new Promise((r) => setTimeout(r, 100));
    }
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

  /** A real mouse click in the middle of the first element matching `selector` (and holding `text`). */
  async click(selector: string, text?: string): Promise<void> {
    const at = await this.eval<{ x: number; y: number } | null>(
      `(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetParent !== null && ${text === undefined ? 'true' : `e.textContent.includes(${JSON.stringify(text)})`}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + Math.min(12, r.width / 2), y: r.y + r.height / 2 }; })()`,
    );
    if (!at) throw new Error(`Nothing to click: ${selector}${text ? ` "${text}"` : ''}`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    }
  }

  /** Types text into the focused element. */
  async type(text: string): Promise<void> {
    await this.send('Input.insertText', { text });
  }

  async press(key: 'Enter' | 'ArrowDown' | 'ArrowUp' | 'ArrowLeft' | 'ArrowRight' | 'Escape'): Promise<void> {
    const codes = { Enter: 13, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Escape: 27 } as const;
    const base = { key, code: key, windowsVirtualKeyCode: codes[key], nativeVirtualKeyCode: codes[key] };
    await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (key === 'Enter') await this.send('Input.dispatchKeyEvent', { type: 'char', text: '\r', ...base });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  /** Sets the files of the first <input type=file> matching `selector`. */
  async setFiles(selector: string, files: string[]): Promise<void> {
    const { root } = await this.send<{ root: { nodeId: number } }>('DOM.getDocument', { depth: 0 });
    const { nodeId } = await this.send<{ nodeId: number }>('DOM.querySelector', { nodeId: root.nodeId, selector });
    await this.send('DOM.setFileInputFiles', { nodeId, files });
  }

  /** Makes this tab the active one. */
  async activate(): Promise<void> {
    await this.browser.send('Target.activateTarget', { targetId: this.targetId });
  }

  async navigate(url: string): Promise<void> {
    await this.send('Page.navigate', { url });
  }
}
