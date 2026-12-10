/**
 * EZ Workbench runtime — Protocol v2. Vendored into this app by `ezcoder-workbench adopt`.
 *
 * Dependency-free TypeScript over the fetch standard (Request -> Response): Node 18+, Bun, Deno
 * and edge runtimes. Put the app's actions in `actions.ts`; you should not need to edit this file.
 *
 * DEV/SANDBOX ONLY. It refuses to serve when NODE_ENV is "production" or when
 * EZ_WORKBENCH_SANDBOX_KEY is unset or shorter than 32 characters. Every request must prove the key
 * (`x-ez-workbench-client`) and every answer attests it (`x-ez-workbench-sandbox`), both HMAC-SHA256
 * over a fresh challenge with the protocol label `ez-workbench:v2`. Never deploy the key.
 */

export const WORKBENCH_PROTOCOL = 2;
export const WORKBENCH_BASE_PATH = "/.well-known/ez-workbench";
const LABEL = "ez-workbench:v2";
const MAX_BODY = 1024 * 1024;

/** The JSON Schema subset Workbench validates: type/properties/required/enum/items/min/max/pattern. */
export interface JSONSchema {
  type?: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
  description?: string;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  additionalProperties?: boolean;
  enum?: unknown[];
  items?: JSONSchema;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  [keyword: string]: unknown;
}

export type WorkbenchErrorCode =
  "validation" | "unauthorized" | "forbidden" | "not_found" | "conflict" | "internal";

export interface WorkbenchIssue {
  path: string;
  message: string;
}

const STATUS: Record<WorkbenchErrorCode, number> = {
  validation: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  internal: 500,
};

/** Throw from an action (or return from `mapError`) to answer with a structured error. */
export class WorkbenchError extends Error {
  constructor(
    readonly code: WorkbenchErrorCode,
    message: string,
    readonly issues?: WorkbenchIssue[],
  ) {
    super(message);
    this.name = "WorkbenchError";
  }
}

export interface ActionContext<Session> {
  request: Request;
  /** The caller, resolved by the app's own session code. Always set for `auth: "session"`. */
  session: Session;
  /** Forward a Set-Cookie value (e.g. the app's real login cookie) to the Workbench session. */
  setCookie(cookie: string): void;
  /** Extra response headers. */
  headers: Headers;
  log(message: string): void;
  emit(event: unknown): void;
  /**
   * The framework's own request objects, from the glue: `{ req, res }` for Express/Connect/node:http,
   * `{ request, reply }` for Fastify, the Hono context `c`. Use it for middleware-based auth
   * (`req.user`, `req.login`, `req.session`) through the glue's helpers. Undefined for fetch-only
   * hosts such as Next.js route handlers, where the app's own `cookies()`/`auth()` already work.
   */
  native: unknown;
}

export type ActionAuth = "session" | "none";

