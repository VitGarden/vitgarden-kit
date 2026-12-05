import type { DestinationStream, Level, Logger } from 'pino'
import type { Options as PinoHttpOptions } from 'pino-http'

export interface LoggerOptions {
  /** Поле context каждой строки: имя сервиса, модуля или класса. */
  context?: string
  /** Ещё ключи-секреты сверх общих; сравниваются по подстроке без учёта регистра, `_` и `-`. */
  redactKeys?: string[]
  /** Куда писать вместо stdout — для тестов. */
  destination?: DestinationStream
}

export interface SerializedError {
  type: string
  message: string
  stack?: string
  code?: string | number
  cause?: SerializedError
}

export declare const REDACTED: '[REDACTED]'

export declare function createLogger(options?: LoggerOptions): Logger

/** Пишет поля без маскировки персональных данных и с `unmasked: true`; секреты всё равно скрыты. */
export declare function logUnmasked(logger: Logger, level: Level, fields: Record<string, unknown>, msg: string): void

/** Опции pino-http: одна строка на запрос — method, path, status, durationMs. */
export declare function httpLoggerOptions(options?: LoggerOptions): PinoHttpOptions

export declare function serializeErr(err: unknown): SerializedError

export declare function maskEmail(value: string): string

export declare function maskPhone(value: string | number): string

export declare function maskName(value: string): string

/** Маскирует почты, телефоны и токены внутри произвольного текста. */
export declare function scrub(value: string): string
