const test = require('brittle')
const b4a = require('b4a')
const { Browser } = require('..')
const {
  TYPE,
  uniqueName,
  once,
  advertise,
  browse,
  up,
  down,
  count,
  roundTrip
} = require('./helpers')

const opts = { timeout: 20000 }

test('constructor validates its options', (t) => {
  t.exception.all(() => new Browser(), /INVALID_TYPE/)
  t.exception.all(() => new Browser({ type: '_myapp' }), /INVALID_TYPE/)
  t.exception.all(() => new Browser({ type: '_' + 'a'.repeat(16) + '._udp' }), /INVALID_TYPE/)

  for (const filter of [null, 'kept', {}]) {
    t.exception.all(
      () => new Browser({ type: TYPE, filter }),
      /^TypeError: filter must be a function$/
    )
  }
})

test('constructor keeps its options', (t) => {
  const browser = browse(t)

  t.is(browser.type, TYPE)
  t.is(browse(t, '_bbtest._tcp').type, '_bbtest._tcp')
})

test('up carries the service', opts, async (t) => {
  const browser = browse(t)
  const ad = advertise(t, { port: 4321, txt: { tag: 'a1b2' } })

  const service = await up(browser, ad.name)

  t.is(service.name, ad.name)
  t.is(service.type, TYPE)
  t.is(service.port, 4321)
  t.alike(service.txt, { tag: 'a1b2' }, 'no Avahi cookie in the txt')
  t.ok(service.host.endsWith('.local'), 'host ' + service.host)
  t.ok(service.addresses.length > 0, 'has an address')

  const v6 = service.addresses.findIndex((address) => address.includes(':'))
  const v4 = service.addresses.findLastIndex((address) => !address.includes(':'))

  t.ok(v6 === -1 || v4 < v6, 'IPv4 first: ' + service.addresses)
})

test('link-local IPv6 carries its interface', opts, async (t) => {
  const browser = browse(t)
  const ad = advertise(t)

  const service = await once(
    browser,
    'up',
    (service) => service.name === ad.name && service.addresses.some((a) => /^fe80:/i.test(a))
  )

  const address = service.addresses.find((a) => /^fe80:/i.test(a))

  t.ok(/^fe80:[0-9a-f:]+%[\w.-]+$/i.test(address), address)
})

test('down once the advertiser is destroyed', opts, async (t) => {
  const browser = browse(t)
  const ad = advertise(t)

  await up(browser, ad.name)

  const gone = down(browser, ad.name)

  ad.destroy()

  t.alike(await gone, { name: ad.name, type: TYPE })
})

test('two services', opts, async (t) => {
  const browser = browse(t)
  const a = advertise(t, { port: 4001 })
  const b = advertise(t, { port: 4002 })

  const [x, y] = await Promise.all([up(browser, a.name), up(browser, b.name)])

  t.is(x.port, 4001)
  t.is(y.port, 4002)
})

test('two browsers', opts, async (t) => {
  const a = browse(t)
  const b = browse(t)
  const ad = advertise(t)

  const [x, y] = await Promise.all([up(a, ad.name), up(b, ad.name)])

  t.is(x.name, ad.name)
  t.is(y.name, ad.name)
})

test('a browser hears only its own type', opts, async (t) => {
  const other = browse(t, '_bbother._udp')
  const heard = []

  other.on('up', (service) => heard.push(service.name))

  const browser = browse(t)
  const ad = advertise(t)

  await up(browser, ad.name)

  // Its own type coming up proves it had every chance to hear the first
  const mine = advertise(t, { type: '_bbother._udp' })

  await up(other, mine.name)

  t.alike(heard, [mine.name])
})

test('a UTF-8 name', opts, async (t) => {
  const browser = browse(t)
  const ad = advertise(t, { name: uniqueName('Salón de Ana 😀 ') })

  t.is((await up(browser, ad.name)).name, ad.name)
})

test('a name of exactly 63 bytes', opts, async (t) => {
  const name = uniqueName('é'.repeat(27)) + 'a'

  t.is(b4a.byteLength(name), 63)

  const browser = browse(t)

  advertise(t, { name })

  t.is((await up(browser, name)).name, name)
})

test('txt with UTF-8, an empty value and several keys', opts, async (t) => {
  const txt = { a: '1', empty: '', long: 'x'.repeat(200), utf8: 'ñü€', 'with space': 'v=1' }
  const browser = browse(t)
  const ad = advertise(t, { txt })

  t.alike((await up(browser, ad.name)).txt, txt)
})

test('an empty txt', opts, async (t) => {
  const browser = browse(t)
  const ad = advertise(t)

  t.alike((await up(browser, ad.name)).txt, {})
})

test('destroy twice', opts, async (t) => {
  const browser = browse(t)
  const ad = advertise(t)

  await up(browser, ad.name)

  browser.destroy()
  t.execution(() => browser.destroy())
})

test('destroy right after new emits nothing', opts, async (t) => {
  const ad = advertise(t)

  await once(ad, 'advertise')

  const browser = new Browser({ type: TYPE })
  const counted = count(browser)

  browser.destroy()

  await roundTrip(t)

  t.is(counted.events, 0)
})

test('Symbol.dispose destroys it', opts, async (t) => {
  const browser = new Browser({ type: TYPE })
  const counted = count(browser)

  browser[Symbol.dispose]()

  await roundTrip(t)

  t.is(counted.events, 0)
})

test('no events after destroy', opts, async (t) => {
  const browser = browse(t)
  const ad = advertise(t)

  await up(browser, ad.name)

  browser.destroy()

  // Count from here on: before, it may hear other services of the type
  const counted = count(browser)

  ad.destroy()

  await roundTrip(t)

  t.is(counted.events, 0, 'heard neither the down nor the round trip')
})

test('no up after destroy while services are resolving', opts, async (t) => {
  const ad = advertise(t)

  await once(ad, 'advertise')

  const browser = new Browser({ type: TYPE })
  const witness = browse(t)

  let destroyed = false

  browser.on('up', () => {
    if (destroyed) t.fail('up after destroy')
  })

  // Destroyed at once, it leaves resolvers that Avahi already started
  await up(witness, ad.name)

  destroyed = true
  browser.destroy()

  await roundTrip(t)

  t.pass('no up after destroy')
})
