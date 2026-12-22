// Advertises the name given until killed, printing each name it gets.
const { Advertiser } = require('../..')

const ad = new Advertiser({ type: '_bbtest._udp', name: Bare.argv[2], port: 4000 })

ad.on('advertise', (name) => console.log('advertise ' + name))
ad.on('error', (err) => console.log(err.message))
