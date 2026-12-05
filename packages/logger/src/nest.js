'use strict'

const { httpLoggerOptions } = require('./http')

// Параметры LoggerModule.forRoot из nestjs-pino.
function nestLoggerParams(options = {}) {
  return { pinoHttp: httpLoggerOptions(options) }
}

module.exports = { nestLoggerParams }
