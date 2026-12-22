const os = require('bare-os')
const fs = require('bare-fs')
const path = require('bare-path')
const { spawn, spawnSync } = require('bare-subprocess')
const { Advertiser, Browser } = require('..')

exports.isCI = !!os.getEnv('CI')

exports.TYPE = '_bbtest._udp'

// Set by test/netns.sh: the system buses of two hosts on one link
exports.netns =
  os.getEnv('BONJOUR_NETNS_A') && os.getEnv('BONJOUR_NETNS_B')
    ? { a: os.getEnv('BONJOUR_NETNS_A'), b: os.getEnv('BONJOUR_NETNS_B') }
    : null

exports.uniqueName = function uniqueName(prefix = 'bbtest-') {
  return prefix + Math.random().toString(16).slice(2, 10)
}

exports.has = function has(command) {
  return spawnSync('sh', ['-c', 'command -v ' + command]).status === 0
}

// Whether avahi-daemon owns its name on the system bus
exports.hasAvahi = function hasAvahi() {
  const result = spawnSync('dbus-send', [
    '--system',
    '--print-reply',
    '--dest=org.freedesktop.DBus',
    '/org/freedesktop/DBus',
    'org.freedesktop.DBus.NameHasOwner',
    'string:org.freedesktop.Avahi'
  ])

  return result.status === 0 && result.stdout.toString().includes('boolean true')
}

// The first event that passes filter. The test's own timeout bounds the wait
exports.once = function once(emitter, name, filter = () => true) {
  return new Promise((resolve) => {
    emitter.on(name, function listener(value) {
      if (!filter(value)) return

      emitter.off(name, listener)
      resolve(value)
    })
  })
}

exports.advertise = function advertise(t, opts = {}) {
  const ad = new Advertiser({ type: exports.TYPE, name: exports.uniqueName(), port: 4000, ...opts })
  t.teardown(() => ad.destroy())
  return ad
}

exports.browse = function browse(t, type = exports.TYPE) {
  const browser = new Browser({ type })
  t.teardown(() => browser.destroy())
  return browser
}

exports.up = function up(browser, name) {
  return exports.once(browser, 'up', (service) => service.name === name)
}

exports.down = function down(browser, name) {
  return exports.once(browser, 'down', (service) => service.name === name)
}

// Counts the events an object emits from now on
exports.count = function count(emitter) {
  const counted = { events: 0 }

  for (const name of ['advertise', 'up', 'down', 'error']) emitter.on(name, () => counted.events++)

  return counted
}

// A service of its own, advertised and browsed end to end: anything an
// object destroyed before could still emit would have come by then
exports.roundTrip = async function roundTrip(t) {
  const browser = exports.browse(t)
  const ad = exports.advertise(t)

  await exports.up(browser, ad.name)

  ad.destroy()
  browser.destroy()
}

exports.openDescriptors = function openDescriptors() {
  return fs.readdirSync('/proc/self/fd').length
}

// Runs a command. waitFor(...parts) resolves once a line of its output, on
// stdout or stderr, holds every part
exports.run = function run(command, args, env = {}) {
  const child = spawn(command, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...Object.fromEntries(os.getEnvKeys().map((key) => [key, os.getEnv(key)])), ...env }
  })

  const waiting = new Set()
  let output = ''

  child.stdout.on('data', ondata)
  child.stderr.on('data', ondata)

  function ondata(data) {
    output += data.toString()

    for (const wait of waiting) {
      if (matches(output, wait.parts)) {
        waiting.delete(wait)
        wait.resolve()
      }
    }
  }

  const exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve({ code, signal }))
  })

  return {
    exited,
    get output() {
      return output
    },
    get pid() {
      return child.pid
    },
    waitFor(...parts) {
      return new Promise((resolve) => {
        if (matches(output, parts)) resolve()
        else waiting.add({ parts, resolve })
      })
    },
    kill() {
      child.kill()
      return exited
    }
  }
}

function matches(output, parts) {
  return output.split('\n').some((line) => parts.every((part) => line.includes(part)))
}

// Runs test/fixtures/<name> in a child Bare
exports.fixture = function fixture(name, args = [], env = {}) {
  return exports.run(os.execPath(), [path.join(__dirname, 'fixtures', name), ...args], env)
}

// A bus of our own, so that a fixture can meet no Avahi or a fake one
exports.privateBus = async function privateBus(t) {
  const bus = exports.run('dbus-daemon', ['--session', '--nofork', '--print-address=1'])
  t.teardown(() => bus.kill())

  await bus.waitFor('unix:')

  return bus.output.split('\n')[0].trim()
}

// Starts test/fixtures/fake-avahi.py on address, once it owns its name
exports.fakeAvahi = async function fakeAvahi(t, address, args = []) {
  const fake = exports.run('python3', [
    path.join(__dirname, 'fixtures', 'fake-avahi.py'),
    address,
    ...args
  ])
  t.teardown(() => fake.kill())

  await fake.waitFor('ready')

  return fake
}

// Whether test/fixtures/fake-avahi.py can run
exports.hasFakeAvahi = function hasFakeAvahi() {
  return exports.has('dbus-daemon') && spawnSync('python3', ['-c', 'import dbus, gi']).status === 0
}
