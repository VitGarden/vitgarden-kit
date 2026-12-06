import {
  createLogger,
  httpLoggerOptions,
  logUnmasked,
  maskEmail,
  maskKeys,
  maskName,
  maskPhone,
  REDACTED,
  serializeErr,
} from '@vitgarden-dev/logger'
import { nestLoggerParams } from '@vitgarden-dev/logger/nest'
import { onRequestError, register } from '@vitgarden-dev/logger/next'
import { strapiLoggerConfig } from '@vitgarden-dev/logger/strapi'

const log = createLogger({ context: 'Fixture', redactKeys: ['webhookUrl'] })
log.info({ leadId: 1 }, 'Lead saved')
log.child({ context: 'Child' }).error(new Error('x'))
logUnmasked(log, 'error', { lead: { name: 'Ivan' } }, 'Lead not sent')

export const masked: string = maskEmail('a@b.by') + maskPhone(375291234567) + maskName('Ivan') + REDACTED
export const secretKeys: readonly string[] = maskKeys.secret.contains || []
export const errType: string = serializeErr(new Error('x')).type
export const http = httpLoggerOptions({ context: 'HTTP' })
export const nest = nestLoggerParams()
export const strapiLevel: string = strapiLoggerConfig().level

register()
onRequestError(new Error('x'), { path: '/', method: 'GET', headers: {} }, { routePath: '/' })
