import { EventEmitter, EventMap } from 'bare-events'
import BonjourError from './errors'

export interface BrowserOptions {
  /** `_<service>._udp` or `_<service>._tcp` */
  type: string
  /** Given each name as Avahi reports it; one it returns `false` for is never resolved */
  filter?: (name: string) => boolean
}

export interface Service {
  name: string
  type: string
  host: string
  /** IPv4 first, link-local IPv6 with its interface as in `fe80::1%eth0` */
  addresses: string[]
  port: number
  txt: { [key: string]: string }
}

export interface BrowserEventMap extends EventMap {
  /** A service resolved, again when its addresses, port or txt change */
  up: [service: Service]
  down: [service: Pick<Service, 'name' | 'type'>]
  error: [error: BonjourError]
}

export default class Browser extends EventEmitter<BrowserEventMap> {
  constructor(opts: BrowserOptions)

  readonly type: string

  /** Stops browsing, no event follows */
  destroy(): void

  [Symbol.dispose](): void
}
