// Minimal zero-dependency SMTP client (RFC 5321) over Node net/tls.
// Supports implicit TLS (port 465), STARTTLS (port 587), and plain loopback
// relays (for self-hosted local relays and unit tests). Never logs secrets.

import net from 'node:net'
import tls from 'node:tls'
import { randomBytes } from 'node:crypto'

const DEFAULT_TIMEOUT_MS = 10_000
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1'])

function hasHeaderBreak(value) {
  return /[\r\n\0]/.test(String(value ?? ''))
}

function isLoopbackHost(host) {
  const clean = String(host || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  return LOOPBACK_HOSTS.has(clean) || /^127\.\d+\.\d+\.\d+$/.test(clean)
}

function sanitizeAddress(value, label) {
  const clean = String(value || '').trim()
  if (!clean || hasHeaderBreak(clean) || /[<>]/.test(clean)) throw new Error(`Invalid ${label} email address.`)
  return clean
}

function dotStuff(body) {
  return String(body)
    .replace(/\r?\n/g, '\r\n')
    .replace(/(^|\r\n)\./g, '$1..')
}

function encodeMimeMessage({ from, to, subject, text, html }) {
  const boundary = `sw_${randomBytes(12).toString('hex')}`
  const cleanSubject = String(subject || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
  const headers = [
    `From: ${from}`,
    `To: ${to.join(', ')}`,
    `Subject: ${cleanSubject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomBytes(12).toString('hex')}@shapewall.local>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ]
  const parts = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    String(text || '').replace(/\r?\n/g, '\r\n'),
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    String(html || '').replace(/\r?\n/g, '\r\n'),
    `--${boundary}--`,
    '',
  ]
  return dotStuff(`${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`)
}

// Buffered line-by-line SMTP response reader that survives a STARTTLS socket swap.
function createReader(initialSocket) {
  let socket = initialSocket
  let buffer = ''
  const lines = []
  let waiter = null
  let closedError = null

  const onData = (chunk) => {
    buffer += chunk.toString('utf8')
    let idx
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, '')
      buffer = buffer.slice(idx + 1)
      lines.push(line)
    }
    if (waiter && lines.length) {
      const resolve = waiter.resolve
      waiter = null
      resolve(lines.shift())
    }
  }
  const onError = (error) => {
    closedError = error || new Error('SMTP connection error')
    if (waiter) {
      const reject = waiter.reject
      waiter = null
      reject(closedError)
    }
  }
  const onClose = () => {
    if (!closedError) closedError = new Error('SMTP connection closed unexpectedly')
    if (waiter) {
      const reject = waiter.reject
      waiter = null
      reject(closedError)
    }
  }

  const attach = (next) => {
    socket.off('data', onData)
    socket.off('error', onError)
    socket.off('close', onClose)
    socket = next
    buffer = ''
    socket.on('data', onData)
    socket.on('error', onError)
    socket.on('close', onClose)
  }

  socket.on('data', onData)
  socket.on('error', onError)
  socket.on('close', onClose)

  const nextLine = () => {
    if (lines.length) return Promise.resolve(lines.shift())
    if (closedError) return Promise.reject(closedError)
    return new Promise((resolve, reject) => {
      waiter = { resolve, reject }
    })
  }

  const readReply = async () => {
    const collected = []
    while (true) {
      const line = await nextLine()
      collected.push(line)
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
        return { code: Number(line.slice(0, 3)), lines: collected }
      }
      if (!/^\d{3}-/.test(line)) throw new Error('Unexpected SMTP server response.')
    }
  }

  const write = (data) =>
    new Promise((resolve, reject) => {
      socket.write(data, 'utf8', (err) => (err ? reject(err) : resolve()))
    })

  return {
    get socket() {
      return socket
    },
    attach,
    readReply,
    write,
    async command(cmd, expectedCodes) {
      await write(`${cmd}\r\n`)
      const reply = await readReply()
      if (!expectedCodes.includes(reply.code)) {
        throw new Error(`SMTP rejected command (code ${reply.code}).`)
      }
      return reply
    },
  }
}

export async function sendSmtpMail({
  host,
  port = 587,
  secure = false,
  user = '',
  pass = '',
  from,
  to,
  subject,
  text,
  html,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal = null,
}) {
  const cleanHost = String(host || '').trim()
  if (!cleanHost || hasHeaderBreak(cleanHost)) throw new Error('SMTP host is required.')
  const cleanPort = Number(port)
  if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) throw new Error('Invalid SMTP port.')
  const cleanFrom = sanitizeAddress(from, 'from')
  const recipients = (Array.isArray(to) ? to : [to]).map((addr) => sanitizeAddress(addr, 'recipient'))
  if (!recipients.length) throw new Error('At least one recipient email is required.')
  if (hasHeaderBreak(user) || hasHeaderBreak(pass)) throw new Error('Invalid SMTP credentials.')

  const loopback = isLoopbackHost(cleanHost)
  const rawSocket = await new Promise((resolve, reject) => {
    const conn = secure
      ? tls.connect({ host: cleanHost, port: cleanPort, servername: cleanHost })
      : net.connect({ host: cleanHost, port: cleanPort })
    const timer = setTimeout(() => {
      conn.destroy(new Error('SMTP connection timed out.'))
    }, timeoutMs)
    const onAbort = () => conn.destroy(new Error('SMTP connection aborted.'))
    signal?.addEventListener('abort', onAbort, { once: true })
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    conn.once(secure ? 'secureConnect' : 'connect', () => {
      done()
      resolve(conn)
    })
    conn.once('error', (err) => {
      done()
      reject(err)
    })
  })

  const timer = setTimeout(() => rawSocket.destroy(new Error('SMTP timed out.')), timeoutMs)
  const onAbort = () => reader.socket.destroy(new Error('SMTP aborted.'))
  const reader = createReader(rawSocket)
  signal?.addEventListener('abort', onAbort, { once: true })

  try {
    const greeting = await reader.readReply()
    if (greeting.code !== 220) throw new Error(`SMTP greeting failed (code ${greeting.code}).`)

    let ehlo = await reader.command('EHLO shapewall.local', [250])
    let caps = ehlo.lines.join('\n').toUpperCase()
    let encrypted = Boolean(secure)

    if (!encrypted && caps.includes('STARTTLS')) {
      await reader.command('STARTTLS', [220])
      const tlsSocket = await new Promise((resolve, reject) => {
        const upgraded = tls.connect({ socket: reader.socket, servername: cleanHost })
        upgraded.once('secureConnect', () => resolve(upgraded))
        upgraded.once('error', reject)
      })
      reader.attach(tlsSocket)
      encrypted = true
      ehlo = await reader.command('EHLO shapewall.local', [250])
      caps = ehlo.lines.join('\n').toUpperCase()
    }

    if (user || pass) {
      if (!encrypted && !loopback) {
        throw new Error('SMTP server does not support TLS; refusing to send credentials in plaintext.')
      }
      if (caps.includes('AUTH') && caps.includes('PLAIN')) {
        const token = Buffer.from(`\0${user}\0${pass}`, 'utf8').toString('base64')
        await reader.command(`AUTH PLAIN ${token}`, [235])
      } else {
        await reader.command('AUTH LOGIN', [334])
        await reader.command(Buffer.from(String(user), 'utf8').toString('base64'), [334])
        await reader.command(Buffer.from(String(pass), 'utf8').toString('base64'), [235])
      }
    }

    await reader.command(`MAIL FROM:<${cleanFrom}>`, [250])
    for (const rcpt of recipients) {
      await reader.command(`RCPT TO:<${rcpt}>`, [250, 251])
    }
    await reader.command('DATA', [354])
    const payload = encodeMimeMessage({ from: cleanFrom, to: recipients, subject, text, html })
    await reader.write(`${payload}\r\n.\r\n`)
    const dataReply = await reader.readReply()
    if (dataReply.code !== 250) throw new Error(`SMTP rejected message data (code ${dataReply.code}).`)
    await reader.command('QUIT', [221, 250]).catch(() => null)
    return { ok: true }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
    reader.socket.destroy()
  }
}
