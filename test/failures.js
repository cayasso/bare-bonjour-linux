const test = require('brittle')
const { fixture, privateBus, fakeAvahi, has, hasFakeAvahi } = require('./helpers')

const opts = { timeout: 20000 }

// test/fixtures/no-system-bus.js prints the message of each error it gets
function unavailable(t, run) {
  const errors = run.output.split('\n').filter((line) => line.startsWith('SERVICE_UNAVAILABLE'))

  t.is(errors.length, 2, 'from the advertiser and the browser: ' + run.output)
}

test('no system bus emits SERVICE_UNAVAILABLE', opts, async (t) => {
  const run = fixture('no-system-bus.js', [], { DBUS_SYSTEM_BUS_ADDRESS: 'unix:path=/dev/null' })

  t.alike(await run.exited, { code: 0, signal: 0 })
  unavailable(t, run)
})

test(
  'a bus without avahi-daemon emits SERVICE_UNAVAILABLE',
  { ...opts, skip: !has('dbus-daemon') },
  async (t) => {
    const address = await privateBus(t)
    const run = fixture('no-system-bus.js', [], { DBUS_SYSTEM_BUS_ADDRESS: address })

    t.alike(await run.exited, { code: 0, signal: 0 })
    unavailable(t, run)
  }
)

// The rest run test/fixtures/fake.js against test/fixtures/fake-avahi.py
const fake = { ...opts, skip: !hasFakeAvahi() }

async function scenario(t, name, args = []) {
  const address = await privateBus(t)
  const daemon = await fakeAvahi(t, address, args)
  const run = fixture('fake.js', [name], {
    DBUS_SYSTEM_BUS_ADDRESS: address,
    FAKE_PID: String(daemon.pid)
  })

  t.alike(await run.exited, { code: 0, signal: 0 }, run.output)

  return daemon
}

test('an entry group FAILURE emits ADVERTISE_FAILED', fake, (t) => scenario(t, 'failure'))

test('an Avahi permission error emits LOCAL_NETWORK_DENIED', fake, (t) => scenario(t, 'denied'))

test('a COLLISION on the network renames and advertises again', fake, (t) =>
  scenario(t, 'collision')
)

test('a browser Failure emits BROWSE_FAILED', fake, (t) => scenario(t, 'browse-failure'))

test('resolves through ServiceBrowserPrepare, with up again on a change', fake, (t) =>
  scenario(t, 'resolve')
)

test('before Avahi 0.8, no signal sent ahead of its reply is lost', fake, (t) =>
  scenario(t, 'legacy', ['--legacy'])
)

test('the first of a repeated txt key wins, in any case', fake, (t) => scenario(t, 'txt'))

test('down while only interfaces that never resolved are left', fake, (t) => scenario(t, 'stale'))

test('a flood of names stays within the resolvers and the line', fake, (t) =>
  scenario(t, 'flood', ['--objects', '257'])
)

test('a name the filter refuses never reaches a resolver', fake, async (t) => {
  const daemon = await scenario(t, 'filter')

  // Made in the order Avahi reported them, so any for "refused" came first
  await daemon.waitFor('resolver kept')

  t.absent(daemon.output.includes('resolver refused'), daemon.output)
})

test('avahi-daemon leaving the bus emits SERVICE_UNAVAILABLE', fake, (t) => scenario(t, 'gone'))

test('signals from anyone but avahi-daemon and the bus are not heard', fake, (t) =>
  scenario(t, 'impostor')
)
