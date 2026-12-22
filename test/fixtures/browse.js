// Browses until killed, printing each event.
const { Browser } = require('../..')

const browser = new Browser({ type: '_bbtest._udp' })

browser.on('up', (service) => console.log('up ' + JSON.stringify(service)))
browser.on('down', (service) => console.log('down ' + JSON.stringify(service)))
browser.on('error', (err) => console.log(err.message))
