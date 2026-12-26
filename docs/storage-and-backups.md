# Storage and backups

How to make, keep and restore a backup is in
[the README](../README.md#backups-and-restoring-one). This page has the numbers and the reasons.

## How much disk

Measured in September 2026 on the author's own instance: one person, 741 days of history. The database
held **247 MB**, about **120 MB per person per year**. Roughly half is the compressed archive of what
Google sent, and the rest the readings worked out from it, mostly heart rate at three rows a minute.

**Backups multiply it.** Seven daily copies of a 247 MB database are about 1.7 GB. One person after two
years, on the defaults, comes to roughly **2 GB**, a quarter of it the database.

**Keep room free for one more copy.** The daily backup and the clean-up at start each write a whole new
file before the old one goes. Both look at the free space first, want 20% more than the data takes, and
skip their work rather than fill the disk.

The archive is never made smaller to save space. It is what your history is worked out from, and what
Google no longer serves cannot be fetched again.

## The data directory

- `haelan.sqlite`: the database, with everything fetched, everything worked out from it, and every
  note, event and correction. While haelan runs, `haelan.sqlite-wal` and `haelan.sqlite-shm` sit
  beside it.
- `instance.key`: 44 bytes that decrypt the stored Google credentials. Not there when you hold the key
  yourself in `HAELAN_ENCRYPTION_KEY`.
- `backups/`: the daily copies, named after the moment they were made, in UTC.

With Docker this is the volume `haelan-data`, at `/data` in the container. In a Proxmox container it is
`/opt/haelan_data`.

## What a backup is

haelan makes one while it runs. A file gets its final name only after it has been written, opened,
checked for damage and counted against the live database. One that fails keeps a `.part` ending, and is
never counted as a backup. The last failed one stays until a later backup succeeds, so you can look at
it.

Setting the number to keep to `0` turns backups off, for somebody who copies the volume another way.

A backup leaves out `instance.key` on purpose. Backups are what people copy to a NAS or a cloud folder,
and with the key inside each copy would also open the household's Google access.

## Restoring without the original key

If the `instance.key` that belongs to the backup is gone, you lose what it protected: the household's
Google client secret and every person's Google sign-in. The health data is intact.

haelan makes a new key at the first start and asks for the Google client again. Sign in, paste the
client ID and secret from your Google Cloud console, and let every person connect once.

Nothing is deleted along the way, so the old key still opens the old credentials. **Put it back before
you repair anything, not after.** Whatever you entered in the meantime was locked with the new key: put
the old key back afterwards, and the client you pasted in and every person who reconnected are
unreadable again.
