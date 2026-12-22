const { hasAvahi } = require('./test/helpers')

// Nearly every test needs avahi-daemon on the system bus, so stop the suite
// here rather than at the first test
if (!hasAvahi()) {
  console.error('avahi-daemon is not on the system bus, start it and run again')
  Bare.exitCode = 1
} else {
  require('./test/check')
  require('./test/errors')
  require('./test/advertiser')
  require('./test/browser')
  require('./test/failures')
  require('./test/interop')
  require('./test/teardown')
  require('./test/stress')
  require('./test/netns')
}
