// With no system bus, or one without avahi-daemon, both emit
// SERVICE_UNAVAILABLE and the process ends by itself.
const { Advertiser, Browser } = require('../..')

const ad = new Advertiser({ type: '_bbtest._udp', name: 'unavailable', port: 4000 })
const browser = new Browser({ type: '_bbtest._udp' })

for (const object of [ad, browser]) {
  object.on('error', (err) => {
    console.log(err.message)
    object.destroy()
  })
}
