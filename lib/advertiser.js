const EventEmitter = require('bare-events')
const b4a = require('b4a')
const Bus = require('./bus')
const { checkType, checkName, checkPort, checkTxt } = require('./check')
const constants = require('./constants')
const errors = require('./errors')

const { SERVER, ENTRY_GROUP, IF_UNSPEC, PROTO_UNSPEC, PUBLISH_NO_COOKIE } = constants
const { ESTABLISHED, COLLISION, FAILURE, COLLISION_ERROR } = constants

module.exports = exports = class Advertiser extends EventEmitter {
  constructor(opts = {}) {
    super()

    const { type, name, port, txt = {} } = opts

    checkType(type, 'type')
    checkName(name, 'name')
    checkPort(port, 'port')
    checkTxt(txt, 'txt')

    this.type = type
    this.name = name
    this.port = port
    this.txt = txt

    this._destroyed = false
    this._bus = null
    this._group = null

    this._start().catch((err) => this._onerror(err))
  }

  destroy() {
    if (this._destroyed) return
    this._destroyed = true

    // Avahi frees the entry group along with the connection.
    if (this._bus !== null) this._bus.close()
  }

  [Symbol.dispose]() {
    this.destroy()
  }

  [Symbol.for('bare.inspect')]() {
    return {
      __proto__: { constructor: Advertiser },
      type: this.type,
      name: this.name,
      port: this.port,
      txt: this.txt
    }
  }

  async _start() {
    this._bus = new Bus(this)

    const [group] = await this._bus.call('/', SERVER, 'EntryGroupNew')

    this._group = group

    await this._add()
  }

  // Another service on this host holding the name fails AddService at once,
  // one elsewhere on the network shows up later as a COLLISION state.
  async _add() {
    const txt = Object.entries(this.txt).map(([key, value]) => b4a.from(key + '=' + value))

    try {
      await this._call('AddService', 'iiussssqaay', [
        IF_UNSPEC,
        PROTO_UNSPEC,
        PUBLISH_NO_COOKIE,
        this.name,
        this.type,
        '',
        '',
        this.port,
        txt
      ])
    } catch (err) {
      if (err.dbus !== COLLISION_ERROR) throw err

      await this._rename()

      return this._add()
    }

    await this._call('Commit')
  }

  async _rename() {
    const [name] = await this._bus.call('/', SERVER, 'GetAlternativeServiceName', 's', [this.name])

    this.name = name
  }

  // Avahi withdrew the service, so publish it again under a new name.
  async _recover() {
    await this._rename()
    await this._call('Reset')
    await this._add()
  }

  _call(member, signature, args) {
    return this._bus.call(this._group, ENTRY_GROUP, member, signature, args)
  }

  _onsignal(iface, member, [state, message]) {
    if (iface !== ENTRY_GROUP) return

    if (state === ESTABLISHED) {
      this.emit('advertise', this.name)
    } else if (state === COLLISION) {
      this._recover().catch((err) => this._onerror(err))
    } else if (state === FAILURE) {
      this._onerror(errors.ADVERTISE_FAILED(message || 'Avahi could not advertise ' + this.name))
    }
  }

  _onerror(err) {
    if (this._destroyed) return

    this.emit('error', err.code === undefined ? errors.ADVERTISE_FAILED(err.message) : err)
  }
}
