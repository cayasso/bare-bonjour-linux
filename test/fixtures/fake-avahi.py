#!/usr/bin/env python3

# Just enough of avahi-daemon's D-Bus API, on a private bus, to drive the
# states a real daemon only reaches on a busy network. Like Avahi, it sends
# its signals to the client that owns the object. Each behaviour hangs off
# the name or type the test uses:
#
#   name "fail"      Commit gives StateChanged FAILURE
#   name "collide"   the first Commit gives StateChanged COLLISION
#   name "denied"    AddService answers NotPermittedError
#   type "_fail._udp"  the browser signals Failure once started
#   name "changes"   the resolver finds port 1000, then port 2000
#   type "_dupes._udp" a TXT that repeats a key, once in another case
#   type "_stale._udp" "stale" on two interfaces, of which the one that
#                      resolves goes before the other resolves
#   type "_flood._udp" 600 names, each gone once it resolves, and no
#                      resolver for "flood-0"
#   type "_filter._udp" "refused" on two interfaces and "kept" between
#
# It prints "resolver <name>" for each resolver it makes.
#
# A service once established shows up in every browser of its type.
#
# With --legacy there's no Server2, as before Avahi 0.8, and ServiceBrowserNew
# signals ItemNew before its reply, which is the race Server2 fixes. With
# --objects <n> a client may hold at most n objects, as Avahi's
# objects-per-client-max, 1024 unless set.

import sys

import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

DBusGMainLoop(set_as_default=True)

ADDRESS = sys.argv[1]
LEGACY = '--legacy' in sys.argv
OBJECTS = int(sys.argv[sys.argv.index('--objects') + 1]) if '--objects' in sys.argv else 1024

ITEMS = {
    '_dupes._udp': [('dupes', 2)],
    '_stale._udp': [('stale', 2), ('stale', 3)],
    '_flood._udp': [('flood-%d' % i, 2) for i in range(600)],
    '_filter._udp': [('refused', 2), ('kept', 2), ('refused', 3)],
}

bus = dbus.bus.BusConnection(ADDRESS)
loop = GLib.MainLoop()
objects = {}
counter = [0]


def new_path(kind):
    counter[0] += 1
    return '/Client1/%s%d' % (kind, counter[0])


def signal(path, iface, member, signature, *args):
    message = dbus.lowlevel.SignalMessage(path, iface, member)
    message.set_destination(objects[path].owner)
    if signature:
        message.append(signature=signature, *args)
    bus.send_message(message)


class EntryGroup(dbus.service.Object):
    def __init__(self, path, owner):
        dbus.service.Object.__init__(self, bus, path)
        self.path = path
        self.owner = owner
        self.name = None
        self.type = None
        self.collided = False

    @dbus.service.method('org.freedesktop.Avahi.EntryGroup', in_signature='iiussssqaay')
    def AddService(self, interface, protocol, flags, name, type, domain, host, port, txt):
        if name == 'denied':
            raise dbus.exceptions.DBusException('Not permitted', name='org.freedesktop.Avahi.NotPermittedError')
        self.name = str(name)
        self.type = str(type)

    @dbus.service.method('org.freedesktop.Avahi.EntryGroup')
    def Commit(self):
        if self.name == 'fail':
            GLib.idle_add(signal, self.path, 'org.freedesktop.Avahi.EntryGroup', 'StateChanged', 'is', 4, 'Not permitted')
        elif self.name == 'collide' and not self.collided:
            self.collided = True
            GLib.idle_add(signal, self.path, 'org.freedesktop.Avahi.EntryGroup', 'StateChanged', 'is', 3, '')
        else:
            GLib.idle_add(signal, self.path, 'org.freedesktop.Avahi.EntryGroup', 'StateChanged', 'is', 2, '')
            GLib.idle_add(announce, self.name, self.type)

    @dbus.service.method('org.freedesktop.Avahi.EntryGroup')
    def Reset(self):
        self.name = None

    @dbus.service.method('org.freedesktop.Avahi.EntryGroup')
    def Free(self):
        free(self)


class ServiceBrowser(dbus.service.Object):
    def __init__(self, path, owner, type):
        dbus.service.Object.__init__(self, bus, path)
        self.path = path
        self.owner = owner
        self.type = str(type)

    def items(self):
        if self.type == '_fail._udp':
            signal(self.path, 'org.freedesktop.Avahi.ServiceBrowser', 'Failure', 's', 'Too many objects')
            return
        for name, interface in ITEMS.get(self.type, [('plain', 2), ('changes', 2)]):
            signal(self.path, 'org.freedesktop.Avahi.ServiceBrowser', 'ItemNew', 'iisssu', interface, 0, name, self.type, 'local', 0)

    @dbus.service.method('org.freedesktop.Avahi.ServiceBrowser')
    def Start(self):
        GLib.idle_add(self.items)

    @dbus.service.method('org.freedesktop.Avahi.ServiceBrowser')
    def Free(self):
        free(self)


