// From Avahi's D-Bus interfaces and avahi-common/defs.h.

exports.SERVER = 'org.freedesktop.Avahi.Server'
exports.SERVER2 = 'org.freedesktop.Avahi.Server2'
exports.ENTRY_GROUP = 'org.freedesktop.Avahi.EntryGroup'
exports.SERVICE_BROWSER = 'org.freedesktop.Avahi.ServiceBrowser'
exports.SERVICE_RESOLVER = 'org.freedesktop.Avahi.ServiceResolver'

exports.IF_UNSPEC = -1
exports.PROTO_UNSPEC = -1

exports.ESTABLISHED = 2
exports.COLLISION = 3
exports.FAILURE = 4

// Avahi adds an org.freedesktop.Avahi.cookie entry to the TXT of every local
// service unless asked not to.
exports.PUBLISH_NO_COOKIE = 32

exports.COLLISION_ERROR = 'org.freedesktop.Avahi.CollisionError'

exports.UNKNOWN_METHOD = new Set([
  'org.freedesktop.DBus.Error.UnknownMethod',
  'org.freedesktop.DBus.Error.UnknownInterface'
])
