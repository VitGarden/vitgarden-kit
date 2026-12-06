'use strict'

const { httpLoggerOptions } = require('./http')

function nestLoggerParams(options = {}) {
  return { pinoHttp: httpLoggerOptions(options) }
}

module.exports = { nestLoggerParams }
