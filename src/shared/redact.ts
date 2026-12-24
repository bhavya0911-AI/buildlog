/**
 * Removes obvious credentials. Runs when a transcript is imported, so secrets never
 * reach the database, the screen, an export or a Claude prompt.
 */
const RULES: { label: string; pattern: RegExp }[] = [
  { label: 'private key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
  { label: 'Anthropic key', pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}/g },
  { label: 'API key', pattern: /\bsk-(?:proj-|svcacct-|or-v1-)?[A-Za-z0-9_-]{20,}/g },
  { label: 'Stripe key', pattern: /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { label: 'webhook secret', pattern: /\bwhsec_[A-Za-z0-9+/=]{16,}/g },
  { label: 'GitHub token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g },
  { label: 'GitLab token', pattern: /\bglpat-[A-Za-z0-9_-]{18,}/g },
  { label: 'npm token', pattern: /\bnpm_[A-Za-z0-9]{30,}/g },
  { label: 'Figma token', pattern: /\bfig[dopu]_[A-Za-z0-9_-]{20,}/g },
  { label: 'Slack token', pattern: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { label: 'Google key', pattern: /\bAIza[A-Za-z0-9_-]{30,}/g },
  { label: 'AWS key', pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { label: 'token', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
]

const BEARER = /\b(Bearer|Basic)\s+([A-Za-z0-9._~+/-]{20,}=*)/g
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@"'`]+):([^\s/@"'`]+)@/gi
const QUERY_SECRET = /([?&](?:access_token|api_key|apikey|token|secret|signature|sig|password)=)([^&\s"'`#)]{8,})/gi
// NAME=value, "name": "value" and name: 'value', where the name says it is a secret.
const ASSIGNMENT =
  /((?:["'`]?)\b[A-Za-z0-9_.-]*(?:api[_-]?key|secret(?:[_-]?(?:key|access[_-]?key))?|access[_-]?token|auth[_-]?token|refresh[_-]?token|peer[_-]?token|_token|password|passwd|private[_-]?key|client[_-]?secret)\b["'`]?\s*[:=]\s*)(["'`]?)([^\s"'`,;)}\]]{8,})\2/gi

/** Code such as `token = useToken()` or `${API_KEY}` is not a secret; a random-looking literal is. */
function looksLikeSecret(value: string, quoted: boolean): boolean {
  if (/^\[redacted/.test(value)) return false
  if (/^(?:process\.|import\.|env\.|\$|<|%|your[-_]|xxx|\*{3}|example|changeme|placeholder|undefined|null|true|false|string\b)/i.test(value)) return false
  if (/[({]/.test(value) || /^[a-z]+(?:[A-Z][a-z]+)+$/.test(value) || /^[A-Za-z_]+(?:\.[A-Za-z_]+)+$/.test(value)) return false
  if (/^(?:\/|\.\/|~\/)/.test(value)) return false
  const hasDigit = /\d/.test(value)
  const hasLetter = /[A-Za-z]/.test(value)
  return (hasDigit && hasLetter) || (quoted && value.length >= 12 && !/^[a-z]+(?:[-_ ][a-z]+)*$/i.test(value))
}

interface Redaction {
  text: string
  count: number
}

export function redactWithCount(input: string): Redaction {
  if (!input) return { text: input, count: 0 }
  let count = 0
  let text = input
  for (const { label, pattern } of RULES) {
    text = text.replace(pattern, () => (count++, `[redacted: ${label}]`))
  }
  text = text.replace(BEARER, (_m, scheme: string) => (count++, `${scheme} [redacted: token]`))
  if (text.includes('://')) text = text.replace(URL_PASSWORD, (_m, head: string) => (count++, `${head}:[redacted]@`))
  text = text.replace(QUERY_SECRET, (_m, head: string) => (count++, `${head}[redacted]`))
  // Slow to look for, and every such name holds one of these.
  if (/key|secret|token|passw/i.test(text)) text = text.replace(ASSIGNMENT, (match, head: string, quote: string, value: string) => {
    if (!looksLikeSecret(value, quote !== '')) return match
    count++
    return `${head}${quote}[redacted]${quote}`
  })
  return { text, count }
}

export function redact(input: string): string {
  return redactWithCount(input).text
}
