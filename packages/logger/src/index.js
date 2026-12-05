'use strict'

const { httpLoggerOptions } = require('./http')
const { createLogger, logUnmasked } = require('./logger')
const { maskEmail, maskName, maskPhone, REDACTED, scrub } = require('./mask')
const { serializeErr } = require('./sanitize')

module.exports = {
  createLogger,
  logUnmasked,
  httpLoggerOptions,
  serializeErr,
  maskEmail,
  maskPhone,
  maskName,
  scrub,
  REDACTED,
}
