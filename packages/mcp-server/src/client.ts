export interface DeskClientConfig {
  baseUrl: string;
  apiToken?: string;
  defaultActor?: string;
}

export class ProjectDeskClient {
  private readonly baseUrl: string;
  private readonly apiToken?: string;
  readonly defaultActor: string;

  constructor(config: DeskClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiToken = config.apiToken;
    this.defaultActor = config.defaultActor ?? "mcp-ai";
  }

  private headers(hasBody = false): Record<string, string> {
    const h: Record<string, string> = {};
    if (this.apiToken) {
      h["Authorization"] = `Bearer ${this.apiToken}`;
    }
    if (hasBody) {
      h["Content-Type"] = "application/json";
    }
    return h;
  }

  async requestText(path: string): Promise<string> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: this.headers(false),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Project Desk API ${res.status}: ${text}`);
    }
    return text;
  }

  async requestJson<T = unknown>(
    path: string,
    options: { method?: string; body?: unknown } = {}
  ): Promise<T> {
    const method = options.method ?? "GET";
    const hasBody = options.body !== undefined;
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: this.headers(hasBody),
      body: hasBody ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Project Desk API ${res.status}: ${text}`);
    }
    return JSON.parse(text) as T;
  }
}

export function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") {
      qs.set(k, String(v));
    }
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}
