#!/usr/bin/env bash
# Installs Debian packages for a CI job. Packages an earlier run on the same runner image saved in
# <deb-dir> install with no network. Otherwise they are downloaded first, then installed: the
# runner's Ubuntu mirror is sometimes so slow (50 kB/s) that `apt-get update` alone takes minutes,
# so each download try is time-boxed, and the second one uses other mirrors. What it downloads is
# left in <deb-dir> for the job to save.
#   scripts/kin-install-apt-packages.sh <deb-dir> <package>...
set -uo pipefail

debs=$1
shift
# Waits for the image's own apt timers to let go of the lock instead of failing on it.
apt=(sudo apt-get -o DPkg::Lock::Timeout=120 -o Acquire::Retries=3)

if compgen -G "$debs/*.deb" > /dev/null; then
  if "${apt[@]}" install -y --no-download "$debs"/*.deb; then
    echo "Installed $* from the packages saved for this runner image."
    exit 0
  fi
  echo "::warning::The saved packages did not install; downloading them."
fi

archives=$(sudo mktemp -d)
sudo chmod 755 "$archives"
sudo mkdir -p "$archives/partial"
download() {
  timeout "$1" "${apt[@]}" update -o Acquire::Languages=none \
    -o Acquire::IndexTargets::deb::DEP-11::DefaultEnabled=false \
    -o Acquire::IndexTargets::deb::CNF::DefaultEnabled=false &&
    timeout "$2" "${apt[@]}" install -y --download-only -o Dir::Cache::archives="$archives" "${@:3}"
}

if ! download 100 50 "$@"; then
  echo "::warning::apt could not download in time; trying once more with other Ubuntu mirrors."
  # GitHub and Blacksmith images read mirrors from these lists; missing lists leave sources alone.
  for mirror_list in /etc/apt/apt-mirrors.txt /etc/apt/blacksmith-ubuntu-mirrors.txt; do
    if [ -f "$mirror_list" ]; then
      printf '%s\tpriority:%s\n' \
        https://archive.ubuntu.com/ubuntu/ 1 \
        https://mirrors.edge.kernel.org/ubuntu/ 2 |
        sudo tee "$mirror_list" > /dev/null
    fi
  done
  download 100 50 "$@" || exit 1
fi

"${apt[@]}" install -y --no-download -o Dir::Cache::archives="$archives" "$@" || exit 1
mkdir -p "$debs"
if compgen -G "$archives/*.deb" > /dev/null; then
  sudo cp "$archives"/*.deb "$debs"/
  sudo chown -R "$(id -u):$(id -g)" "$debs"
fi
