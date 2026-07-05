import fs from 'node:fs'
import path from 'node:path'
import winston, { type Logform } from 'winston'
import { env } from '../config/env'

const LOGS_DIR = path.join(process.cwd(), 'logs')

if (env.NODE_ENV === 'production' && !fs.existsSync(LOGS_DIR)) {
  fs.mkdirSync(LOGS_DIR, { recursive: true })
}

const PHI_PATTERNS: RegExp[] = [
  /\b91-\d{4}-\d{4}-\d{4}\b/g,
  /\b\d{2}-\d{4}-\d{4}-\d{4}\b/g,
  /\bABHA[:\s]*[\w-]+\b/gi,
  /\bpatientName[:\s]*["']?[^"',\n}]+/gi,
  /\babhaId[:\s]*["']?[^"',\n}]+/gi,
  /\bclinicalNotes[:\s]*["']?[^"',\n}]+/gi,
  /\bdiagnosis[:\s]*["']?[^"',\n}]+/gi,
]

function redactPhi(value: string): string {
  let redacted = value
  for (const pattern of PHI_PATTERNS) {
    redacted = redacted.replace(pattern, '[REDACTED]')
  }
  return redacted
}

function sanitizeLogValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactPhi(value)
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeLogValue)
  }
  if (value !== null && typeof value === 'object') {
    const sanitized: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value)) {
      if (
        ['name', 'patientName', 'abhaId', 'clinicalNotes', 'diagnosis', 'contact', 'email'].includes(
          key
        )
      ) {
        sanitized[key] = '[REDACTED]'
      } else {
        sanitized[key] = sanitizeLogValue(nested)
      }
    }
    return sanitized
  }
  return value
}

const redactFormat = winston.format((info: Logform.TransformableInfo) => {
  if (typeof info.message === 'string') {
    info.message = redactPhi(info.message)
  }
  for (const key of Object.keys(info)) {
    if (key !== 'level' && key !== 'timestamp') {
      info[key] = sanitizeLogValue(info[key])
    }
  }
  return info
})

const transports: winston.transport[] = [
  new winston.transports.Console({
    format:
      env.NODE_ENV === 'production'
        ? winston.format.combine(
            winston.format.timestamp(),
            redactFormat(),
            winston.format.json()
          )
        : winston.format.combine(
            winston.format.colorize(),
            winston.format.timestamp({ format: 'HH:mm:ss' }),
            redactFormat(),
            winston.format.printf(
              ({ timestamp, level, message, ...meta }: Logform.TransformableInfo) => {
              const metaStr =
                Object.keys(meta).length > 0
                  ? ` ${JSON.stringify(sanitizeLogValue(meta))}`
                  : ''
              return `${String(timestamp)} ${String(level)}: ${String(message)}${metaStr}`
            })
          ),
  }),
  new winston.transports.File({
    filename: path.join(LOGS_DIR, 'error.log'),
    level: 'error',
    format: winston.format.combine(
      winston.format.timestamp(),
      redactFormat(),
      winston.format.json()
    ),
  }),
]

if (env.NODE_ENV === 'production') {
  transports.push(
    new winston.transports.File({
      filename: path.join(LOGS_DIR, 'combined.log'),
      format: winston.format.combine(
        winston.format.timestamp(),
        redactFormat(),
        winston.format.json()
      ),
    })
  )
}

export const logger = winston.createLogger({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
  transports,
})
