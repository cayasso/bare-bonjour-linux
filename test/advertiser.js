const test = require('brittle')
const { Advertiser } = require('..')
const { TYPE, uniqueName, once, advertise, browse, up, count, roundTrip } = require('./helpers')

test('constructor validates its options', (t) => {
  const good = { type: TYPE, name: 'a1b2c3', port: 4000 }

  t.exception.all(() => new Advertiser(), /INVALID_TYPE/)
  t.exception.all(() => new Advertiser({ ...good, type: 'myapp' }), /INVALID_TYPE: type must be/)
  t.exception.all(
    () => new Advertiser({ ...good, name: 'é'.repeat(32) }),
    /INVALID_NAME: name must be/
  )
  t.exception.all(() => new Advertiser({ ...good, port: '80' }), /INVALID_PORT: port must be/)
  t.exception.all(() => new Advertiser({ ...good, txt: { 'a=b': 'c' } }), /INVALID_TXT: txt keys/)
})

test('constructor keeps its options', (t) => {
  const ad = advertise(t, { name: 'a1b2c3', port: 4321, txt: { tag: 'a1b2' } })

  t.is(ad.type, TYPE)
  t.is(ad.name, 'a1b2c3')
  t.is(ad.port, 4321)
  t.alike(ad.txt, { tag: 'a1b2' })
})

test('advertise fires with the name asked for', { timeout: 20000 }, async (t) => {
  const name = uniqueName()
  const ad = advertise(t, { name })

  t.is(await once(ad, 'advertise'), name)
  t.is(ad.name, name)
})

test('a TCP service', { timeout: 20000 }, async (t) => {
  const browser = browse(t, '_bbtest._tcp')
  const ad = advertise(t, { type: '_bbtest._tcp' })

  t.is((await up(browser, ad.name)).type, '_bbtest._tcp')
})

test('a name another advertiser holds is renamed', { timeout: 20000 }, async (t) => {
  const name = uniqueName()
  const first = advertise(t, { name })

  await once(first, 'advertise')

  const second = advertise(t, { name, port: 4001 })
  const renamed = await once(second, 'advertise')

  t.not(renamed, name, 'Avahi renamed the second')
  t.ok(renamed.startsWith(name), 'keeping the name as a prefix: ' + renamed)
  t.is(second.name, renamed)
})

test('destroy twice', { timeout: 20000 }, async (t) => {
  const ad = advertise(t)

  await once(ad, 'advertise')

  ad.destroy()
  t.execution(() => ad.destroy())
})

test('destroy right after new emits nothing', { timeout: 20000 }, async (t) => {
  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  const counted = count(ad)

  ad.destroy()

  await roundTrip(t)

  t.is(counted.events, 0)
})

test('Symbol.dispose destroys it', { timeout: 20000 }, async (t) => {
  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  const counted = count(ad)

  ad[Symbol.dispose]()

  await roundTrip(t)

  t.is(counted.events, 0)
})

test('no events after destroy', { timeout: 20000 }, async (t) => {
  const ad = advertise(t)

  await once(ad, 'advertise')

  ad.destroy()

  const counted = count(ad)

  await roundTrip(t)

  t.is(counted.events, 0)
})
