import type { LoggerOptions } from './index'

export interface RequestErrorRequest {
  path: string
  method: string
  headers: Record<string, string | string[] | undefined>
}

export interface RequestErrorContext {
  routerKind?: string
  routePath?: string
  routeType?: string
}

/** `register` для instrumentation.ts; вне рантайма nodejs ничего не делает. */
export declare function register(options?: LoggerOptions): void

export declare function onRequestError(
  err: unknown,
  request: Readonly<RequestErrorRequest>,
  context: Readonly<RequestErrorContext>
): void
