const test = require('brittle')
const { TYPE, uniqueName, once, advertise, browse, up, down, run, has } = require('./helpers')

// avahi-utils plays the part dns-sd plays on macOS: an outside oracle
const opts = { skip: !has('avahi-browse'), timeout: 20000 }

function command(t, name, args) {
  const child = run(name, args)
  t.teardown(() => child.kill())
  return child
}

test('avahi-browse sees the advertisement', opts, async (t) => {
  const ad = advertise(t, { txt: { tag: 'a1b2' } })

  // -p prints ;-separated lines, = for a resolved service, -r resolves it
  const browsing = command(t, 'avahi-browse', ['-p', '-r', TYPE])

  await browsing.waitFor('=;', ';' + ad.name + ';', ';4000;', '"tag=a1b2"')
  t.pass('avahi-browse -r has the name, the port and the txt')

  t.absent(browsing.output.includes('org.freedesktop.Avahi.cookie'), 'no cookie added to the txt')
})

test('avahi-browse sees destroy take it down', opts, async (t) => {
  const ad = advertise(t)
  const browsing = command(t, 'avahi-browse', ['-p', TYPE])

  await browsing.waitFor('+;', ';' + ad.name + ';')

  ad.destroy()

  await browsing.waitFor('-;', ';' + ad.name + ';')
  t.pass('avahi-browse saw it go')
})

test('a service from avahi-publish comes up and goes down', opts, async (t) => {
  const browser = browse(t)
  const name = uniqueName()
  const publishing = command(t, 'avahi-publish', ['-s', name, TYPE, '4555', 'tag=a1b2', 'flag'])

  const service = await up(browser, name)

  t.is(service.port, 4555)
  t.alike(service.txt, { tag: 'a1b2', flag: '' }, 'a key without = is a flag')

  const gone = down(browser, name)

  await publishing.kill()

  t.alike(await gone, { name, type: TYPE })
})

test('a name avahi-publish holds is renamed', opts, async (t) => {
  const name = uniqueName()
  const publishing = command(t, 'avahi-publish', ['-s', name, TYPE, '4555'])

  await publishing.waitFor('Established under name', name)

  const ad = advertise(t, { name })
  const renamed = await once(ad, 'advertise')

  t.not(renamed, name)
  t.ok(renamed.startsWith(name), renamed)
})
