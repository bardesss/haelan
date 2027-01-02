/** The source name of openGym's workouts. A renewed token needs the same one, or the history splits. */
export const OPENGYM = 'openGym'

/** An address without the slash at its end, or null for one that the adapter refuses (adapters/opengym/src/config.ts). */
export function adapterAddress(typed: string): string | null {
  const address = typed.trim()
  if (!/^https?:\/\/[^\s?#]+$/.test(address) || !URL.canParse(address)) return null
  const { username, password } = new URL(address)
  return username === '' && password === '' ? address.replace(/\/+$/, '') : null
}

/** The compose file of adapters/opengym/README.md, which a test holds this to. */
export function composeFile({ openGymUrl, haelanUrl, timeZone }: { openGymUrl: string, haelanUrl: string, timeZone: string }): string {
  // Compose reads a dollar sign as the start of a variable, and two as one dollar sign.
  const plain = (value: string): string => value.replaceAll('$', '$$$$')
  return `services:
  haelan-opengym:
    image: ghcr.io/bardesss/haelan-opengym:latest
    restart: unless-stopped
    environment:
      OPENGYM_URL: ${plain(openGymUrl)}
      OPENGYM_TOKEN: \${OPENGYM_TOKEN}
      HAELAN_URL: ${plain(haelanUrl)}
      HAELAN_TOKEN: \${HAELAN_TOKEN}
      TZ: ${timeZone}
    volumes: ['haelan-opengym:/data']
volumes:
  haelan-opengym:
`
}

/** openGym's own token is left for the reader to paste, so that haelan never gets it. */
export const envFile = (haelanToken: string): string => `OPENGYM_TOKEN=\nHAELAN_TOKEN=${haelanToken}\n`
