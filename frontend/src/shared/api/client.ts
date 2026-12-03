import type { paths } from "@/shared/api/schema";
import type { ApiErrorBody } from "@/shared/api/types";

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";

/** An API failure with a message that is safe to show the user. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field: string | null;

  constructor({
    status,
    code,
    message,
    field = null,
  }: {
    status: number;
    code: string;
    message: string;
    field?: string | null;
  }) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

type JsonOf<R> = R extends { content: { "application/json": infer T } } ? T : never;

type PostPath = {
  [P in keyof paths]: paths[P]["post"] extends never | undefined ? never : P;
}[keyof paths];
type PostBody<P extends PostPath> = NonNullable<paths[P]["post"]>["requestBody"] extends {
  content: { "application/json": infer B };
}
  ? B
  : never;
type PostOk<P extends PostPath> = JsonOf<NonNullable<paths[P]["post"]>["responses"][200]>;

type GetPath = {
  [P in keyof paths]: paths[P]["get"] extends never | undefined ? never : P;
}[keyof paths];
type GetOk<P extends GetPath> = JsonOf<NonNullable<paths[P]["get"]>["responses"][200]>;
type GetPathParams<P extends GetPath> = NonNullable<paths[P]["get"]>["parameters"] extends {
  path: infer T extends Record<string, string>;
}
  ? T
  : never;

function isErrorBody(body: unknown): body is ApiErrorBody {
  return typeof body === "object" && body !== null && "code" in body && "message" in body;
}

async function parse<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return body as T;
  if (isErrorBody(body)) {
    throw new ApiRequestError({ status: response.status, ...body });
  }
  throw new ApiRequestError({
    status: response.status,
    code: "request_failed",
    message: `The server could not handle this request (HTTP ${response.status}).`,
  });
}

/** Typed POST against the generated OpenAPI paths. Errors throw ApiRequestError. */
export async function apiPost<P extends PostPath>(
  path: P,
  body: PostBody<P>,
  signal?: AbortSignal,
): Promise<PostOk<P>> {
  const response = await fetch(BASE_URL + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  return parse<PostOk<P>>(response);
}

/** Typed GET against the generated OpenAPI paths. Errors throw ApiRequestError. */
export async function apiGet<P extends GetPath>(
  path: P,
  query: Record<string, string>,
  signal?: AbortSignal,
): Promise<GetOk<P>> {
  const url = `${BASE_URL}${path}?${new URLSearchParams(query).toString()}`;
  const response = await fetch(url, { signal });
  return parse<GetOk<P>>(response);
}

/**
 * Typed GET for a path with parameters, e.g. ("/api/heatmap/{plan_id}", { plan_id }).
 * Each value is URL-encoded into its `{name}` slot. Errors throw ApiRequestError.
 */
export async function apiGetPath<P extends GetPath>(
  path: P,
  params: GetPathParams<P> & Record<string, string>,
  signal?: AbortSignal,
): Promise<GetOk<P>> {
  const filled = path.replace(/\{(\w+)\}/g, (slot, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`apiGetPath: no value for ${slot} in ${path}`);
    return encodeURIComponent(value);
  });
  const response = await fetch(BASE_URL + filled, { signal });
  return parse<GetOk<P>>(response);
}
