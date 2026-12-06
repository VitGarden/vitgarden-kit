// msg записи — константа: логгер маскирует только поля по ключам, а текст сообщения пишет
// как есть. Всё, что подставлено в msg, уходит в лог без маскировки — данные идут полями.
const METHODS = new Set(['trace', 'debug', 'verbose', 'info', 'log', 'warn', 'error', 'fatal'])
// log, logger, reqLog, childLogger, request_logger, this.logger. console — не логгер.
const LOGGER_NAME = /^(?:log|logger|LOG|LOGGER)$|(?:Log|Logger|_log|_logger)$/
// Ошибка первым и единственным аргументом — log.error(err) — это не сообщение.
const ERROR_NAME = /^(?:e|err|error|ex|exception)$|(?:Err|Error)$/
const SPECIFIER = /%[sdifjoOc]/

const nameOf = (node) => {
  if (node.type === 'Identifier') return node.name
  if (node.type === 'MemberExpression' && !node.computed) return node.property.name
  return undefined
}

export const logMessage = {
  meta: {
    type: 'problem',
    docs: { description: 'Сообщение логгера — строковая константа без подстановок; данные — полями' },
    schema: [],
    messages: {
      dynamic: 'Сообщение логгера — константа без подстановок: данные передавайте полями, { leadId }, "Lead saved".',
      specifier: 'Спецификатор {{specifier}} в сообщении логгера: данные передавайте полями.',
    },
  },
  create(context) {
    // Логгеры из child(): const reqLog = log.child({ requestId }) — имя может быть любым.
    const children = new Set()

    const isLogger = (node) => {
      if (node.type === 'CallExpression') {
        return (
          nameOf(node.callee) === 'child' && node.callee.type === 'MemberExpression' && isLogger(node.callee.object)
        )
      }
      const name = nameOf(node)
      if (name === undefined || name === 'console') return false
      return LOGGER_NAME.test(name) || (node.type === 'Identifier' && children.has(name))
    }

    const messageOf = (args) => {
      const [first, second] = args
      if (!first) return undefined
      if (first.type === 'ObjectExpression') return second
      if (args.length === 1) {
        return (first.type === 'Identifier' || first.type === 'MemberExpression') &&
          ERROR_NAME.test(nameOf(first) || '')
          ? undefined
          : first
      }
      // log.error(err, 'Failed') — первым идут поля или ошибка, сообщение вторым.
      if (first.type === 'Identifier' || first.type === 'MemberExpression') return second
      if (first.type === 'NewExpression') return second
      return first
    }

    // Значение — не литерал: шаблон с выражением, конкатенация, переменная, вызов.
    const DYNAMIC = new Set([
      'BinaryExpression',
      'Identifier',
      'MemberExpression',
      'CallExpression',
      'ConditionalExpression',
      'LogicalExpression',
      'AwaitExpression',
      'ChainExpression',
      'TaggedTemplateExpression',
      'SpreadElement',
      'TSAsExpression',
      'TSNonNullExpression',
      'TSSatisfiesExpression',
      'TSTypeAssertion',
    ])

    const check = (msg) => {
      if (!msg) return
      if (DYNAMIC.has(msg.type) || (msg.type === 'TemplateLiteral' && msg.expressions.length > 0)) {
        context.report({ node: msg, messageId: 'dynamic' })
        return
      }
      const text = msg.type === 'TemplateLiteral' ? msg.quasis[0].value.cooked : msg.value
      if (typeof text !== 'string') return
      const specifier = text.replace(/%%/g, '').match(SPECIFIER)
      if (specifier) context.report({ node: msg, messageId: 'specifier', data: { specifier: specifier[0] } })
    }

    return {
      VariableDeclarator(node) {
        if (node.id.type === 'Identifier' && node.init && node.init.type === 'CallExpression' && isLogger(node.init)) {
          children.add(node.id.name)
        }
      },
      CallExpression(node) {
        const { callee } = node
        if (callee.type !== 'MemberExpression' || callee.computed) return
        if (!METHODS.has(callee.property.name) || !isLogger(callee.object)) return
        check(messageOf(node.arguments))
        // pino берёт сообщение и из поля msg объекта: log.info({ msg: `…` }).
        const [first] = node.arguments
        if (first && first.type === 'ObjectExpression') {
          const msg = first.properties.find((p) => p.type === 'Property' && !p.computed && nameOf(p.key) === 'msg')
          if (msg) check(msg.value)
        }
      },
    }
  },
}
