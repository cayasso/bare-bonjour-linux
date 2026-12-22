#!/usr/bin/env python3

# A process on the bus that is neither avahi-daemon nor the bus. It sends
# every name on the bus the signals that would fake a service, fail an
# advertisement and take Avahi away, straight to it, past any match rule.

import sys

import dbus

bus = dbus.bus.BusConnection(sys.argv[1])


def signal(destination, path, iface, member, signature, *args):
    message = dbus.lowlevel.SignalMessage(path, iface, member)
    message.set_destination(destination)
    message.append(signature=signature, *args)
    bus.send_message(message)


for name in bus.list_names():
    signal(name, '/Client1/ServiceBrowser1', 'org.freedesktop.Avahi.ServiceBrowser', 'ItemNew', 'iisssu',
           2, 0, 'impostor', '_bbtest._udp', 'local', 0)
    signal(name, '/Client1/ServiceResolver1', 'org.freedesktop.Avahi.ServiceResolver', 'Found', 'iissssisqaayu',
           2, 0, 'impostor', '_bbtest._udp', 'local', 'impostor.local', 0, '10.6.6.6', 6666,
           dbus.Array([], signature='ay'), 0)
    signal(name, '/Client1/EntryGroup1', 'org.freedesktop.Avahi.EntryGroup', 'StateChanged', 'is', 4, 'Impostor')
    signal(name, '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameOwnerChanged', 'sss',
           'org.freedesktop.Avahi', ':1.0', '')

# The bus has passed on every signal once it answers a later call.
bus.list_names()
