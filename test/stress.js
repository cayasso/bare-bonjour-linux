const test = require('brittle')
const { Advertiser, Browser } = require('..')
const { isCI, TYPE, uniqueName, once, advertise, up, openDescriptors } = require('./helpers')

const ROUNDS = 150

test(
  `${ROUNDS} rounds of new, advertise or up, and destroy`,
  { skip: isCI, timeout: 600000 },
  async (t) => {
    const ad = advertise(t)

    await once(ad, 'advertise')

    const before = openDescriptors()

    for (let i = 0; i < ROUNDS; i++) {
      if (i % 2 === 0) {
        const browser = new Browser({ type: TYPE })

        await up(browser, ad.name)

        browser.destroy()
      } else {
        const other = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 + i })

        await once(other, 'advertise')

        other.destroy()
      }
    }

    t.is(openDescriptors(), before, 'no descriptor left open')
  }
)