export interface ActionDefinition<Input, Output, Session, Auth extends ActionAuth = ActionAuth> {
  name: string;
  kind: "query" | "command";
  description: string;
  /** Reuse the app's existing schema as `parse` (e.g. `zodSchema.parse`); describe it in `jsonSchema`. */
  input: { parse?: (value: unknown) => Input; jsonSchema: JSONSchema };
  output?: { jsonSchema: JSONSchema };
  auth: Auth;
  tags?: string[];
  run(
    input: Input,
    ctx: ActionContext<Auth extends "session" ? Session : Session | undefined>,
  ): Output | Promise<Output>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous action lists
export type AnyAction<Session> = ActionDefinition<any, any, Session, ActionAuth>;

/** `const defineAction = workbenchActionFactory<AppSession>()` types `ctx.session` for the app. */
export function workbenchActionFactory<Session>() {
  return <Input, Output, Auth extends ActionAuth>(
    action: ActionDefinition<Input, Output, Session, Auth>,
  ): ActionDefinition<Input, Output, Session, Auth> => action;
}

export const defineAction = workbenchActionFactory<unknown>();

export interface WorkbenchOptions<Session> {
  /** App name shown in the catalog. */
  app: string;
  actions: ReadonlyArray<AnyAction<Session>>;
  /** Resolve the caller with the app's OWN session/auth code. Return null when signed out. */
  resolveSession?: (
    request: Request,
    /** Framework request objects from the glue; see `ActionContext.native`. */
    native: unknown,
  ) => Session | null | undefined | Promise<Session | null | undefined>;
  /** Map the app's own errors (e.g. NotFoundError) to Workbench errors. */
  mapError?: (error: unknown) => WorkbenchError | undefined;
  /** Environment override for runtimes without `process.env` (e.g. Cloudflare bindings). */
  env?: Record<string, string | undefined>;
}

export interface Workbench {
  matches(pathname: string): boolean;
  /** `native` is passed through to `resolveSession` and `ctx.native` untouched. */
  fetch(request: Request, native?: unknown): Promise<Response>;
}

interface Subtle {
  importKey(
    format: "raw",
    key: Uint8Array,
    algorithm: { name: "HMAC"; hash: "SHA-256" },
    extractable: false,
    usages: ["sign"],
  ): Promise<unknown>;
  sign(algorithm: "HMAC", key: unknown, data: Uint8Array): Promise<ArrayBuffer>;
  digest(algorithm: "SHA-256", data: Uint8Array): Promise<ArrayBuffer>;
}

let subtle: Promise<Subtle> | undefined;
function crypto(): Promise<Subtle> {
  subtle ??= (async () => {
    const global = (globalThis as { crypto?: { subtle?: Subtle } }).crypto?.subtle;
    if (global) return global;
    // Node 18 without the global: load Web Crypto without letting edge bundlers resolve it.
    const specifier = "node:crypto";
    const mod = (await import(/* @vite-ignore */ /* webpackIgnore: true */ specifier)) as {
      webcrypto: { subtle: Subtle };
    };
    return mod.webcrypto.subtle;
  })();
  return subtle;
}

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

async function hmac(key: string, message: string): Promise<string> {
  const api = await crypto();
  const cryptoKey = await api.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await api.sign("HMAC", cryptoKey, encoder.encode(message)));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function processEnv(): Record<string, string | undefined> {
  return (
    (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
  );
}

const typeOf = (value: unknown) =>
  value === null ? "null" : Array.isArray(value) ? "array" : typeof value;

/** Validates the documented subset; used when an action has no `parse`. */
export function validateInput(schema: JSONSchema, value: unknown, path = ""): WorkbenchIssue[] {
  const issues: WorkbenchIssue[] = [];
  const at = path || "/";
  if (
    schema.enum &&
    !schema.enum.some((option) => JSON.stringify(option) === JSON.stringify(value))
  )
    issues.push({ path: at, message: `must be one of ${JSON.stringify(schema.enum)}` });
  const actual = typeOf(value);
  if (schema.type) {
    const ok =
      schema.type === actual ||
      (schema.type === "integer" && Number.isInteger(value)) ||
      (schema.type === "number" && actual === "number");
    if (!ok) return [...issues, { path: at, message: `must be ${schema.type}` }];
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum)
      issues.push({ path: at, message: `must be >= ${schema.minimum}` });
    if (schema.maximum !== undefined && value > schema.maximum)
      issues.push({ path: at, message: `must be <= ${schema.maximum}` });
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength)
      issues.push({ path: at, message: `must have at least ${schema.minLength} characters` });
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      issues.push({ path: at, message: `must have at most ${schema.maxLength} characters` });
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value))
      issues.push({ path: at, message: `must match ${schema.pattern}` });
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems)
      issues.push({ path: at, message: `must have at least ${schema.minItems} items` });
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      issues.push({ path: at, message: `must have at most ${schema.maxItems} items` });
    if (schema.items) {
      const items = schema.items;
      value.forEach((item, index) =>
        issues.push(...validateInput(items, item, `${path}/${index}`)),
      );
    }
  }
  if (actual === "object") {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? [])
      if (!Object.hasOwn(record, key))
        issues.push({ path: `${path}/${key}`, message: "is required" });
    for (const [key, item] of Object.entries(record)) {
      const child =
        schema.properties && Object.hasOwn(schema.properties, key)
          ? schema.properties[key]
          : undefined;
      if (child) issues.push(...validateInput(child, item, `${path}/${key}`));
      else if (schema.additionalProperties === false)
        issues.push({ path: `${path}/${key}`, message: "is not allowed" });
    }
  }
  return issues;
}

