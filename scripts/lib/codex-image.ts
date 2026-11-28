// Image generation for scripts: Codex image endpoint (gpt-image-2) on the ChatGPT subscription, the same call as the
// ads engine (engine/src/providers/codex-images.ts) and ezcoder's generate_image tool. No FAL.
// Reads ~/.codex/auth.json (or $CODEX_HOME/auth.json; `codex login`), never prints or writes it.
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { randomUUID } from 'crypto'

function codexCreds(): { token: string; accountId?: string } {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  const t = JSON.parse(fs.readFileSync(path.join(home, 'auth.json'), 'utf-8')).tokens ?? {}
  if (!t.access_token) throw new Error('Codex not logged in (run `codex login`)')
  return { token: t.access_token, accountId: t.account_id }
}

/** Codex image call; retries 5xx / network errors up to 4 times with jittered backoff (never 4xx). */
export async function codexImagePng(prompt: string, size = '1536x1024'): Promise<Buffer> {
  const { token, accountId } = codexCreds()
  const version = '0.166.0'
  const body = JSON.stringify({ prompt, background: 'opaque', model: 'gpt-image-2', quality: 'high', size })
  const turnId = randomUUID()
  for (let attempt = 0; ; attempt++) {
    let res: Response, text: string
    try {
      res = await fetch('https://chatgpt.com/backend-api/codex/images/generations', {
        method: 'POST',
        headers: {
          Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`,
          ...(accountId ? { 'chatgpt-account-id': accountId } : {}),
          originator: 'codex_cli_rs', 'User-Agent': `codex_cli_rs/${version} (${os.type()} ${os.release()}; ${os.arch()})`,
          version, 'x-codex-image-turn-id': turnId,
        },
        body, signal: AbortSignal.timeout(300_000),
      })
      text = await res.text()
    } catch (e) {
      if (attempt >= 4) throw e
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt * (0.9 + Math.random() * 0.2)))
      continue
    }
    if (res.status >= 500 && attempt < 4) { await new Promise((r) => setTimeout(r, 500 * 2 ** attempt * (0.9 + Math.random() * 0.2))); continue }
    if (res.status < 200 || res.status >= 300) throw new Error(`codex image ${res.status}: ${text.slice(0, 200)}`)
    const b64 = (JSON.parse(text) as { data?: { b64_json?: string }[] }).data?.map((d) => d.b64_json).find((x) => typeof x === 'string' && x.length > 0)
    if (!b64) throw new Error('codex image returned no image (possibly moderation)')
    return Buffer.from(b64, 'base64')
  }
}
