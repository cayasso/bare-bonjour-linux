const test = require('brittle')
const { fixture } = require('./helpers')

const opts = { timeout: 20000 }

test('exiting with an advertiser and a browser alive', opts, async (t) => {
  const run = fixture('exit.js')

  t.alike(await run.exited, { code: 0, signal: 0 }, run.output)
})

test('destroy leaves nothing that keeps the process alive', opts, async (t) => {
  const run = fixture('destroy.js')

  t.alike(await run.exited, { code: 0, signal: 0 }, run.output)
})
