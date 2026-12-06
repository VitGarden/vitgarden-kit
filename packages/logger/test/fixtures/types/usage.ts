import {
  createLogger,
  httpLoggerOptions,
  logUnmasked,
  maskEmail,
  maskName,
  maskPhone,
  REDACTED,
  serializeErr,
} from '@vitgarden-dev/logger'
import { nestLoggerParams } from '@vitgarden-dev/logger/nest'
import { onRequestError, register } from '@vitgarden-dev/logger/next'
import { strapiLoggerConfig } from '@vitgarden-dev/logger/strapi'

const mask = { email: ['*.email'], phone: ['items[*].phone'], name: ['customer.name'], redact: ['token'] }
const log = createLogger({ context: 'Fixture', level: 'debug', mask })
log.info({ leadId: 1 }, 'Lead saved')
log.child({ context: 'Child' }).error(new Error('x'))
logUnmasked(log, 'error', { lead: { name: 'Ivan' } }, 'Lead not sent')

export const masked: string = maskEmail('a@b.by') + maskPhone(375291234567) + maskName('Ivan') + REDACTED
export const errType: string = serializeErr(new Error('x')).type
export const http = httpLoggerOptions({ context: 'HTTP', level: 'warn', mask })
export const nest = nestLoggerParams({ level: 'info', mask })
export const strapiLevel: string = strapiLoggerConfig({ level: 'info', mask }).level

register({ level: 'info', mask })
onRequestError(new Error('x'), { path: '/', method: 'GET', headers: {} }, { routePath: '/' })
