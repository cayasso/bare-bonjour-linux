const binding = require('../binding')
const errors = require('./errors')

const AVAHI = 'org.freedesktop.Avahi'
const DBUS = 'org.freedesktop.DBus'

// Hear avahi-daemon leave the bus, and its signals whether or not it
// addresses them to us.
const RULES = [
  `type='signal',sender='${DBUS}',member='NameOwnerChanged',arg0='${AVAHI}'`,
  `type='signal',sender='${AVAHI}'`
]

// D-Bus errors that mean avahi-daemon isn't there to answer.
const UNAVAILABLE = new Set([
  'org.freedesktop.DBus.Error.ServiceUnknown',
  'org.freedesktop.DBus.Error.NameHasNoOwner',
  'org.freedesktop.DBus.Error.NoReply',
  'org.freedesktop.DBus.Error.NoServer',
  'org.freedesktop.DBus.Error.Disconnected'
])

const DENIED = new Set([
  'org.freedesktop.DBus.Error.AccessDenied',
  'org.freedesktop.Avahi.AccessDeniedError',
  'org.freedesktop.Avahi.NotPermittedError'
])

// A private connection to the system bus for one Advertiser or Browser. The
// owner hears Avahi's signals on _onsignal() and failures on _onerror(). Once
// avahi-daemon is gone the connection closes, and nothing answers after a
// close. Nothing waits on a clock: avahi-daemon or the bus always answers,
// and the bus answers for the daemon if it leaves without replying.
module.exports = exports = class Bus {
  constructor(owner) {
    try {
      this._handle = binding.open(this, this._onreply, this._onsignal)
    } catch (err) {
      throw errors.SERVICE_UNAVAILABLE(err.message)
    }

    this._owner = owner
    this._calls = new Map()
    this._closed = false
    this._avahi = null

    // The bus answers these before it passes on any later call to Avahi, so
    // the rules apply, and avahi-daemon's connection is known, before Avahi
    // sends anything for us. Anyone on the bus can signal us past the rules,
    // so only that connection is heard.
    for (const rule of RULES) {
      this.call('/org/freedesktop/DBus', DBUS, 'AddMatch', 's', [rule], DBUS).catch((err) =>
        owner._onerror(err)
      )
    }

    this.call('/org/freedesktop/DBus', DBUS, 'GetNameOwner', 's', [AVAHI], DBUS)
      .then(([name]) => {
        this._avahi = name
      })
      .catch((err) => owner._onerror(err))
  }

  call(path, iface, member, signature = '', args = [], destination = AVAHI) {
    if (this._closed) return new Promise(() => {})

    return new Promise((resolve, reject) => {
      const serial = binding.call(this._handle, destination, path, iface, member, signature, args)

      this._calls.set(serial, { resolve, reject })
    })
  }

  close() {
    if (this._closed) return
    this._closed = true

    binding.close(this._handle)
  }

  _lose(msg) {
    this.close()
    this._owner._onerror(errors.SERVICE_UNAVAILABLE(msg))
  }

  _onreply(serial, name, args) {
    const call = this._calls.get(serial)
    if (call === undefined) return // A bus that lets anyone reply

    this._calls.delete(serial)

    if (name === '') return call.resolve(args)

    const msg = typeof args[0] === 'string' ? args[0] : name

    if (UNAVAILABLE.has(name) || name.startsWith('org.freedesktop.DBus.Error.Spawn.')) {
      return this._lose(msg)
    }

    if (DENIED.has(name)) return call.reject(errors.LOCAL_NETWORK_DENIED(msg))

    const err = new Error(`${msg} (${name})`)
    err.dbus = name
    call.reject(err)
  }

  // Only libdbus itself sends with no sender, and only the bus as DBUS.
  _onsignal(sender, iface, member, args) {
    if (sender === '') {
      if (iface === 'org.freedesktop.DBus.Local') this._lose('The system bus disconnected')
    } else if (sender === DBUS) {
      if (member === 'NameOwnerChanged' && args[1] !== '') {
        this._lose('avahi-daemon left the system bus')
      }
    } else if (sender === this._avahi) {
      this._owner._onsignal(iface, member, args)
    }
  }
}
