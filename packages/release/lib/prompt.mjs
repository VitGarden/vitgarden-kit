import { BOLD, CYAN, DIM, NC } from './colors.mjs'

function setupStdin() {
  process.stdin.setRawMode(true)
  process.stdin.resume()
  process.stdin.setEncoding('utf-8')
}

function resetStdin() {
  process.stdin.setRawMode(false)
  process.stdin.pause()
}

function abort() {
  resetStdin()
  console.log('\nОтменено.')
  process.exit(0)
}

export function select(title, items) {
  return new Promise((resolve) => {
    let cursor = 0
    let rendered = false

    const render = () => {
      if (rendered) process.stdout.write(`\x1b[${items.length}A`)
      for (let i = 0; i < items.length; i++) {
        const line = i === cursor ? `  ${CYAN}❯ ${items[i]}${NC}` : `    ${DIM}${items[i]}${NC}`
        process.stdout.write(`\x1b[2K${line}\n`)
      }
    }

    console.log(`\n${BOLD}${title}${NC}`)
    render()
    rendered = true
    setupStdin()

    const onKey = (key) => {
      if (key === '\x03') {
        abort()
      } else if (key === '\x1b[A' && cursor > 0) {
        cursor--
        render()
      } else if (key === '\x1b[B' && cursor < items.length - 1) {
        cursor++
        render()
      } else if (key === '\r') {
        resetStdin()
        process.stdin.removeListener('data', onKey)
        resolve(cursor)
      }
    }

    process.stdin.on('data', onKey)
  })
}

export function confirm(message) {
  return new Promise((resolve) => {
    process.stdout.write(`${message} ${DIM}(y/n)${NC} `)
    setupStdin()

    const onKey = (key) => {
      resetStdin()
      process.stdin.removeListener('data', onKey)
      if (key === '\x03') abort()
      console.log(key)
      resolve(key.toLowerCase() === 'y')
    }

    process.stdin.on('data', onKey)
  })
}
