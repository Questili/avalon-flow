#!/usr/bin/env bash
# Run from /root/avalon-ops on a dedicated Ubuntu 24.04 host after install.sh.
PROC_DIR=/proc
AVALON_USER=avalon
# A host set up before the rename keeps its `kin` account.
id -u avalon >/dev/null 2>&1 || ! id -u kin >/dev/null 2>&1 || AVALON_USER=kin
SITE=/etc/nginx/sites-enabled/avalon
LIVE=/etc/letsencrypt/live
WEBROOT=/var/www/avalon-acme

refuse() { echo "Refusing: $*" >&2; exit 1; }

as_avalon() {
  local bus
  bus="/run/user/$(id -u "$AVALON_USER")"
  setsid -w sudo -u "$AVALON_USER" -H env -i HOME="/home/$AVALON_USER" PATH=/usr/bin:/bin \
    XDG_RUNTIME_DIR="$bus" DBUS_SESSION_BUS_ADDRESS="unix:path=$bus/bus" "$@"
}

# Never source service.env or follow a path in avalon's home as root.
service_env() {
  as_avalon python3 -I - "$@" <<'PY'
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
    if key != b"AVALON_PUBLIC_URL":
        keep.append(line)
if len(sys.argv) == 1:
    print(port.decode("ascii", "replace"))
else:
    if port != sys.argv[1].encode():
        sys.exit("Refusing: T3CODE_PORT changed; run again.")
    new = b"".join(keep)
    if new and not new.endswith(b"\n"):
        new += b"\n"
    new += b"AVALON_PUBLIC_URL=https://" + sys.argv[2].encode() + b"\n"
    if new != old:
        f = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
        try:
            with f:
                f.write(new)
                if path.exists():
                    st = path.stat()
                    os.fchown(f.fileno(), st.st_uid, st.st_gid)
                    os.fchmod(f.fileno(), st.st_mode & 0o777)
            os.replace(f.name, path)
        except OSError:
            os.unlink(f.name)
            raise
        print("changed")
PY
}

running_public_url() {
  local pid
  pid="$(as_avalon systemctl --user show -P MainPID avalon-server </dev/null)" || return 1
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] &&
    as_avalon grep -Fzxq "AVALON_PUBLIC_URL=https://$name" "$PROC_DIR/$pid/environ" </dev/null 2>/dev/null
}

loopback_only() {
  ss -H -ltn "sport = :$port" | awk '$4 !~ /^(127\.[0-9.]+|\[::1\]):[0-9]+$/ {exit 1}'
}

render_site() {
  cat <<EOF
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_tokens off;
    access_log off;
    error_log /dev/null emerg;
    return 444;
}
server {
    listen 80;
    listen [::]:80;
    server_name $name;
    server_tokens off;
    access_log off;
    error_log /dev/null emerg;
    location ^~ /.well-known/acme-challenge/ { root $WEBROOT; }
    location / { return 308 https://$name\$request_uri; }
}
EOF
  [ "$1" = https ] || return 0
  cat <<EOF

map \$http_upgrade \$avalon_connection {
    default upgrade;
    '' close;
}
# The binary address is four bytes for IPv4, sixteen for IPv6. Match newline bytes too.
map \$binary_remote_addr \$avalon_client {
    "~(?s)^(?<avalon_prefix>.{8}).{8}$" \$avalon_prefix;
    default \$binary_remote_addr;
}
map \$uri \$avalon_sensitive {
    ~^/(oauth/|api/auth/|(api/)?(avalon|kin)/invites/|api/(avalon|kin)/recovery/|(avalon|kin)/github/|api/avalon/github-app/|api/hooks/|api/guest/|api/t3-connect/|api/peer-link/|api/voice/cloud/openrouter/callback) \$avalon_client;
    default "";
}
limit_req_zone \$avalon_sensitive zone=avalon_strict:10m rate=10r/s;
limit_req_zone \$avalon_client zone=avalon_requests:10m rate=100r/s;
limit_conn_zone \$avalon_client zone=avalon_connections:10m;

server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    server_tokens off;
    access_log off;
    error_log /dev/null emerg;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_reject_handshake on;
    return 444;
}
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name $name;
    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305;
    ssl_prefer_server_ciphers off;
    ssl_session_tickets off;
    ssl_session_cache shared:avalon_tls:10m;
    add_header Strict-Transport-Security "max-age=31536000" always;
    server_tokens off;
    access_log off;
    error_log /dev/null emerg;

    if (\$host != $name) { return 444; }
    limit_req zone=avalon_strict burst=100 delay=20;
    limit_req zone=avalon_requests burst=400 delay=100;
    limit_req_status 429;
    limit_conn avalon_connections 256;
    limit_conn_status 429;
    client_max_body_size 55m;
    client_body_timeout 60s;
    send_timeout 300s;
    location / {
        proxy_pass http://127.0.0.1:$port;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$avalon_connection;
        proxy_set_header Forwarded "";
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
  stage="$(mktemp -d)"
  trap 'rm -rf "$stage"' EXIT
  render_site "$1" >"$stage/site"
  if cmp -s "$stage/site" "$SITE"; then return 0; fi
  if [ -f "$SITE" ]; then cp "$SITE" "$stage/old"; fi
  install -m 644 "$stage/site" "$SITE"
  if ! nginx -t || ! systemctl reload-or-restart nginx; then
    if [ -f "$stage/old" ]; then cp "$stage/old" "$SITE"; else rm "$SITE"; fi
    exit 1
  fi
)

