const test = require('brittle')
const { netns, uniqueName, fixture } = require('./helpers')

const opts = { skip: !netns, timeout: 20000 }

// A Bare of its own on the system bus of one host, so that only the link
// joins the two
function host(t, bus, name, args = []) {
  const run = fixture(name, args, { DBUS_SYSTEM_BUS_ADDRESS: bus })
  t.teardown(() => run.kill())
  return run
}

test('a service advertised on one host comes up and goes down on the other', opts, async (t) => {
  const name = uniqueName()
  const browsing = host(t, netns.b, 'browse.js')
  const advertising = host(t, netns.a, 'advertise.js', [name])

  await browsing.waitFor('up', `"name":"${name}"`, '"host":"bbtest-a.local"', '"10.77.0.1"')
  t.pass('up with the host and address of the other end')

  await advertising.kill()
  await browsing.waitFor('down', `"name":"${name}"`)
  t.pass('down once the other host stopped advertising')
})

test('the same name on two hosts is renamed on the second', opts, async (t) => {
  const name = uniqueName()
  const first = host(t, netns.a, 'advertise.js', [name])

  await first.waitFor('advertise ' + name)

  const second = host(t, netns.b, 'advertise.js', [name])

  await second.waitFor('advertise ' + name + ' #2')
  t.pass('renamed after a collision on the network')
})
