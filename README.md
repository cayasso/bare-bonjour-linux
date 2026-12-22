# bare-bonjour-linux

Avahi (mDNS and DNS-SD) bindings for Bare on Linux, through the system's own avahi-daemon over D-Bus. Most apps use it through [`bare-bonjour`](https://github.com/cayasso/bare-bonjour).

```
npm i github:cayasso/bare-bonjour-linux
```

Needs `avahi-daemon` running (`sudo apt install avahi-daemon` on Debian and Ubuntu), and `libdbus-1-dev` to build. A Flatpak app needs `--system-talk-name=org.freedesktop.Avahi` in its `finish-args`.

## Usage

```js
const { Advertiser, Browser } = require('bare-bonjour-linux')

const browser = new Browser({ type: '_myapp._udp' })

browser.on('up', (service) => console.log('up', service.name, service.addresses, service.port))
browser.on('down', (service) => console.log('down', service.name))

const ad = new Advertiser({
  type: '_myapp._udp',
  name: 'kitchen',
  port: 4000,
  txt: { version: '1' }
})

ad.on('advertise', (name) => console.log('advertised as', name))
ad.on('error', (err) => console.error(err.code))

ad.destroy()
browser.destroy()
```

## API

`new Advertiser({ type, name, port, txt })` and `new Browser({ type, filter })` work like the advertisements and browsers of [`bare-bonjour`](https://github.com/cayasso/bare-bonjour#api), with `type` in full, as in `_myapp._udp`. Used directly, a browser reports every address the system resolved: `bare-bonjour` adds the address checks, the limits, and suspend and resume. Errors are `BonjourError`s, also exported here; a `filter` that isn't a function throws a `TypeError`.

Avahi renames a service whose name is taken, as `kitchen #2`, and `advertise` fires again with the new name.

## Testing

```
npm test
```

Runs against the machine's own avahi-daemon. `sh test/netns-run.sh` also runs two hosts over network namespaces; it needs root.

## License

Apache-2.0
