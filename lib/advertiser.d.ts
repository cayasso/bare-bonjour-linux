import { EventEmitter, EventMap } from 'bare-events'
import BonjourError from './errors'

export interface AdvertiserOptions {
  /** `_<service>._udp` or `_<service>._tcp`, the service 1 to 15 letters, digits or hyphens */
  type: string
  /** At most 63 bytes of UTF-8 */
  name: string
  /** From 1 to 65535 */
  port: number
  /** Printable ASCII keys without `=`, at most 255 bytes per `key=value` entry */
  txt?: { [key: string]: string }
}

export interface AdvertiserEventMap extends EventMap {
  /** Avahi established the service under `name`, again after a rename */
  advertise: [name: string]
  error: [error: BonjourError]
}

export default class Advertiser extends EventEmitter<AdvertiserEventMap> {
  constructor(opts: AdvertiserOptions)

  readonly type: string
  /** The advertised name, which Avahi changes on a collision */
  readonly name: string
  readonly port: number
  readonly txt: { [key: string]: string }

  /** Withdraws the service, no event follows */
  destroy(): void

  [Symbol.dispose](): void
}
