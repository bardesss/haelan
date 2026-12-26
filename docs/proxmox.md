# Proxmox

The command is in [the README](../README.md#proxmox). It runs a
[Community Scripts](https://community-scripts.org) installer from [`proxmox/`](../proxmox), pinned to
the current release, and so are the scripts it fetches in turn.

## What it does

It creates an unprivileged Debian 13 container with 2 cores, 4 GB of memory and 12 GB of disk, installs
Node, builds haelan from the latest release rather than running the Docker image, writes a systemd
unit, and prints the address to open. That lands on the same setup wizard.

haelan runs as its own `haelan` user. The code is in `/opt/haelan`, which it cannot write to. The
database, the key and the backups are in `/opt/haelan_data`, which only that user can read.

## Updating

Run the same command in the container's own console. On the Proxmox host it creates a new container.

An update builds the new release beside the running copy and swaps it in when it is ready. If the new
release does not start, the old one is put back. `/opt/haelan_data` is left alone.

## How far it has been tested

One install has been reported on a real Proxmox host: the container was created and haelan started.
Whether 4 GB of memory and 12 GB of disk are the right sizes has not been measured, and arm64 has not
been tried, so Docker is the better-tested way.
[#232](https://github.com/bardesss/haelan/issues/232) is the place for another report.

The scripts are not in the Community Scripts catalogue. [Their bar for a new
script](https://github.com/community-scripts/ProxmoxVED/pull/2264) is six months of age and 600 stars.
That does not matter for running them from here.
