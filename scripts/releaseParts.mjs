// What the release check (releaseCheck.mjs) reads and expects, apart so the tests can try it without a DMG.
import { FuseV1Options } from '@electron/fuses'

const ON = 49, OFF = 48   // how Electron writes its switches

export const SWITCHES = [
  ['RunAsNode', OFF], ['EnableNodeOptionsEnvironmentVariable', OFF], ['EnableNodeCliInspectArguments', OFF],
  ['EnableEmbeddedAsarIntegrityValidation', ON], ['OnlyLoadAppFromAsar', ON],
]
export const ONLY_EXCEPTION = 'com.apple.security.cs.allow-jit'

/** The names of the exceptions an app asks Apple for, from codesign's own answer. */
export const exceptionsIn = xml => [...xml.matchAll(/<key>([^<]+)<\/key>\s*<true\s*\/>/g)].map(m => m[1])
/** The checksum, size and version latest-mac.yml gives for one file. */
export function listed(yml, name) {
  const part = yml.split(/\n\s*- url: /).slice(1).find(p => p.split('\n')[0].trim() === name) ?? ''
  return { version: /^version: (\S+)/m.exec(yml)?.[1], sha512: /sha512: (\S+)/.exec(part)?.[1], size: Number(/size: (\d+)/.exec(part)?.[1]) }
}
export const switchProblems = wire => SWITCHES.filter(([name, want]) => wire[FuseV1Options[name]] !== want).map(([name]) => name)
