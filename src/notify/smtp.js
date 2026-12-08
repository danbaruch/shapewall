// Minimal zero-dependency SMTP client (RFC 5321) over Node net/tls.
// Supports implicit TLS (port 465), STARTTLS (port 587), and plain loopback
// relays (only when allowLoopback is enabled, e.g. local relay or tests).
// Never logs secrets or returns raw socket banners/IPs in error messages.

import net from 'node:net'
import tls from 'node:tls'
import { randomBytes } from 'node:crypto'

const DEFAULT_TIMEOUT_MS = 10_000

function hasHeaderBreak(value) {
  return /[\r\n\0]/.test(String(value ?? ''))
}

function sanitizeAddress(value, label) {
  const clean = String(value || '').trim()
  if (!clean || hasHeaderBreak(clean) || /[<>]/.test(clean)) throw new Error(`Invalid ${label} email address.`)
  return clean
}

// Normalize every line break (including bare \r) to CRLF before dot-stuffing,
// preventing bare-CR SMTP command smuggling.
function normalizeCrlf(value) {
  return String(value ?? '').replace(/\r\n|\r|\n/g, '\r\n')
}

function dotStuff(body) {
  return normalizeCrlf(body).replace(/(^|\r\n)\./g, '$1..')
}

function encodeMimeMessage({ from, to, subject, text, html }) {
  const boundary = `sw_${randomBytes(12).toString('hex')}`
  const cleanSubject = String(subject || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
  const encodedSubject = /[^\x20-\x7e]/.test(cleanSubject)
    ? `=?UTF-8?B?${Buffer.from(cleanSubject, 'utf8').toString('base64')}?=`
    : cleanSubject
  const headers = [
    `From: ${from}`,
    `To: ${to.join(', ')}`,
    `Subject: ${encodedSubject}`,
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
    normalizeCrlf(text || ''),
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    normalizeCrlf(html || ''),
    `--${boundary}--`,
    '',
  ]
  return dotStuff(`${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`)
}

function smtpError(message, code = 0) {
  const err = new Error(message)
  err.smtpCode = code
  return err
}

// Buffered line-by-line SMTP response reader that detaches cleanly before
// STARTTLS upgrade and resets both buffer and queued lines on attach.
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
    closedError = error || smtpError('SMTP connection error', 0)
    if (waiter) {
      const reject = waiter.reject
      waiter = null
      reject(closedError)
    }
  }
  const onClose = () => {
    if (!closedError) closedError = smtpError('SMTP connection closed unexpectedly', 0)
    if (waiter) {
      const reject = waiter.reject
      waiter = null
      reject(closedError)
    }
  }

  const detach = () => {
    socket.off('data', onData)
    socket.off('error', onError)
    socket.off('close', onClose)
    // Keep a no-op error listener on the detached raw socket so any late
    // transport error after STARTTLS never becomes an uncaught exception.
    socket.on('error', () => {})
    buffer = ''
    lines.length = 0
  }

  const attach = (next) => {
    socket = next
    buffer = ''
    lines.length = 0
    closedError = null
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
      if (!/^\d{3}-/.test(line)) throw smtpError('Unexpected SMTP server response.', 0)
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
    detach,
    attach,
    readReply,
    write,
    async command(cmd, expectedCodes) {
      await write(`${cmd}\r\n`)
      const reply = await readReply()
      if (!expectedCodes.includes(reply.code)) {
        throw smtpError(`SMTP rejected command (code ${reply.code}).`, reply.code)
      }
      return reply
    },
  }
}

export async function sendSmtpMail({
  host,
  connectHost = null,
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
  allowPlaintextLoopback = false,
}) {
  const cleanHost = String(host || '').trim()
  if (!cleanHost || hasHeaderBreak(cleanHost)) throw smtpError('SMTP host is required.', 500)
  const cleanPort = Number(port)
  if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) throw smtpError('Invalid SMTP port.', 500)
  const cleanFrom = sanitizeAddress(from, 'from')
  const recipients = (Array.isArray(to) ? to : [to]).map((addr) => sanitizeAddress(addr, 'recipient'))
  if (!recipients.length) throw smtpError('At least one recipient email is required.', 500)
  if (hasHeaderBreak(user) || hasHeaderBreak(pass)) throw smtpError('Invalid SMTP credentials.', 500)

  const targetIpOrHost = connectHost || cleanHost
  const rawSocket = await new Promise((resolve, reject) => {
    const conn = secure
      ? tls.connect({ host: targetIpOrHost, port: cleanPort, servername: cleanHost })
      : net.connect({ host: targetIpOrHost, port: cleanPort })
    const timer = setTimeout(() => {
      conn.destroy(smtpError('SMTP connection timed out.', 0))
    }, timeoutMs)
    const onAbort = () => conn.destroy(smtpError('SMTP connection aborted.', 0))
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

  const reader = createReader(rawSocket)
  // Always destroy the currently active socket (handles post-STARTTLS cleanly).
  const timer = setTimeout(() => reader.socket.destroy(smtpError('SMTP timed out.', 0)), timeoutMs)
  const onAbort = () => reader.socket.destroy(smtpError('SMTP aborted.', 0))
  signal?.addEventListener('abort', onAbort, { once: true })

  try {
    const greeting = await reader.readReply()
    if (greeting.code !== 220) throw smtpError(`SMTP greeting failed (code ${greeting.code}).`, greeting.code)

    let ehlo = await reader.command('EHLO shapewall.local', [250])
    let caps = ehlo.lines.join('\n').toUpperCase()
    let encrypted = Boolean(secure)

    if (!encrypted && caps.includes('STARTTLS')) {
      await reader.command('STARTTLS', [220])
      // Detach BEFORE upgrading so TLS handshake bytes never enter the SMTP line buffer.
      const baseSocket = reader.socket
      reader.detach()
      const tlsSocket = await new Promise((resolve, reject) => {
        const upgraded = tls.connect({ socket: baseSocket, servername: cleanHost })
        upgraded.once('secureConnect', () => resolve(upgraded))
        upgraded.once('error', reject)
      })
      reader.attach(tlsSocket)
      encrypted = true
      ehlo = await reader.command('EHLO shapewall.local', [250])
      caps = ehlo.lines.join('\n').toUpperCase()
    }

    if (user || pass) {
      if (!encrypted && !allowPlaintextLoopback) {
        throw smtpError('SMTP server does not support TLS; refusing to send credentials in plaintext.', 530)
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
    if (dataReply.code !== 250) throw smtpError(`SMTP rejected message data (code ${dataReply.code}).`, dataReply.code)
    await reader.command('QUIT', [221, 250]).catch(() => null)
    return { ok: true }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
    reader.socket.destroy()
  }
}