# Behind 1:1 NAT the public IP is not on an interface. Prove every DNS answer
# serves our random body (not just a reflection of the request path).
check_dns() (
  probe="$(mktemp "$WEBROOT/.well-known/acme-challenge/avalon.XXXXXXXXXXXX")"
  trap 'rm -f "$probe"' EXIT
  openssl rand -hex 32 >"$probe"
  chmod 644 "$probe"
  for addr in $addresses; do
    if [[ "$addr" = *:* ]]; then addr="[$addr]"; fi
    curl -fs --noproxy '*' --resolve "$name:80:$addr" --max-time 5 --max-filesize 128 \
      --retry 3 --retry-all-errors --retry-delay 1 "http://$name/.well-known/acme-challenge/${probe##*/}" |
      cmp -s - "$probe" || refuse "$name resolves to $addresses; the challenge did not reach this server at $addr."
  done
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
    actual="$(environment_id "${https[@]}" "https://$name/.well-known/t3/environment")" && [ "$expected" = "$actual" ] && running_public_url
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
  local name="${1:-}" port addresses cert pin changed failed=0
  local usage="Usage: public-address.sh <dns-name> [--email <address>] [--staging]"
  local -a email=(--register-unsafely-without-email) https=(--proto "=https") options=(certonly --webroot -w "$WEBROOT" --non-interactive --agree-tos)
  [ "$(id -u)" = 0 ] || refuse "Run public-address.sh as root from /root/avalon-ops."
  export LC_ALL=C
  cd /
  [ "${#name}" -le 253 ] && [[ "$name" =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]] || refuse "Expected a DNS name. $usage"
  name="$(echo "$name" | tr '[:upper:]' '[:lower:]')"
  cert="$LIVE/$name"
  shift
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --email) [ -n "${2:-}" ] || refuse "$usage"; email=(--email="$2"); shift ;;
      --staging) options+=(--staging); cert="$LIVE/$name-staging" ;;
      *) refuse "$usage" ;;
    esac
    shift
  done
  addresses="$(getent ahosts "$name" | awk '{print $1}' | sort -u)" || refuse "$name resolves to no address here."
  [ -n "$addresses" ] || refuse "$name resolves to no address here."
  port="$(service_env)"
  [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] && [ "$port" -le 65535 ] || refuse "Invalid T3CODE_PORT in service.env."
  loopback_only || refuse "Port $port must listen only on loopback."
  if [ -f "$SITE" ] && ! as_avalon systemctl --user is-active --quiet avalon-server </dev/null; then
    as_avalon systemctl --user restart avalon-server </dev/null
  fi
  environment_id --retry 10 --retry-connrefused --retry-delay 2 "http://127.0.0.1:$port/.well-known/t3/environment" >/dev/null ||
    refuse "No Avalon Flow server on 127.0.0.1:$port. Check avalon-server and T3CODE_PORT."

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
  mkdir -p "$WEBROOT/.well-known/acme-challenge"
  if ! grep -Fqx "    server_name $name;" "$SITE" 2>/dev/null; then
    install_site http
  elif ! systemctl is-active --quiet nginx; then
    systemctl reload-or-restart nginx
  fi
  check_dns
  if [ ! -s "$cert/fullchain.pem" ]; then
    certbot "${options[@]}" "${email[@]}" --cert-name "${cert##*/}" -d "$name" --deploy-hook 'systemctl reload-or-restart nginx'
  fi
  if [ "$cert" = "$LIVE/$name-staging" ]; then
    pin="$(openssl x509 -in "$cert/fullchain.pem" -pubkey -noout | openssl pkey -pubin -outform DER |
      openssl dgst -sha256 -binary | openssl base64 -A)"
    https+=(--insecure --pinnedpubkey "sha256//$pin")
  fi
  install_site https
  changed="$(service_env "$port" "$name")"
  if [ "$changed" = changed ] || ! running_public_url; then
    as_avalon systemctl --user restart avalon-server </dev/null
  fi
  check "https://$name/.well-known/t3/environment matches this server and its running public address" descriptor
  check "HTTP redirects to HTTPS" redirect
  check "port $port is loopback only" loopback_only
  check "spoofed headers: HTTPS issuer (client IP is not observable without a session)" forwarding
  return "$failed"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then public_main "$@"; fi