class ServiceResolver(dbus.service.Object):
    def __init__(self, path, owner, interface, protocol, name, type):
        dbus.service.Object.__init__(self, bus, path)
        self.path = path
        self.owner = owner
        self.args = (interface, protocol, name, type)
        self.started = False

    def found(self, port, address='10.0.0.7'):
        interface, protocol, name, type = self.args
        entries = [b'tag=a1b2', b'flag']
        if type == '_dupes._udp':
            entries = [b'tag=first', b'flag', b'tag=second', b'TAG=third', b'__proto__=kept']
        txt = dbus.Array([dbus.ByteArray(entry) for entry in entries], signature='ay')
        signal(self.path, 'org.freedesktop.Avahi.ServiceResolver', 'Found', 'iissssisqaayu',
               interface, protocol, name, type, 'local', 'fake.local', protocol, address, port, txt, 0)

    def remove(self):
        interface, protocol, name, type = self.args
        for obj in list(objects.values()):
            if isinstance(obj, ServiceBrowser) and obj.owner == self.owner and obj.type == type:
                signal(obj.path, 'org.freedesktop.Avahi.ServiceBrowser', 'ItemRemove', 'iisssu',
                       interface, protocol, name, type, 'local', 0)

    def resolve(self):
        self.started = True
        type = self.args[3]
        if type == '_stale._udp':
            stale = [obj for obj in objects.values()
                     if isinstance(obj, ServiceResolver) and obj.owner == self.owner and obj.args[3] == type]
            if len(stale) == 2 and all(obj.started for obj in stale):
                first, second = sorted(stale, key=lambda obj: obj.args[0])
                first.found(1000, '10.0.0.2')
                first.remove()
                second.found(1000, '10.0.0.3')
            return
        self.found(1000)
        if self.args[2] == 'changes':
            self.found(2000)
        if type == '_flood._udp':
            self.remove()

    @dbus.service.method('org.freedesktop.Avahi.ServiceResolver')
    def Start(self):
        GLib.idle_add(self.resolve)

    @dbus.service.method('org.freedesktop.Avahi.ServiceResolver')
    def Free(self):
        free(self)


def announce(name, type):
    for obj in list(objects.values()):
        if isinstance(obj, ServiceBrowser) and obj.type == type:
            signal(obj.path, 'org.freedesktop.Avahi.ServiceBrowser', 'ItemNew', 'iisssu', 2, 0, name, type, 'local', 0)


def free(obj):
    obj.remove_from_connection()
    del objects[obj.path]


class Server(dbus.service.Object):
    def __init__(self):
        dbus.service.Object.__init__(self, bus, '/')

    def make(self, kind, sender, *args):
        if sum(1 for obj in objects.values() if obj.owner == sender) >= OBJECTS:
            raise dbus.exceptions.DBusException('Too many objects', name='org.freedesktop.Avahi.TooManyObjectsError')
        obj = kind(new_path(kind.__name__), sender, *args)
        if kind is ServiceResolver:
            print('resolver', args[2], flush=True)
        objects[obj.path] = obj
        return dbus.ObjectPath(obj.path)

    @dbus.service.method('org.freedesktop.Avahi.Server', out_signature='o', sender_keyword='sender')
    def EntryGroupNew(self, sender):
        return self.make(EntryGroup, sender)

    @dbus.service.method('org.freedesktop.Avahi.Server', in_signature='s', out_signature='s')
    def GetAlternativeServiceName(self, name):
        return name + ' #2'

    @dbus.service.method('org.freedesktop.Avahi.Server', in_signature='iissu', out_signature='o',
                         sender_keyword='sender', async_callbacks=('reply', 'error'))
    def ServiceBrowserNew(self, interface, protocol, type, domain, flags, sender, reply, error):
        path = self.make(ServiceBrowser, sender, type)
        # The signals go out before the reply that names their path.
        objects[path].items()
        reply(path)

    @dbus.service.method('org.freedesktop.Avahi.Server', in_signature='iisssiu', out_signature='o',
                         sender_keyword='sender', async_callbacks=('reply', 'error'))
    def ServiceResolverNew(self, interface, protocol, name, type, domain, aprotocol, flags, sender, reply, error):
        path = self.make(ServiceResolver, sender, interface, protocol, name, type)
        objects[path].resolve()
        reply(path)

    if not LEGACY:
        @dbus.service.method('org.freedesktop.Avahi.Server2', in_signature='iissu', out_signature='o',
                             sender_keyword='sender')
        def ServiceBrowserPrepare(self, interface, protocol, type, domain, flags, sender):
            return self.make(ServiceBrowser, sender, type)

        @dbus.service.method('org.freedesktop.Avahi.Server2', in_signature='iisssiu', out_signature='o',
                             sender_keyword='sender')
        def ServiceResolverPrepare(self, interface, protocol, name, type, domain, aprotocol, flags, sender):
            if name == 'flood-0':
                raise dbus.exceptions.DBusException('Invalid name', name='org.freedesktop.Avahi.InvalidServiceNameError')
            return self.make(ServiceResolver, sender, interface, protocol, name, type)


server = Server()
bus.request_name('org.freedesktop.Avahi')

print('ready', flush=True)

loop.run()
