import type { LoggerOptions } from './index'

export interface StrapiLogInfo {
  level: string
  message?: unknown
  [key: string]: unknown
}

export interface StrapiLoggerConfig {
  level: string
  silent: boolean
  format: {
    transform(info: StrapiLogInfo): StrapiLogInfo | false
  }
}

/** Содержимое `config/logger.ts` Strapi 5. */
export declare function strapiLoggerConfig(options?: LoggerOptions): StrapiLoggerConfig
