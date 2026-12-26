import { randomBytes, scryptSync } from 'node:crypto'
import { emitKeypressEvents } from 'node:readline'

const username = process.argv[2]
if (!username || !/^[a-z0-9_-]{3,32}$/.test(username) || !process.stdin.isTTY) {
  console.error('Usage: node scripts/recover-owner.mjs <owner-username> (interactive terminal required)')
  process.exit(1)
}

function readSecret(label) {
  return new Promise((resolve, reject) => {
    const input = process.stdin
    emitKeypressEvents(input)
    process.stderr.write(label)
    input.setRawMode(true)
    input.resume()
    let value = ''
    const cleanup = () => {
      input.off('keypress', onKey)
      input.setRawMode(false)
      input.pause()
      process.stderr.write('\n')
    }
    function onKey(text, key) {
      if (key?.ctrl && key.name === 'c') { cleanup(); reject(new Error('Cancelled')); return }
      if (key?.name === 'return' || key?.name === 'enter') { cleanup(); resolve(value); return }
      if (key?.name === 'backspace') { value = [...value].slice(0, -1).join(''); return }
      if (text && !key?.ctrl && !key?.meta && value.length < 1024) value += text
    }
    input.on('keypress', onKey)
  })
}

try {
  const password = await readSecret('New owner password: ')
  const confirmation = await readSecret('Confirm password: ')
  if (password.length < 8 || password.length > 128 || password !== confirmation) throw new Error('Invalid or mismatched password')
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 })
  const encoded = 'scrypt$16384$8$5$' + salt.toString('base64url') + '$' + hash.toString('base64url')
  const owner = `SELECT id FROM users WHERE username = '${username}' AND role = 'owner'`
  console.log(`UPDATE users SET password_hash = '${encoded}' WHERE id IN (${owner});
INSERT INTO account_access (user_id, auth_epoch, updated_at)
SELECT id, 1, unixepoch() * 1000 FROM users WHERE username = '${username}' AND role = 'owner'
ON CONFLICT(user_id) DO UPDATE SET auth_epoch = account_access.auth_epoch + 1, updated_at = excluded.updated_at;
DELETE FROM sessions WHERE user_id IN (${owner});
DELETE FROM totp_login_challenges WHERE user_id IN (${owner});
UPDATE mcp_api_keys SET revoked_at = unixepoch() * 1000 WHERE user_id IN (${owner}) AND revoked_at IS NULL;`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