/** Zod/Valibot-style `issues` become Workbench issues; anything else becomes one issue. */
function issuesFrom(error: unknown): WorkbenchIssue[] {
  const raw = (error as { issues?: unknown })?.issues;
  if (Array.isArray(raw))
    return raw.slice(0, 20).map((issue: { path?: unknown; message?: unknown }) => ({
      path: Array.isArray(issue?.path)
        ? `/${issue.path.map((part) => String((part as { key?: unknown })?.key ?? part)).join("/")}`
        : "/",
      message: String(issue?.message ?? "is invalid"),
    }));
  return [{ path: "/", message: error instanceof Error ? error.message : String(error) }];
}

function toError(error: unknown, mapError?: (error: unknown) => WorkbenchError | undefined) {
  if (error instanceof WorkbenchError) return error;
  const mapped = mapError?.(error);
  if (mapped) return mapped;
  if (Array.isArray((error as { issues?: unknown })?.issues))
    return new WorkbenchError("validation", "Input is invalid.", issuesFrom(error));
  return new WorkbenchError("internal", error instanceof Error ? error.message : String(error));
}

function reply(status: number, body: unknown, headers = new Headers()): Response {
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
}

function failure(error: WorkbenchError, headers?: Headers, durationMs?: number): Response {
  return reply(
    STATUS[error.code],
    {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.issues?.length ? { issues: error.issues } : {}),
      },
      ...(durationMs === undefined ? {} : { diagnostics: { durationMs } }),
    },
    headers,
  );
}

