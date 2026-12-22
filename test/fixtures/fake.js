// Runs the scenario given against test/fixtures/fake-avahi.py on a private
// bus. A failed check throws, which exits non-zero.
const os = require('bare-os')
const path = require('bare-path')
const { Advertiser, Browser } = require('../..')
const { once, run } = require('../helpers')

const TYPE = '_bbtest._udp'
const DBUS = 'org.freedesktop.DBus'

function check(ok, msg) {
  if (!ok) throw new Error('Failed: ' + msg)
}

async function fails(object, code) {
  const err = await once(object, 'error')

  object.destroy()

  check(err.code === code, `expected ${code}, got ${err.message}`)

  return err
}

async function resolves(browser) {
  const ups = []

  browser.on('up', (service) => ups.push(service))

  await once(browser, 'up', (service) => service.name === 'changes' && service.port === 2000)

  browser.destroy()

  const plain = ups.find((service) => service.name === 'plain')

  check(plain !== undefined, 'up for plain')
  check(
    JSON.stringify(plain) ===
      '{"name":"plain","type":"_bbtest._udp","host":"fake.local","addresses":["10.0.0.7"],"port":1000,"txt":{"tag":"a1b2","flag":""}}',
    'plain ' + JSON.stringify(plain)
  )

  const changes = ups.filter((service) => service.name === 'changes').map((service) => service.port)

  check(JSON.stringify(changes) === '[1000,2000]', 'up again when the port changes: ' + changes)
}

// Each of 600 names resolves and goes, but for flood-0, whose resolver fails.
// 256 resolvers run at once and 256 names wait in line, served in order, and
// the rest are dropped. The fake refuses past 257 objects, the browser's own
// and 256 resolvers.
async function flood() {
  const browser = new Browser({ type: '_flood._udp' })
  const ups = []
  let downs = 0

  browser.on('error', (err) => {
    check(err.message.includes('Invalid name'), 'only flood-0 fails: ' + err.message)
    check(browser._resolvers === 256, 'its place went to the line: ' + browser._resolvers)
  })

  browser.on('up', (service) => ups.push(service.name))

  await once(browser, 'down', () => ++downs === 511)

  const heard = Array.from({ length: 511 }, (_, i) => 'flood-' + (i + 1))

  check(JSON.stringify(ups) === JSON.stringify(heard), 'in order, the newest dropped: ' + ups)
  check(browser._services.size === 1, 'only flood-0 left, unresolved: ' + browser._services.size)

  browser.destroy()
}

const scenarios = {
  async failure() {
    const err = await fails(
      new Advertiser({ type: TYPE, name: 'fail', port: 4000 }),
      'ADVERTISE_FAILED'
    )

    check(err.message.includes('Not permitted'), 'carries the Avahi message: ' + err.message)
  },

  async denied() {
    await fails(new Advertiser({ type: TYPE, name: 'denied', port: 4000 }), 'LOCAL_NETWORK_DENIED')
  },

  async collision() {
    const ad = new Advertiser({ type: TYPE, name: 'collide', port: 4000 })
    const name = await once(ad, 'advertise')

    ad.destroy()

    check(name === 'collide #2' && ad.name === name, 'renamed after a network collision: ' + name)
  },

  async 'browse-failure'() {
    const err = await fails(new Browser({ type: '_fail._udp' }), 'BROWSE_FAILED')

    check(err.message.includes('Too many objects'), 'carries the Avahi message: ' + err.message)
  },

  async resolve() {
    const browser = new Browser({ type: TYPE })

    await resolves(browser)

    check(browser._prepare === true, 'used ServiceBrowserPrepare')
  },

  async legacy() {
    const browser = new Browser({ type: TYPE })

    await resolves(browser)

    check(browser._prepare === false, 'fell back to ServiceBrowserNew')
  },

  async txt() {
    const browser = new Browser({ type: '_dupes._udp' })
    const { txt } = await once(browser, 'up')

    browser.destroy()

    check(
      JSON.stringify(Object.entries(txt)) === '[["tag","first"],["flag",""],["__proto__","kept"]]',
      'the first of a key in any case wins: ' + JSON.stringify(Object.entries(txt))
    )
  },

  async stale() {
    const browser = new Browser({ type: '_stale._udp' })
    const events = []

    browser.on('up', (service) => events.push('up ' + service.addresses))
    browser.on('down', (service) => events.push('down ' + service.name))

    await once(browser, 'up', (service) => service.addresses[0] === '10.0.0.3')

    browser.destroy()

    check(
      JSON.stringify(events) === '["up 10.0.0.2","down stale","up 10.0.0.3"]',
      'down while only the unresolved interface is left: ' + JSON.stringify(events)
    )
  },

  // Two browsers at once, each with bounds of its own
  async flood() {
    await Promise.all([flood(), flood()])
  },

  async filter() {
    const heard = []
    const ups = []
    const browser = new Browser({
      type: '_filter._udp',
      filter: (name) => {
        heard.push(name)
        return name === 'refused' ? false : undefined
      }
    })

    browser.on('up', (service) => ups.push(service.name))

    await once(browser, 'up')

    browser.destroy()

    check(JSON.stringify(heard) === '["refused","kept","refused"]', 'each name: ' + heard)
    check(JSON.stringify(ups) === '["kept"]', 'anything but false keeps it: ' + ups)
  },

  async gone() {
    const ad = new Advertiser({ type: TYPE, name: 'gone', port: 4000 })
    const browser = new Browser({ type: TYPE })

    await Promise.all([once(ad, 'advertise'), once(browser, 'up')])

    const errors = Promise.all([once(ad, 'error'), once(browser, 'error')])

    os.kill(Number(os.getEnv('FAKE_PID')))

    for (const err of await errors) {
      check(err.code === 'SERVICE_UNAVAILABLE', 'SERVICE_UNAVAILABLE, got ' + err.message)
    }

    ad.destroy()
    browser.destroy()
  },

  async impostor() {
    const ad = new Advertiser({ type: TYPE, name: 'first', port: 4000 })
    const browser = new Browser({ type: TYPE })

    await Promise.all([once(ad, 'advertise'), once(browser, 'up')])

    for (const object of [ad, browser]) {
      object.on('error', (err) => check(false, 'no error from the impostor: ' + err.message))
    }

    browser.on('up', (service) => {
      check(service.name !== 'impostor', 'no up from the impostor: ' + JSON.stringify(service))
    })

    const impostor = run('python3', [
      path.join(__dirname, 'impostor.py'),
      os.getEnv('DBUS_SYSTEM_BUS_ADDRESS')
    ])

    const { code } = await impostor.exited

    check(code === 0, 'the impostor ran: ' + impostor.output)

    // The bus queued the impostor's signals ahead of both: a real up from a
    // new advertisement, and a reply on the advertiser's connection.
    const late = new Advertiser({ type: TYPE, name: 'late', port: 4000 })

    await Promise.all([
      once(browser, 'up', (service) => service.name === 'late'),
      ad._bus.call('/org/freedesktop/DBus', DBUS, 'GetId', '', [], DBUS)
    ])

    ad.destroy()
    browser.destroy()
    late.destroy()
  }
}

scenarios[Bare.argv[2]]()
