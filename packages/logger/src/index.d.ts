import type { DestinationStream, Level, LevelWithSilent, Logger } from 'pino'
import type { Options as PinoHttpOptions } from 'pino-http'

/** Пути полей по стратегиям: `customer.email`, `*.email`, `items[*].phone`. */
export interface MaskOptions {
  /** `ivan.petrov@gmail.com` → `i***@gmail.com` */
  email?: string[]
  /** `+375 29 123-45-67` → `+375*******67` */
  phone?: string[]
  /** `Ivan Petrov` → `I*** P***` */
  name?: string[]
  /** Значение целиком, и объект тоже, → `[REDACTED]` */
  redact?: string[]
}

export interface LoggerOptions {
  /** Поле context каждой строки: имя сервиса, модуля или класса. */
  context?: string
  /** По умолчанию `info`; `LOG_LEVEL` пакет сам не читает. */
  level?: LevelWithSilent
  /** Без mask пакет ничего не маскирует. */
  mask?: MaskOptions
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

/** Пишет поля без частичной маскировки и с `unmasked: true`; пути `mask.redact` всё равно скрыты. */
export declare function logUnmasked(logger: Logger, level: Level, fields: Record<string, unknown>, msg: string): void

/** Опции pino-http: одна строка на запрос — method, path, status, durationMs. */
export declare function httpLoggerOptions(options?: LoggerOptions): PinoHttpOptions

export declare function serializeErr(err: unknown): SerializedError

export declare function maskEmail(value: string): string

export declare function maskPhone(value: string | number): string

export declare function maskName(value: string): string
