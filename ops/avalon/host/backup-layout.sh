#!/usr/bin/env bash
# The nightly writer and its drill must agree on the volume and the contents of a complete copy.
mount_target() { findmnt --noheadings --output TARGET --target "$1" 2>/dev/null; }
# The backing device, without a btrfs [subvolume] suffix, so bind mounts and subvolumes match.
mount_device() {
  local source
  source="$(findmnt --noheadings --output SOURCE --target "$1" 2>/dev/null)" || return 1
  echo "${source%%\[*}"
}

check_backup_volume() {
  local dest="$1" base="$2" fail="$3" mount device data
  mount="$(mount_target "$dest")" || "$fail" "can't find the filesystem holding $dest."
  device="$(mount_device "$dest")" || "$fail" "can't find the device holding $dest."
  data="$(mount_device "$base")" || "$fail" "can't find the device holding $base."
  if [ "$device" = "$data" ] || [ "$mount" = / ]; then
    "$fail" "$dest is on $device ($mount), the same disk as avalon's data or the root filesystem.
Mount the backup volume there first."
  fi
}

# Every file of a copy with its size, as restore.sh lists them again to see that none is missing or cut
# short. service.env by name alone: it may be edited in the copy. Keep the two in step.
list_files() {
  (cd "$1" && find userdata -type f -printf '%s %p\n' && { [ ! -f service.env ] || echo service.env; }) | LC_ALL=C sort
}