export function createWorkbench<Session>(options: WorkbenchOptions<Session>): Workbench {
  const actions = new Map<string, AnyAction<Session>>();
  for (const action of options.actions) {
    if (!/^[A-Za-z0-9][\w.:-]{0,99}$/.test(action.name))
      throw new Error(`Invalid Workbench action name: ${action.name}`);
    if (actions.has(action.name)) throw new Error(`Duplicate Workbench action: ${action.name}`);
    actions.set(action.name, action);
  }
  const catalog = JSON.stringify({
    protocol: WORKBENCH_PROTOCOL,
    app: options.app,
    actions: [...actions.values()].map((action) => ({
      name: action.name,
      kind: action.kind,
      description: action.description,
      input: action.input.jsonSchema,
      ...(action.output ? { output: action.output.jsonSchema } : {}),
      auth: action.auth,
      ...(action.tags?.length ? { tags: action.tags } : {}),
    })),
  });
  let etag: Promise<string> | undefined;
  const matches = (pathname: string) =>
    pathname === WORKBENCH_BASE_PATH || pathname.startsWith(`${WORKBENCH_BASE_PATH}/`);

  async function execute(
    action: AnyAction<Session>,
    request: Request,
    headers: Headers,
    native: unknown,
  ) {
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    const logs: string[] = [];
    const events: unknown[] = [];
    try {
      const text = await request.text();
      if (text.length > MAX_BODY)
        throw new WorkbenchError("validation", "Body is limited to 1 MiB.");
      let body: unknown = {};
      if (text.trim()) {
        try {
          body = JSON.parse(text);
        } catch {
          throw new WorkbenchError("validation", 'Body must be JSON: { "input": ... }.');
        }
      }
      if (typeOf(body) !== "object")
        throw new WorkbenchError("validation", 'Body must be JSON: { "input": ... }.');
      const raw = (body as { input?: unknown }).input;
      let input: unknown = raw;
      if (action.input.parse) {
        try {
          input = action.input.parse(raw);
        } catch (error) {
          throw new WorkbenchError("validation", "Input is invalid.", issuesFrom(error));
        }
      } else {
        const issues = validateInput(action.input.jsonSchema, raw);
        if (issues.length) throw new WorkbenchError("validation", "Input is invalid.", issues);
      }
      let session: Session | null | undefined;
      try {
        session = await options.resolveSession?.(request, native);
      } catch (error) {
        if (action.auth === "session") throw error;
      }
      if (action.auth === "session" && (session === null || session === undefined))
        throw new WorkbenchError("unauthorized", "Sign in first: this action needs a session.");
      const extra = new Headers();
      const cookies: string[] = [];
      const output = await action.run(input, {
        request,
        session: session ?? undefined,
        setCookie: (cookie) => void cookies.push(cookie),
        headers: extra,
        log: (message) => void logs.push(String(message).slice(0, 2000)),
        emit: (event) => void events.push(event),
        native,
      } as ActionContext<Session>);
      extra.forEach((value, name) => {
        if (!name.startsWith("x-ez-workbench")) headers.set(name, value);
      });
      for (const cookie of cookies) headers.append("set-cookie", cookie);
      return reply(
        200,
        {
          ok: true,
          output: output === undefined ? null : output,
          ...(events.length ? { events } : {}),
          diagnostics: { durationMs: elapsed(), ...(logs.length ? { logs } : {}) },
        },
        headers,
      );
    } catch (error) {
      return failure(toError(error, options.mapError), headers, elapsed());
    }
  }

  return {
    matches,
    async fetch(request, native) {
      const url = new URL(request.url);
      if (!matches(url.pathname))
        return failure(new WorkbenchError("not_found", "Not a Workbench path."));
      const env = options.env ?? processEnv();
      // Do not reveal the endpoint in production builds at all.
      if (env.NODE_ENV === "production") return new Response("Not found", { status: 404 });
      const key = env.EZ_WORKBENCH_SANDBOX_KEY;
      if (!key || key.length < 32) {
        return reply(503, {
          ok: false,
          error: {
            code: "forbidden",
            message:
              "EZ Workbench is disabled: set an ephemeral EZ_WORKBENCH_SANDBOX_KEY (32+ characters) in this dev/sandbox server's environment.",
          },
        });
      }
      const challenge = url.searchParams.get("challenge") ?? "";
      if (!/^[0-9a-f]{32,128}$/.test(challenge))
        return failure(
          new WorkbenchError("validation", "challenge must be 32-128 lowercase hex characters."),
        );
      const client = request.headers.get("x-ez-workbench-client") ?? "";
      if (!safeEqual(client, await hmac(key, `${LABEL}:client:${challenge}`)))
        return failure(
          new WorkbenchError("unauthorized", "Missing or invalid x-ez-workbench-client proof."),
        );
      const headers = new Headers({
        "x-ez-workbench-sandbox": await hmac(key, `${LABEL}:${challenge}`),
      });

      const rest = url.pathname.slice(WORKBENCH_BASE_PATH.length).replace(/\/+$/, "");
      if (rest === "") {
        if (request.method !== "GET" && request.method !== "HEAD")
          return failure(new WorkbenchError("not_found", "Use GET for the catalog."), headers);
        etag ??= crypto()
          .then((api) => api.digest("SHA-256", encoder.encode(catalog)))
          .then((digest) => `"${hex(digest).slice(0, 32)}"`);
        headers.set("etag", await etag);
        headers.set("cache-control", "no-store");
        if (request.headers.get("if-none-match") === (await etag))
          return new Response(null, { status: 304, headers });
        headers.set("content-type", "application/json; charset=utf-8");
        return new Response(request.method === "HEAD" ? null : catalog, { status: 200, headers });
      }
      const match = /^\/actions\/([^/]+)$/.exec(rest);
      let name = "";
      try {
        name = match ? decodeURIComponent(match[1]!) : "";
      } catch {
        // Malformed escapes are an unknown action.
      }
      const action = actions.get(name);
      if (!action)
        return failure(new WorkbenchError("not_found", `Unknown action: ${name || rest}`), headers);
      if (request.method !== "POST")
        return failure(new WorkbenchError("not_found", "Use POST to run an action."), headers);
      return execute(action, request, headers, native);
    },
  };
}
