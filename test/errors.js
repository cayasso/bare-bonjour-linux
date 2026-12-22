const test = require('brittle')
const BonjourError = require('../lib/errors')

const CODES = [
  'INVALID_TYPE',
  'INVALID_NAME',
  'INVALID_PORT',
  'INVALID_TXT',
  'LOCAL_NETWORK_DENIED',
  'SERVICE_UNAVAILABLE',
  'ADVERTISE_FAILED',
  'BROWSE_FAILED'
]

test('errors are exactly the shared codes', (t) => {
  const statics = Object.getOwnPropertyNames(BonjourError).filter((name) => /^[A-Z_]+$/.test(name))

  t.alike(statics.sort(), CODES.toSorted())
})

test('each code has a static constructor with a default message', (t) => {
  for (const code of CODES) {
    const err = BonjourError[code]()

    t.ok(err instanceof BonjourError, code)
    t.ok(err instanceof Error, code + ' is an Error')
    t.is(err.code, code)
    t.is(err.name, 'BonjourError')
    t.ok(err.message.startsWith(code + ': ') && err.message.length > code.length + 2, err.message)
  }
})

test('a message given replaces the default', (t) => {
  const err = BonjourError.SERVICE_UNAVAILABLE('avahi-daemon left the system bus')

  t.is(err.message, 'SERVICE_UNAVAILABLE: avahi-daemon left the system bus')
})
