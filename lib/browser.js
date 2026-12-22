const EventEmitter = require('bare-events')
const b4a = require('b4a')
const binding = require('../binding')
const Bus = require('./bus')
const { checkType, checkFunction } = require('./check')
const constants = require('./constants')
const errors = require('./errors')

const { SERVER, SERVER2, SERVICE_BROWSER, SERVICE_RESOLVER, IF_UNSPEC, PROTO_UNSPEC } = constants
const { UNKNOWN_METHOD } = constants

// Anyone on the network can make up names, so the resolvers at once, each one
// of the 1024 objects Avahi lets a client hold, and the items in line are
// bounded per browser. Past the line the newest is dropped.
const MAX_RESOLVERS = 256
const MAX_WAITING = 256

module.exports = exports = class Browser extends EventEmitter {
  constructor(opts = {}) {
    super()

    const { type, filter } = opts

    checkType(type, 'type')
    if (filter !== undefined) checkFunction(filter, 'filter')

    this.type = type

    this._filter = filter
    this._destroyed = false
    this._bus = null
    this._services = new Map()
    this._resolvers = 0
    this._waiting = new Set()

    // Avahi 0.8 makes browsers and resolvers stopped, to start once their
    // path is known. Before that, they start at once.
    this._prepare = true

    this._start().catch((err) => this._onerror(err))
  }

  destroy() {
    if (this._destroyed) return
    this._destroyed = true

    // Avahi frees the browser and its resolvers along with the connection.
    if (this._bus !== null) this._bus.close()
  }

  [Symbol.dispose]() {
    this.destroy()
  }

  [Symbol.for('bare.inspect')]() {
    return {
      __proto__: { constructor: Browser },
      type: this.type,
      services: [...this._services.keys()]
    }
  }

  async _start() {
    this._bus = new Bus(this)

    await this._new('ServiceBrowser', 'iissu', [IF_UNSPEC, PROTO_UNSPEC, this.type, '', 0])
  }

  // Makes and starts a ServiceBrowser or ServiceResolver, resolving with its
  // path. Signals carry what they are about, so any that come ahead of the
  // reply still find their service.
  async _new(kind, signature, args) {
    if (this._prepare) {
      try {
        const [path] = await this._bus.call('/', SERVER2, kind + 'Prepare', signature, args)

        await this._bus.call(path, 'org.freedesktop.Avahi.' + kind, 'Start')

        return path
      } catch (err) {
        if (!UNKNOWN_METHOD.has(err.dbus)) throw err

        this._prepare = false
      }
    }

    const [path] = await this._bus.call('/', SERVER, kind + 'New', signature, args)

    return path
  }

  _onsignal(iface, member, args) {
    if (iface === SERVICE_RESOLVER) {
      // A resolver that fails leaves its item unresolved until Avahi removes it.
      if (member === 'Found') this._onfound(args)
    } else if (iface === SERVICE_BROWSER) {
      if (member === 'ItemNew') this._onitemnew(args)
      else if (member === 'ItemRemove') this._onitemremove(args)
      else if (member === 'Failure') this._onerror(errors.BROWSE_FAILED(args[0]))
    }
  }

  // Avahi reports a service once for every interface and protocol it's seen
  // on, each with a resolver of its own, and it's gone once the last of them
  // removes it. A name the filter refuses is left as if never heard.
  _onitemnew([iface, protocol, name, , domain]) {
    const key = iface + ':' + protocol

    let service = this._services.get(name)

    if (service === undefined) {
      if (this._filter !== undefined && this._filter(name) === false) return
    } else if (service.items.has(key)) {
      return
    }

    if (this._waiting.size >= MAX_WAITING) return

    if (service === undefined) {
      service = { items: new Map(), host: null, port: 0, txt: {}, last: null }
      this._services.set(name, service)
    }

    const args = [iface, protocol, name, this.type, domain, protocol, 0]
    const item = { service, key, args, path: null, address: null }

    service.items.set(key, item)

    this._waiting.add(item)
    this._next()
  }

  _resolve(item) {
    this._resolvers++

    this._new('ServiceResolver', 'iisssiu', item.args).then(
      (path) => {
        item.path = path

        if (item.service.items.get(item.key) !== item) this._free(item)
      },
      (err) => {
        this._resolvers--
        this._next()
        this._onerror(err)
      }
    )
  }

  _next() {
    while (this._resolvers < MAX_RESOLVERS && this._waiting.size > 0) {
      const [item] = this._waiting

      this._waiting.delete(item)

      this._resolve(item)
    }
  }

  _onitemremove([iface, protocol, name]) {
    const service = this._services.get(name)
    const key = iface + ':' + protocol
    const item = service?.items.get(key)

    if (item === undefined) return

    service.items.delete(key)

    // One whose resolver is on its way is freed once its path comes.
    if (!this._waiting.delete(item) && item.path !== null) this._free(item)

    if (service.items.size > 0) return this._update(name, service)

    this._services.delete(name)

    if (service.last !== null) this.emit('down', { name, type: this.type })
  }

  _onfound([iface, protocol, name, , , host, , address, port, txt]) {
    const service = this._services.get(name)
    const item = service?.items.get(iface + ':' + protocol)

    if (item === undefined) return

    // Avahi reports link-local IPv6 addresses without their zone.
    item.address = /^fe80:/i.test(address) ? address + '%' + binding.interfaceName(iface) : address

    service.host = host
    service.port = port
    service.txt = toTxt(txt)

    this._update(name, service)
  }

  // Fires up again whenever the host, port, txt or addresses change.
  _update(name, service) {
    const addresses = []

    for (const { address } of service.items.values()) {
      if (address !== null && !addresses.includes(address)) addresses.push(address)
    }

    // Left with items that never resolved, it's down until one does.
    if (addresses.length === 0) {
      if (service.last !== null) {
        service.last = null
        this.emit('down', { name, type: this.type })
      }

      return
    }

    const up = {
      name,
      type: this.type,
      host: service.host,
      addresses: addresses.sort((a, b) => a.includes(':') - b.includes(':')),
      port: service.port,
      txt: service.txt
    }

    const last = JSON.stringify(up)

    if (last === service.last) return

    service.last = last

    this.emit('up', up)
  }

  _free(item) {
    this._bus.call(item.path, SERVICE_RESOLVER, 'Free').catch(() => {})

    this._resolvers--
    this._next()
  }

  _onerror(err) {
    if (this._destroyed) return

    this.emit('error', err.code === undefined ? errors.BROWSE_FAILED(err.message) : err)
  }
}

// RFC 6763 §6.4: each entry is key=value, or a bare key for a flag, keys
// ignore case, and only the first of a repeated key counts.
function toTxt(entries) {
  const txt = new Map()

  for (const entry of entries) {
    if (entry.byteLength === 0) continue

    const i = entry.indexOf(0x3d)
    const key = b4a.toString(entry, 'utf8', 0, i === -1 ? entry.byteLength : i)
    const lower = key.toLowerCase()

    if (!txt.has(lower)) txt.set(lower, [key, i === -1 ? '' : b4a.toString(entry, 'utf8', i + 1)])
  }

  return Object.fromEntries(txt.values())
}
