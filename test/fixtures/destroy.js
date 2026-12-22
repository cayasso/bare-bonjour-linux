// Destroys both once they work: nothing is left on the loop, so the process
// ends by itself.
const { Advertiser, Browser } = require('../..')

const name = 'destroy-' + Bare.pid
const ad = new Advertiser({ type: '_bbtest._udp', name, port: 4000 })
const browser = new Browser({ type: '_bbtest._udp' })

browser.on('up', (service) => {
  if (service.name !== name) return

  ad.destroy()
  browser.destroy()
})
