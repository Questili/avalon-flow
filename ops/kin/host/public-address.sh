#!/usr/bin/env bash
# Run from /root/kin-ops on a dedicated Ubuntu 24.04 host after install.sh.
SITE=/etc/nginx/sites-enabled/kin
LIVE=/etc/letsencrypt/live
WEBROOT=/var/www/kin-acme

refuse() { echo "Refusing: $*" >&2; exit 1; }

as_kin() {
  local bus
  bus="/run/user/$(id -u kin)"
  setsid -w sudo -u kin -H env -i HOME=/home/kin PATH=/usr/bin:/bin \
    XDG_RUNTIME_DIR="$bus" DBUS_SESSION_BUS_ADDRESS="unix:path=$bus/bus" "$@"
}

# Never source service.env or follow a path in kin's home as root.
service_env() {
  as_kin python3 -I - "$@" <<'PY'
import os, re, sys, tempfile
from pathlib import Path
path = Path.home() / ".t3/service.env"
if path.is_symlink():
    sys.exit("Refusing: service.env is a symlink.")
old = path.read_bytes() if path.exists() else b""
port = b"3773"
keep = []
for line in old.splitlines(keepends=True):
    key, sep, value = re.sub(rb"^\s*(?:export\s+)?", b"", line).partition(b"=")
    key, value = key.strip(), value.strip()
    if value[:1] in (b'"', b"'") and value.endswith(value[:1]):
        value = value[1:-1]
    if key == b"T3CODE_LAN" and sep:
        sys.exit("Refusing: remove T3CODE_LAN from service.env.")
    if key == b"T3CODE_HOST" and value not in (b"127.0.0.1", b"localhost", b"::1"):
        sys.exit("Refusing: T3CODE_HOST must be loopback.")
    if key == b"T3CODE_PORT":
        port = value
    if key != b"KIN_PUBLIC_URL":
        keep.append(line)
if len(sys.argv) == 1:
    print(port.decode("ascii", "replace"))
else:
    if port != sys.argv[1].encode():
        sys.exit("Refusing: T3CODE_PORT changed; run again.")
    new = b"".join(keep)
    if new and not new.endswith(b"\n"):
        new += b"\n"
    new += b"KIN_PUBLIC_URL=https://" + sys.argv[2].encode() + b"\n"
    if new != old:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
            f.write(new)
            if path.exists():
                st = path.stat()
                os.fchown(f.fileno(), st.st_uid, st.st_gid)
                os.fchmod(f.fileno(), st.st_mode & 0o777)
        os.replace(f.name, path)
        print("changed")
PY
}

loopback_only() {
  ss -H -ltn "sport = :$port" | awk '$4 !~ /^(127\.[0-9.]+|\[::1\]):[0-9]+$/ {exit 1}'
}

render_site() {
  cat <<EOF
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name $name;
    access_log off;
    error_log /dev/null emerg;
    location ^~ /.well-known/acme-challenge/ { root $WEBROOT; }
    location / { return 308 https://$name\$request_uri; }
}
EOF
  [ "$1" = https ] || return 0
  cat <<EOF

map \$http_upgrade \$kin_connection {
    default upgrade;
    '' close;
}
map \$uri \$kin_sensitive {
    ~^/(oauth/|api/auth/|kin/invites/|api/kin/invites/|kin/github/hook|api/hooks/) \$binary_remote_addr;
    default "";
}
limit_req_zone \$kin_sensitive zone=kin_strict:10m rate=20r/s;
limit_req_zone \$binary_remote_addr zone=kin_general:10m rate=300r/s;
limit_conn_zone \$binary_remote_addr zone=kin_conn:10m;

server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    server_name $name;
    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    add_header Strict-Transport-Security "max-age=31536000" always;
    access_log off;
    error_log /dev/null emerg;

    limit_req zone=kin_strict burst=360 nodelay;
    limit_req zone=kin_general burst=1800 nodelay;
    limit_req_status 429;
    limit_conn kin_conn 512;
    limit_conn_status 429;
    client_max_body_size 55m;
    client_body_timeout 300s;
    send_timeout 300s;
    location / {
        proxy_pass http://127.0.0.1:$port;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$kin_connection;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-Host $name;
        proxy_set_header Host $name;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
        proxy_buffering off;
        proxy_request_buffering off;
    }
}
EOF
}

install_site() (
  local stage
  stage="$(mktemp -d)"
  trap 'rm -rf "$stage"' EXIT
  render_site "$1" >"$stage/site"
  if cmp -s "$stage/site" "$SITE"; then return 0; fi
  if [ -f "$SITE" ]; then cp "$SITE" "$stage/old"; fi
  install -m 644 "$stage/site" "$SITE"
  if ! nginx -t || ! systemctl reload nginx; then
    if [ -f "$stage/old" ]; then cp "$stage/old" "$SITE"; else rm "$SITE"; fi
    exit 1
  fi
)

