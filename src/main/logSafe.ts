import { homedir } from 'os'

// The one way the main process writes to its log (#535). People paste logs into public bug reports, so a log line
// never carries a sign-in, a key, or the Mac's home folder:
// - only an error's message is written, never the whole error (a failed Flickr request carries its signed header)
// - anything that looks like an OAuth value is replaced with "hidden"
// - the home folder is written as ~
// - a line is cut to about 300 characters

const MAX = 300

const HIDE: Array<[RegExp, string]> = [
  [/(oauth_[a-z_]+)=("[^"]*"|[^&\s"',;)]+)/gi, '$1=hidden'],                                   // oauth_token=…, oauth_signature="…"
  [/\bOAuth\s+[^\n]*/g, 'OAuth hidden'],                                                         // a whole Authorization header
  [/("?(?:oauth_token|oauth_token_secret|oauth_verifier|token|tokenSecret|secret|apiSecret|apiKey|key)"?\s*:\s*)"[^"]*"/gi, '$1"hidden"'],   // a sign-in or key file's JSON
  [/\b(api_key|api_sig|auth_token)=([^&\s"',;)]+)/gi, '$1=hidden'],
]

// A line made safe to log: no sign-in values, no home folder, not too long
export function safeText(text: string): string {
  let s = String(text)
  for (const [re, to] of HIDE) s = s.replace(re, to)
  const home = homedir()
  if (home && home.length > 1) s = s.split(home).join('~')
  s = s.replace(/\s+/g, ' ').trim()
  return s.length > MAX ? s.slice(0, MAX - 1) + '…' : s
}

// The short message of an error, never the whole object. A damaged saved file's read error quotes a piece of the file
// (which would be the sign-in or the key), so a JSON reading error is named, not quoted.
export function errText(err: unknown): string {
  if (err instanceof SyntaxError) return 'the saved file could not be read'
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code
    return safeText(err.message || (code ? String(code) : err.name))
  }
  if (err === undefined || err === null) return 'unknown error'
  return safeText(typeof err === 'string' ? err : String(err))
}

// Writes "[flickrfetch] label: message" to the log
export function logError(label: string, err?: unknown): void {
  process.stderr.write(`[flickrfetch] ${safeText(label)}${err === undefined ? '' : `: ${errText(err)}`}\n`)
}

// Writes a plain line to the log, made safe the same way
export function logLine(text: string): void {
  process.stderr.write(`[flickrfetch] ${safeText(text)}\n`)
}
