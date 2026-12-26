export const KEEP_CURRENT_EXPIRY = 'current'
export const CUSTOM_EXPIRY = 'custom'

export function resolveShareExpiry(selection: string, date: string, now = Date.now()): number | null | undefined {
  if (selection !== CUSTOM_EXPIRY) return expiresInForSelection(selection)
  const duration = new Date(date).getTime() - now
  if (!Number.isFinite(duration) || duration <= 0 || duration > 365 * 86400000) {
    throw new RangeError('Invalid share expiration')
  }
  return duration
}

export function expiresInForSelection(selection: string): number | null | undefined {
  if (selection === KEEP_CURRENT_EXPIRY) return undefined
  const milliseconds = Number(selection)
  return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : null
}

export function needsNewSharePasscode(
  enabled: boolean,
  alreadyProtected: boolean,
  passcode: string,
): boolean {
  if (!enabled) return false
  if (!alreadyProtected && passcode.length === 0) return true
  // A new or replaced passcode must be at least 4 characters (the server
  // enforces the same minimum); short codes are trivially brute-forced.
  return passcode.length > 0 && passcode.length < 4
}

export const SHARE_PASSCODE_MIN_LENGTH = 4
