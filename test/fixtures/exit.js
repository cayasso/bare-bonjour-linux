// Exits with an advertiser and a browser alive: the addon tears their
// connections down without a crash.
const { Advertiser, Browser } = require('../..')

const name = 'exit-' + Bare.pid
new Advertiser({ type: '_bbtest._udp', name, port: 4000 })
const browser = new Browser({ type: '_bbtest._udp' })

browser.on('up', (service) => {
  if (service.name === name) Bare.exit(0)
})
