'use strict'

const { httpLoggerOptions } = require('./http')
const { createLogger, logUnmasked } = require('./logger')
const { maskEmail, maskKeys, maskName, maskPhone, REDACTED } = require('./mask')
const { serializeErr } = require('./sanitize')

module.exports = {
  createLogger,
  logUnmasked,
  httpLoggerOptions,
  serializeErr,
  maskEmail,
  maskPhone,
  maskName,
  maskKeys,
  REDACTED,
}
