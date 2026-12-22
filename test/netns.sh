#!/bin/sh
# Two hosts on one link make browsing across a network testable on one
# machine: network namespaces joined by a veth pair, each with its own system
# bus and avahi-daemon. Root required. `up` prints the environment to pass to
# the test run, `down` takes it all away again.
set -e

[ "$(id -u)" -eq 0 ] || { echo "netns.sh needs root (ip netns)" >&2; exit 1; }

for tool in ip dbus-daemon avahi-daemon; do
  command -v $tool >/dev/null || { echo "$tool not found" >&2; exit 1; }
done

dir=/run/bare-bonjour-linux

down() {
  for host in a b; do
    pids=$(ip netns pids bbtest-$host 2>/dev/null) || continue
    [ -z "$pids" ] || kill $pids 2>/dev/null || true
    ip netns del bbtest-$host
  done
  rm -rf $dir
}

case "$1" in
  up)
    [ ! -e $dir ] || { echo "the rig is up already, take it down first" >&2; exit 1; }
    trap down EXIT
    mkdir $dir

    ip netns add bbtest-a
    ip netns add bbtest-b
    ip link add bbtest-a netns bbtest-a type veth peer name bbtest-b netns bbtest-b

    n=1
    for host in a b; do
      ip -n bbtest-$host link set lo up
      ip -n bbtest-$host addr add 10.77.0.$n/24 dev bbtest-$host
      ip -n bbtest-$host link set bbtest-$host up
      n=2

      printf '[server]\nhost-name=bbtest-%s\nallow-interfaces=bbtest-%s\n' $host $host >$dir/$host.conf

      # Both return once they're ready: dbus-daemon listens before it forks,
      # and avahi-daemon owns its name on the bus. Each runs in the netns, so
      # down finds it there, and avahi-daemon gets its own /run/avahi-daemon.
      (umask 000 && ip netns exec bbtest-$host dbus-daemon --system --address=unix:path=$dir/$host.bus --nopidfile --fork)
      DBUS_SYSTEM_BUS_ADDRESS=unix:path=$dir/$host.bus ip netns exec bbtest-$host sh -c \
        "mount -t tmpfs tmpfs /run/avahi-daemon && avahi-daemon -D --no-chroot --no-drop-root -f $dir/$host.conf"
    done

    trap - EXIT
    echo "BONJOUR_NETNS_A=unix:path=$dir/a.bus BONJOUR_NETNS_B=unix:path=$dir/b.bus"
    ;;
  down)
    down
    ;;
  *)
    echo "usage: netns.sh up|down" >&2
    exit 1
    ;;
esac