check() {
  local label="$1"
  shift
  if "$@"; then echo "OK $label"; else echo "FAIL $label"; failed=1; fi
}

environment_id() {
  curl -fs --max-time 5 --max-filesize 1048576 "$@" | python3 -I -c '
import json,sys
value = json.load(sys.stdin)["environmentId"]
if not isinstance(value,str) or not value: sys.exit(1)
print(value)' 2>/dev/null
}

descriptor() {
  local expected actual
  expected="$(environment_id --retry 10 --retry-connrefused --retry-delay 2 "http://127.0.0.1:$port/.well-known/t3/environment")" &&
    actual="$(environment_id "${https[@]}" "https://$name/.well-known/t3/environment")" && [ "$expected" = "$actual" ]
}

redirect() {
  [ "$(curl -s --max-time 5 -o /dev/null -w '%{http_code} %{redirect_url}' "http://$name/")" = "308 https://$name/" ]
}

forwarding() {
  curl -fs "${https[@]}" --max-time 5 --max-filesize 1048576 -H 'X-Forwarded-For: 127.0.0.1' \
    -H 'X-Forwarded-Proto: http' -H 'X-Forwarded-Host: localhost' "https://$name/.well-known/oauth-authorization-server" |
    python3 -I -c 'import json,sys;sys.exit(json.load(sys.stdin)["issuer"] != sys.argv[1])' "https://$name" 2>/dev/null
}

public_main() {
  set -euo pipefail
  local name="${1:-}" port addresses local_ips addr cert changed failed=0
  local usage="Usage: public-address.sh <dns-name> [--email <address>] [--staging]"
  local -a email=(--register-unsafely-without-email) https=(--proto "=https") options=(certonly --webroot -w "$WEBROOT" --non-interactive --agree-tos)
  [ "$(id -u)" = 0 ] || refuse "Run public-address.sh as root from /root/kin-ops."
  export LC_ALL=C
  cd /
  [ "${#name}" -le 253 ] && [[ "$name" =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]] || refuse "Expected a DNS name. $usage"
  name="$(echo "$name" | tr '[:upper:]' '[:lower:]')"
  cert="$LIVE/$name"
  shift
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --email) [ -n "${2:-}" ] || refuse "$usage"; email=(--email "$2"); shift ;;
      --staging) options+=(--staging); cert="$LIVE/$name-staging"; https+=(--cacert "$cert/cert.pem") ;;
      *) refuse "$usage" ;;
    esac
    shift
  done
  addresses="$(getent ahosts "$name" | awk '{print $1}' | sort -u)" || refuse "$name resolves to no address here."
  [ -n "$addresses" ] || refuse "$name resolves to no address here."
  local_ips="$(ip -o addr show scope global | awk -F '[ /]+' '{print $4}')"
  for addr in $addresses; do
    grep -Fxq "$addr" <<<"$local_ips" || refuse "$name resolves to $addresses; point it at this server first."
  done
  port="$(service_env)"
  [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] && [ "$port" -le 65535 ] || refuse "Invalid T3CODE_PORT in service.env."
  loopback_only || refuse "Port $port must listen only on loopback."
  environment_id "http://127.0.0.1:$port/.well-known/t3/environment" >/dev/null ||
    refuse "No Avalon Flow server on 127.0.0.1:$port. Check kin-server and T3CODE_PORT."

  echo "Provider firewall: open only TCP 22, 80 and 443. Use SSH keys only."
  local package
  for package in nginx certbot; do
    if [ "$(dpkg-query -W -f='${Status}' "$package" 2>/dev/null)" != 'install ok installed' ]; then
      apt-get update
      DEBIAN_FRONTEND=noninteractive apt-get install -y nginx certbot
      break
    fi
  done
  if [ -L "${SITE%/*}/default" ]; then
    [ "$(readlink -f "${SITE%/*}/default")" = /etc/nginx/sites-available/default ] || refuse "Unexpected nginx default site."
    unlink "${SITE%/*}/default"
  fi
  if ! systemctl is-enabled --quiet certbot.timer || ! systemctl is-active --quiet certbot.timer; then
    systemctl enable --now certbot.timer
  fi
  if [ ! -s "$cert/fullchain.pem" ]; then
    mkdir -p "$WEBROOT"
    install_site http
    certbot "${options[@]}" "${email[@]}" --cert-name "${cert##*/}" -d "$name" --deploy-hook 'systemctl reload nginx'
  fi
  install_site https
  changed="$(service_env "$port" "$name")"
  if [ "$changed" = changed ]; then as_kin systemctl --user restart kin-server </dev/null; fi
  check "https://$name/.well-known/t3/environment matches this server" descriptor
  check "HTTP redirects to HTTPS" redirect
  check "port $port is loopback only" loopback_only
  check "spoofed headers: HTTPS issuer (client IP is not observable without a session)" forwarding
  return "$failed"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then public_main "$@"; fi
