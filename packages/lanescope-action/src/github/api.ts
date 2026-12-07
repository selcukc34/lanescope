// A small client of GitHub's REST API on fetch (no dependency): the calls
// the action makes (a pull request's files, its comments, creating and
// updating one). The token goes in the Authorization header only; messages
// carry the status and GitHub's message, never the token.

export class GitHubApiError extends Error {
  override name = 'GitHubApiError';
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface ApiResponse<T> {
  status: number;
  data: T;
}

/** Pages read at most (GitHub lists at most 3,000 files of a pull request). */
const MAX_PAGES = 30;

export class GitHubApi {
  constructor(
    /** https://api.github.com, or GITHUB_API_URL (GitHub Enterprise Server). */
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async request<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<ApiResponse<T>> {
    const url = `${this.baseUrl.replace(/\/+$/, '')}${path}`;
    const headers: Record<string, string> = {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'lanescope-action',
    };
    if (this.token !== '') headers.authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetcher(url, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    } catch (err) {
      throw new GitHubApiError(`${method} ${path}: ${err instanceof Error ? err.message : String(err)}`, 0);
    }
    const text = await res.text();
    let data: unknown;
    try {
      data = text === '' ? undefined : JSON.parse(text);
    } catch {
      data = undefined;
    }
    if (!res.ok) {
      const message = typeof (data as { message?: unknown })?.message === 'string' ? (data as { message: string }).message : res.statusText;
      throw new GitHubApiError(`${method} ${path}: ${res.status} ${message}`.trim(), res.status);
    }
    return { status: res.status, data: data as T };
  }

  /** Every item of a list endpoint (100 per page). */
  async paginate<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    const sep = path.includes('?') ? '&' : '?';
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { data } = await this.request<T[]>('GET', `${path}${sep}per_page=100&page=${page}`);
      if (!Array.isArray(data)) break;
      out.push(...data);
      if (data.length < 100) break;
    }
    return out;
  }
}
