#!/usr/bin/env bash
set -Eeuo pipefail
shopt -s inherit_errexit
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C.UTF-8

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
bundle=$(cd "$here/../.." && pwd)
source "$here/runtime.conf"

base=/srv/cunmeimei
admin_base=/srv/cunmeimei-admin
conf=/etc/cunmeimei
data=/var/lib/cunmeimei
backups=/var/backups/cunmeimei
api_env=$conf/api.env
db_secrets=$conf/db-passwords
node_root=/opt/cunmeimei
node=$node_root/node/bin/node
unit=/etc/systemd/system/cunmeimei-api.service
service=cunmeimei-api.service
reserve=/etc/nginx/conf.d/zz-dgqfl-api-reservation.conf
admin_conf=/etc/nginx/conf.d/cunmeimei-admin.conf
api_host=api.dgqfl.xyz
admin_host=admin.dgqfl.xyz
website=https://dgqfl.xyz/

say(){ printf '%s [%s] %s\n' "$(date -Is)" cunmeimei "$*"; }
fail(){ say "$*" >&2; exit 1; }
need(){ command -v "$1" >/dev/null || fail "Required command: $1"; }
ops(){ local release=$1 action=$2; shift 2; "$node" "$here/ops.js" "$action" "$release/backend" "$api_env" "$db_secrets" "$@"; }
admin_psql(){ runuser -u postgres -- psql -X -q -v ON_ERROR_STOP=1 -h /var/run/postgresql -p 5432 -d postgres "$@"; }
regular(){ [[ -f "$1" && ! -L "$1" ]]; }

current(){
 local link=$1/current target
 [[ -L "$link" ]] || return 1
 target=$(readlink -f -- "$link")
 [[ "$target" == "$1"/releases/* && -d "$target" ]] || fail "Unexpected release pointer: $link"
 printf '%s\n' "$target"
}

link_release(){
 local root=$1 target=$2 next
 [[ "$target" == "$root"/releases/* && -d "$target" ]] || fail "Invalid release directory"
 [[ ! -e "$root/current" || -L "$root/current" ]] || fail "Cannot replace an unmanaged current directory"
 next=$(mktemp -d "$root/.switch.XXXXXX") || return 1
 if ! ln -s -- "$target" "$next/current" || ! mv -fT -- "$next/current" "$root/current"; then
  rm -f -- "$next/current"
  rmdir -- "$next"
  return 1
 fi
 rmdir -- "$next" || say "Clean up the empty switch directory: $next" >&2
}

check_server(){
 [[ $(uname -m) == x86_64 ]] || fail 'Expected Linux x86_64'
 [[ -r /etc/os-release ]] || fail 'OS metadata is missing'
 source /etc/os-release
 [[ "$ID" == ubuntu && "$VERSION_ID" == 22.04 ]] || fail 'Expected Ubuntu 22.04'
 need systemctl
 need nginx
 need ss
 systemctl is-active --quiet nginx || fail 'Existing Nginx service is not active'
 regular "$reserve" || fail "Expected existing API site: $reserve"
 regular "/etc/nginx/ssl/$api_host/${api_host}_bundle.pem" || fail 'API certificate is missing'
 regular "/etc/nginx/ssl/$api_host/$api_host.key" || fail 'API private key is missing'
 nginx -t
 for port in 3101 5432; do
  if ss -H -ltn "sport = :$port" | awk '$4 !~ /^(127\.0\.0\.1|\[::1\]):[0-9]+$/ {bad=1} END {exit !bad}'; then
   fail "Port $port already listens beyond loopback"
  fi
 done
 say "System $(uname -m), capacity $(nproc) vCPU"
 free -h
 df -h /srv /var
}

install_node(){
 local location=$node_root/node-v$NODE_VERSION tarball scratch
 if [[ -x "$node" ]]; then
  [[ $("$node" --version) == "v$NODE_VERSION" ]] || fail 'Managed Node version differs. Validate a runtime upgrade before replacing it.'
  return
 fi
 install -d -m 0755 "$node_root"
 if [[ ! -x "$location/bin/node" ]]; then
  scratch=$(mktemp -d "$node_root/.node.XXXXXX")
  tarball=node-v$NODE_VERSION-linux-x64.tar.xz
  curl --proto '=https' --tlsv1.2 -fS --retry 2 -o "$scratch/$tarball" "https://nodejs.org/dist/v$NODE_VERSION/$tarball"
  (cd "$scratch" && printf '%s  %s\n' "$NODE_LINUX_X64_SHA256" "$tarball" | sha256sum -c -)
  mkdir -- "$scratch/runtime"
  tar -xJf "$scratch/$tarball" --strip-components=1 --no-same-owner -C "$scratch/runtime"
  [[ $("$scratch/runtime/bin/node" --version) == "v$NODE_VERSION" ]] || fail 'Node extraction check failed'
  chmod 0755 "$scratch/runtime"
  mv -T -- "$scratch/runtime" "$location"
  rm -f -- "$scratch/$tarball"
  rmdir -- "$scratch"
 fi
 [[ $("$location/bin/node" --version) == "v$NODE_VERSION" ]] || fail 'Installed Node version check failed'
 [[ ! -e "$node_root/node" && ! -L "$node_root/node" ]] || fail 'Unexpected managed Node path'
 ln -s -- "$location" "$node_root/node"
}

install_postgres(){
 local existing pg_key source_file fingerprint
 if command -v pg_lsclusters >/dev/null; then
  existing=$(pg_lsclusters --no-header | awk '$3==5432 {print $1}')
  [[ -z "$existing" || "$existing" == "$POSTGRES_MAJOR" ]] || fail 'An existing PostgreSQL cluster on 5432 has a different major version'
 fi
 if [[ ! -x "/usr/lib/postgresql/$POSTGRES_MAJOR/bin/postgres" ]]; then
  pg_key=$(mktemp)
  curl --proto '=https' --tlsv1.2 -fsS -o "$pg_key" https://www.postgresql.org/media/keys/ACCC4CF8.asc
  fingerprint=$(gpg --batch --show-keys --with-colons "$pg_key" | awk -F: '$1=="fpr"&&!key{print $10;key=1}')
  [[ "$fingerprint" == B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8 ]] || fail 'PostgreSQL package signing key fingerprint mismatch'
  install -d -m 0755 /etc/apt/keyrings
  source_file=/etc/apt/sources.list.d/cunmeimei-pgdg.list
  if [[ -f "$source_file" ]]; then
   grep -Fxq 'deb [signed-by=/etc/apt/keyrings/cunmeimei-pgdg.asc] https://apt.postgresql.org/pub/repos/apt jammy-pgdg main' "$source_file" ||
    fail 'Managed PostgreSQL apt source has unexpected content'
  else
   printf '%s\n' 'deb [signed-by=/etc/apt/keyrings/cunmeimei-pgdg.asc] https://apt.postgresql.org/pub/repos/apt jammy-pgdg main' > "$source_file"
   chmod 0644 "$source_file"
  fi
  install -m 0644 "$pg_key" /etc/apt/keyrings/cunmeimei-pgdg.asc
  rm -f -- "$pg_key"
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "postgresql-$POSTGRES_MAJOR" "postgresql-client-$POSTGRES_MAJOR"
 fi
 if ! pg_lsclusters --no-header | awk -v v="$POSTGRES_MAJOR" '$1==v&&$3==5432{found=1} END{exit !found}'; then
  fail "No PostgreSQL $POSTGRES_MAJOR cluster is assigned port 5432"
 fi
 systemctl start postgresql
 check_postgres
}

check_postgres(){
 local version listen
 version=$(admin_psql -Atc 'SHOW server_version_num')
 [[ "$version" =~ ^[0-9]+$ && $((version/10000)) == "$POSTGRES_MAJOR" ]] || fail "Expected PostgreSQL $POSTGRES_MAJOR on 5432"
 listen=$(admin_psql -Atc 'SHOW listen_addresses')
 [[ "$listen" =~ ^(localhost|127\.0\.0\.1|::1)(,[[:space:]]*(localhost|127\.0\.0\.1|::1))*$ ]] || fail 'PostgreSQL must be bound to loopback only'
 pg_isready -q -h 127.0.0.1 -p 5432 || fail 'PostgreSQL loopback connection unavailable'
 say "PostgreSQL $(admin_psql -Atc 'SHOW server_version') ready"
}

bootstrap(){
 check_server
 local required=() dependency
 for dependency in curl ca-certificates gpg openssl xz-utils util-linux iproute2; do
  if ! dpkg-query -W -f='${Status}\n' "$dependency" 2>/dev/null | grep -qx 'install ok installed'; then required+=("$dependency"); fi
 done
 if ((${#required[@]})); then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${required[@]}"
 fi
 install_node
 install_postgres
 if ! id cunmeimei >/dev/null 2>&1; then useradd --system --user-group --home-dir "$data" --shell /usr/sbin/nologin cunmeimei; fi
 [[ $(id -u cunmeimei) != 0 && $(getent passwd cunmeimei | cut -d: -f7) == /usr/sbin/nologin ]] || fail 'Expected a dedicated non-login service account'
 install -d -m 0755 "$base/releases" "$admin_base/releases"
 install -d -m 0700 "$conf" "$backups"
 install -d -m 0750 -o cunmeimei -g cunmeimei "$data" "$data/private" /var/cache/cunmeimei
}

db_credentials(){
 local created password
 if ! regular "$db_secrets"; then
  [[ ! -e "$db_secrets" && ! -L "$db_secrets" ]] || fail 'Unsafe database credentials path'
  [[ $(admin_psql -Atc "SELECT count(*) FROM pg_roles WHERE rolname IN ('cunmeimei_migrate','cunmeimei_runtime','cunmeimei_backup')") == 0 ]] ||
   fail 'Managed roles already exist. Restore the original credentials file before continuing.'
  [[ $(admin_psql -Atc "SELECT count(*) FROM pg_database WHERE datname='cunmeimei'") == 0 ]] ||
   fail 'Application database already exists. Restore its managed configuration before continuing.'
  created=$(mktemp "$conf/.db-passwords.XXXXXX")
  for _ in 1 2 3; do openssl rand -hex 24 >> "$created"; done
  mv -n -- "$created" "$db_secrets"
 fi
 mapfile -t passwords < "$db_secrets"
 [[ ${#passwords[@]} == 3 ]] || fail 'Invalid managed database credentials'
 for password in "${passwords[@]}"; do
  [[ "$password" =~ ^[0-9a-f]{48}$ ]] || fail 'Invalid managed database credentials'
 done
}

init_db(){
 check_postgres
 db_credentials
 local roles=(cunmeimei_migrate cunmeimei_runtime cunmeimei_backup) i role
 {
  for i in "${!roles[@]}"; do
   printf "SELECT 'CREATE ROLE %s LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ''%s''' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='%s')\n\\gexec\n" "${roles[i]}" "${passwords[i]}" "${roles[i]}"
  done
  cat <<'SQL'
SELECT 'CREATE DATABASE cunmeimei OWNER cunmeimei_migrate' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname='cunmeimei')
\gexec
SQL
 } | admin_psql >/dev/null 2>&1 || fail 'Database initialization failed. Check PostgreSQL role and database ownership.'
 [[ $(admin_psql -Atc "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='cunmeimei'") == cunmeimei_migrate ]] ||
  fail 'The existing application database is not owned by the expected migration account'
 for i in "${!roles[@]}"; do
  role=${roles[i]}
  PGPASSWORD=${passwords[i]} PGCONNECT_TIMEOUT=5 psql -X -q -h 127.0.0.1 -p 5432 -U "$role" -d cunmeimei -Atc 'SELECT 1' >/dev/null 2>&1 ||
   fail "Cannot authenticate database role $role. No password was reset."
 done
 unset passwords
 say 'Managed database and three accounts ready'
}

question(){
 local label=$1 default=${2:-} value
 printf '%s%s: ' "$label" "${default:+ [$default]}" >/dev/tty
 IFS= read -r value </dev/tty
 printf '%s\n' "${value:-$default}"
}

secret(){
 local value
 printf '%s: ' "$1" >/dev/tty
 IFS= read -rs value </dev/tty
 printf '\n' >/dev/tty
 printf '%s\n' "$value"
}

configure(){
 local appid appsecret operator email address phone origin areas map_key
 if regular "$api_env"; then ops "$bundle" preflight; say 'Existing production settings verified'; return; fi
 [[ ! -e "$api_env" && ! -L "$api_env" ]] || fail 'Unsafe production configuration path'
 [[ -t 0 ]] || fail 'Run configuration in an interactive terminal'
 appid=$(question '微信小程序 AppID')
 appsecret=$(secret '微信 AppSecret')
 operator=$(question '平台运营主体全称')
 email=$(question '隐私联系邮箱')
 address=$(question '平台联系地址')
 phone=$(question '平台联系电话')
 origin=$(question '管理站 HTTPS 来源' "https://$admin_host")
 areas=$(question '服务区县（英文逗号分隔）' '襄城区,樊城区,襄州区,南漳县,谷城县,保康县,老河口市,枣阳市,宜城市')
 map_key=$(secret '腾讯地图 Key（暂不开定位解析可留空）')
 printf '%s\n' "$appid" "$appsecret" "$operator" "$email" "$address" "$phone" "$origin" "$areas" "$map_key" | ops "$bundle" write-config
 unset appsecret map_key
 say "Production settings saved at $api_env"
}

sms_status(){
 local expected=${1:-any}
 curl -fsS --max-time 8 http://127.0.0.1:3101/api/v1/legal |
  "$node" -e 'const d=JSON.parse(require("node:fs").readFileSync(0,"utf8"));const actual=d.smsAvailable===true;if(d.wechatAvailable!==true||typeof d.smsAvailable!=="boolean"||(process.argv[1]!=="any"&&String(actual)!==process.argv[1]))process.exit(1);console.log(JSON.stringify({wechatAvailable:true,smsAvailable:actual}));' "$expected"
}

map_status(){
 curl -fsS --max-time 10 'http://127.0.0.1:3101/api/v1/geo/reverse?latitude=32.0087&longitude=112.1225' |
  "$node" -e 'const d=JSON.parse(require("node:fs").readFileSync(0,"utf8"));if(d.cityCode!=="420600")process.exit(1);console.log(JSON.stringify({cityCode:d.cityCode}));'
}

configure_provider()(
 set +x
 set +a
 local mode=$1 active stage saved expected=false key secret_value
 regular "$api_env" || fail 'Managed API configuration is unavailable'
 active=$(current "$base") || fail 'Update the existing application before configuring providers'
 [[ "${active##*/}" == "$(release_id)" ]] || fail 'Run provider configuration from the active release bundle'
 stage=$(mktemp -d "$conf/.provider-config.XXXXXX")
 trap 'rm -f -- "$stage/api.env" "$stage/restore.env"; rmdir -- "$stage"' EXIT
 if [[ "$mode" != disable ]]; then
  wait_ready "$active" || fail 'Check current API health before configuring a provider'
  [[ -t 0 ]] || fail 'Run provider configuration in an interactive Workbench terminal'
 fi
 case "$mode" in
  enable)
   key=$(secret '阿里云 RAM AccessKey ID')
   secret_value=$(secret '阿里云 RAM AccessKey Secret')
   printf '%s\n' "$key" "$secret_value" | ops "$active" stage-sms-config "$stage/api.env" enable
   expected=true;;
  disable) ops "$active" stage-sms-config "$stage/api.env" disable;;
  map)
   key=$(secret '腾讯地图 WebService Key')
   secret_value=$(secret '腾讯地图签名串（已核实启用签名时填写，IP 授权直接回车）')
   printf '%s\n' "$key" "$secret_value" | ops "$active" stage-map-config "$stage/api.env";;
  *) fail 'Unknown provider configuration mode';;
 esac
 unset key secret_value
 saved=$(mktemp -d "$backups/provider-config-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
 install -m 0600 -- "$api_env" "$saved/api.env"
 say "Pre-change configuration backup: $saved"
 mv -fT -- "$stage/api.env" "$api_env"
 provider_status(){ if [[ "$mode" == map ]]; then map_status; else sms_status "$expected"; fi; }
 if systemctl restart "$service" && wait_ready "$active" && provider_status; then
  say "Provider configuration updated"
  return 0
 fi
 install -m 0600 -- "$saved/api.env" "$stage/restore.env"
 mv -fT -- "$stage/restore.env" "$api_env"
 systemctl restart "$service" && wait_ready "$active" || fail "Provider configuration was restored but API health needs review. Backup: $saved"
 fail 'Provider configuration did not pass the check. Previous configuration restored.'
)

grant_database(){
 db_credentials
 local result=0
 PGPASSWORD=${passwords[0]} PGCONNECT_TIMEOUT=5 psql -X -q -h 127.0.0.1 -p 5432 -U cunmeimei_migrate -d cunmeimei \
  -f "$bundle/infrastructure/postgres/production-role-grants.sql" >/dev/null || result=$?
 unset passwords
 return "$result"
}

healthcheck(){
 local origin=${1:-http://127.0.0.1:3101} active=${2:-} endpoint commit migration
 if [[ -n "$active" ]]; then
  commit=$("$node" -p 'const m=require(process.argv[1]); m.runtimeIdentity===true?m.commit:""' "$active/RELEASE_MANIFEST.json") || return 1
  migration=$("$node" -p 'const m=require(process.argv[1]); m.runtimeIdentity===true?m.migrations.at(-1):""' "$active/RELEASE_MANIFEST.json") || return 1
 fi
 [[ "$origin" == http://127.0.0.1:3101 || "$origin" == "https://$api_host" ]] || return 1
 for endpoint in health ready legal; do
  curl -fsS --max-time 8 "${origin}/api/v1/$endpoint" |
   "$node" -e 'const d=JSON.parse(require("node:fs").readFileSync(0,"utf8"));const [k,commit,migration]=process.argv.slice(1);if(!(k==="health"?d.ok===true&&(!commit||d.commit===commit):k==="ready"?d.ready===true&&(!migration||d.migration===migration):d.configured===true&&d.productionReady===true&&d.wechatAvailable===true&&d.localPreviewAvailable===false))process.exit(1)' "$endpoint" "${commit:-}" "${migration:-}" ||
   return 1
 done
}

wait_ready(){
 local attempt
 for attempt in {1..30}; do
  if healthcheck "http://127.0.0.1:3101" "${1:-}" 2>/dev/null; then return 0; fi
  sleep 1
 done
 return 1
}

backup_files=(database.dump database.dump.sha256 api.env db-passwords private.tar.gz release.txt)

verify_backup(){
 local slot=$1 file
 [[ "${slot%/*}" == "$backups" && "${slot##*/}" =~ ^backup-[A-Za-z0-9-]+$ && -d "$slot" && ! -L "$slot" ]] || return 1
 for file in "${backup_files[@]}" SHA256SUMS; do regular "$slot/$file" || return 1; done
 (cd "$slot" && sha256sum -- "${backup_files[@]}" | cmp -s -- SHA256SUMS -)
}

latest_backup(){
 local candidates=("$backups"/backup-*)
 printf '%s\n' "${candidates[-1]}"
}

backup_status(){
 local slot=${1:-} release
 if [[ -z "$slot" ]]; then slot=$(latest_backup); fi
 verify_backup "$slot" || fail 'Backup missing, incomplete or inconsistent. Check the latest backup before proceeding.'
 read -r release < "$slot/release.txt"
 [[ "$release" =~ ^[0-9]+\.[0-9]+\.[0-9]+-g[0-9a-f]{12}$ ]] || fail 'Backup release ID is invalid'
 say "Verified backup: $slot"
 say "Backup release: $release; manifest modified: $(date -u -r "$slot/SHA256SUMS" +%FT%TZ)"
}

operations_snapshot(){
 local candidates=("$backups"/backup-*) slot cert host api_expiry='' admin_expiry='' backup_at='' backup_state=unavailable stage expires
 local nginx=fail api_proxy=fail admin_proxy=fail restored_at=''
 slot=${candidates[-1]}
 if verify_backup "$slot"; then
  backup_at=$(date -u -r "$slot/SHA256SUMS" +%FT%TZ)
  backup_state=verified
 fi
 for host in "$api_host" "$admin_host"; do
  cert=/etc/nginx/ssl/$host/${host}_bundle.pem
  expires=''
  if regular "$cert" && openssl x509 -in "$cert" -noout -checkhost "$host" >/dev/null 2>&1; then
   expires=$(openssl x509 -in "$cert" -noout -enddate)
   expires=$(date -u -d "${expires#notAfter=}" +%FT%TZ)
  fi
  if [[ "$host" == "$api_host" ]]; then api_expiry=$expires; else admin_expiry=$expires; fi
 done
 if systemctl is-active --quiet nginx && nginx -t >/dev/null 2>&1; then nginx=pass; fi
 if curl --silent --fail --max-time 8 --resolve "$api_host:443:127.0.0.1" "https://$api_host/api/v1/ready" |
  "$node" -e 'const d=JSON.parse(require("node:fs").readFileSync(0,"utf8")); if(d.ready!==true)process.exit(1)' 2>/dev/null; then api_proxy=pass; fi
 if curl --silent --fail --max-time 8 --resolve "$admin_host:443:127.0.0.1" "https://$admin_host/admin/api/login-mode" |
  "$node" -e 'const d=JSON.parse(require("node:fs").readFileSync(0,"utf8")); if(d.personalAccounts!==true)process.exit(1)' 2>/dev/null; then admin_proxy=pass; fi
 if regular "$backups/last-restore-check"; then
  read -r restored_at < "$backups/last-restore-check" || restored_at=''
  [[ "$restored_at" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || restored_at=''
 fi
 stage=$(mktemp "$data/.ops-status.XXXXXX")
 if ! printf '{"checkedAt":"%s","backupState":"%s","backupAt":"%s","apiCertificateUntil":"%s","adminCertificateUntil":"%s","nginx":"%s","apiProxy":"%s","adminProxy":"%s","restoredAt":"%s"}\n' \
  "$(date -u +%FT%TZ)" "$backup_state" "$backup_at" "$api_expiry" "$admin_expiry" "$nginx" "$api_proxy" "$admin_proxy" "$restored_at" > "$stage" ||
  ! chown root:cunmeimei "$stage" || ! chmod 0640 "$stage" || ! mv -fT -- "$stage" "$data/ops-status.json"; then
  rm -f -- "$stage"
  fail 'Could not store sanitized operations checks'
 fi
 say 'Updated sanitized backup and certificate checks'
}

save_backup(){
 local release=$1 slot
 slot=$(mktemp -d "$backups/backup-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
 ops "$release" backup-db "$slot/database.dump" || return 1
 install -m 0600 "$api_env" "$slot/api.env" || return 1
 install -m 0600 "$db_secrets" "$slot/db-passwords" || return 1
 tar -C "$data" -czf "$slot/private.tar.gz" private || return 1
 printf '%s\n' "${release##*/}" > "$slot/release.txt" || return 1
 (cd "$slot" && sha256sum -- "${backup_files[@]}" > SHA256SUMS) || return 1
 verify_backup "$slot" || return 1
 printf '%s\n' "$slot"
}

backup(){
 local active slot result=0
 active=$(current "$base") || fail 'No deployed release'
 systemctl stop "$service" || fail 'Could not pause API for backup'
 slot=$(save_backup "$active") || result=$?
 systemctl start "$service" && wait_ready || fail "API failed to resume after backup. Backup: ${slot:-incomplete}."
 ((result==0)) || fail 'Backup did not complete'
 if [[ "${1:-}" == print-slot ]]; then printf '%s\n' "$slot"; else say "Backup ready: $slot"; fi
}

release_id(){
 local id
 id=$("$node" -p "require(process.argv[1]).releaseId" "$bundle/RELEASE_MANIFEST.json")
 [[ "$id" =~ ^[0-9]+\.[0-9]+\.[0-9]+-g[0-9a-f]{12}$ ]] || fail 'Invalid release ID'
 printf '%s\n' "$id"
}

prepare_release() (
 local id=$1 candidate stage
 candidate=$base/releases/$id
 if [[ -d "$candidate" && ! -L "$candidate" ]]; then
  cmp -s "$candidate/RELEASE_MANIFEST.json" "$bundle/RELEASE_MANIFEST.json" || fail 'Release ID collision'
  [[ -d "$candidate/backend/node_modules/pg" ]] || fail 'Existing staged release has missing production dependencies'
  printf '%s\n' "$candidate"
  return
 fi
 stage=$(mktemp -d "$base/releases/.stage.XXXXXX")
 trap 'rm -rf -- "$stage"' EXIT
 cp -a -- "$bundle/backend" "$bundle/miniprogram" "$bundle/RELEASE_MANIFEST.json" "$stage/"
 install -d "$stage/infrastructure"
 cp -a -- "$bundle/infrastructure/production" "$stage/infrastructure/"
 chown -R cunmeimei:cunmeimei "$stage"
 (cd "$stage/backend"
  runuser -u cunmeimei -- env PATH="$node_root/node/bin:$PATH" HOME=/var/cache/cunmeimei \
   "$node_root/node/bin/npm" ci --omit=dev --no-audit --no-fund --no-progress >&2
  runuser -u cunmeimei -- "$node" -e 'require("pg");require("@alicloud/dysmsapi20170525");const sharp=require("sharp");sharp({create:{width:2,height:2,channels:3,background:"#ffffff"}}).png().toBuffer().catch(error=>{console.error(error.message);process.exitCode=1})'
 )
 chown -R root:root "$stage"
 chmod -R a+rX,go-w "$stage"
 chmod 0755 "$stage"
 mv -T -- "$stage" "$candidate"
 trap - EXIT
 printf '%s\n' "$candidate"
)

install_unit(){
 local template=$bundle/infrastructure/systemd/cunmeimei-api.service.example
 if [[ -e "$unit" || -L "$unit" ]]; then
  regular "$unit" && cmp -s "$unit" "$template" || fail 'Existing systemd unit differs. Review it before changing it.'
 else install -m 0644 "$template" "$unit"; fi
 systemd-analyze verify "$unit"
 systemctl daemon-reload
}

return_previous(){
 local previous=$1
 if [[ -n "$previous" ]] && [[ $(ops "$previous" schema-state 2>/dev/null) == current ]]; then
  link_release "$base" "$previous" || return 1
  systemctl restart "$service" && wait_ready
 else
  systemctl stop "$service" || true
  return 1
 fi
}

deploy(){
 local mode=$1 migrate=$2 id candidate previous state saved=''
 id=$(release_id)
 previous=$(current "$base") || previous=''
 [[ "$mode" == update || -z "$previous" || "${previous##*/}" == "$id" ]] || fail 'A release is already deployed. Use update.'
 [[ "$mode" == deploy || -n "$previous" ]] || fail 'No installed release. Use install.'
 candidate=$(prepare_release "$id")
 ops "$candidate" preflight
 install_unit
 state=$(ops "$candidate" schema-state)
 if [[ "$state" == empty && -n "$previous" ]]; then fail 'An installed release points to an empty database'; fi
 if [[ "$state" == pending && "$migrate" != yes ]]; then
  fail 'Pending migrations require a verified backup and explicit update --apply-migrations approval'
 fi
 if [[ -n "$previous" && "$previous" != "$candidate" ]]; then
  systemctl stop "$service"
  if ! saved=$(save_backup "$previous"); then
   return_previous "$previous" || true
   fail 'Update backup failed. Version pointer was not switched.'
  fi
  say "Pre-update backup: $saved"
 fi
 if [[ "$state" != current ]]; then
  if ! ops "$candidate" migrate; then
   return_previous "$previous" || say "Previous release cannot run against this schema. Backup: ${saved:-none}"
   fail 'Database migration failed'
  fi
 fi
 if ! grant_database; then
  return_previous "$previous" || say "Review database privileges. Backup: ${saved:-none}"
  fail 'Database privilege setup failed'
 fi
 if ! link_release "$base" "$candidate" || ! systemctl restart "$service" || ! wait_ready "$candidate"; then
  if ! return_previous "$previous"; then
   if [[ -z "$previous" && $(current "$base") == "$candidate" ]]; then rm -- "$base/current"; fi
   say "Candidate failed to start. Backup: ${saved:-none}"
  fi
  fail 'The candidate did not pass local readiness'
 fi
 systemctl enable "$service"
 say "API release $id ready on loopback"
}

bootstrap_admin(){
 local release username display password confirm
 release=$(current "$base") || fail 'Deploy API before initializing the administrator'
 if [[ $(ops "$release" admin-count) != 0 ]]; then say 'Administrator accounts already exist'; return; fi
 [[ -t 0 ]] || fail 'Run administrator initialization in an interactive terminal'
 username=$(question '首个管理员登录名')
 display=$(question '管理员显示名称')
 password=$(secret '管理员密码')
 confirm=$(secret '再次输入管理员密码')
 [[ -n "$password" && "$password" == "$confirm" ]] || fail 'Administrator passwords do not match'
 printf '%s\n' "$password" | ops "$release" bootstrap-admin "$username" "$display"
 unset password confirm
}

web_status(){ curl -sS --max-time 12 -o /dev/null -w '%{http_code}' "$website"; }

test_api_public(){
 healthcheck "https://$api_host" &&
 [[ $(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "https://$api_host/admin") == 404 ]]
}

test_admin_public(){
 local path stage active
 active=$(current "$admin_base") || return 1
 for path in admin admin/brand-butterfly.png admin/admin-landscape.webp admin/app.css admin/accounts.js admin/app.js admin/charity.js admin/control-center.js admin/home-content.js \
  admin/memorial.js admin/publication-records.js admin/review-dialog.js admin/workflows.js; do
  stage=$path
  if [[ "$path" == admin ]]; then stage=admin/index.html; fi
  if ! curl -fsS --max-time 8 "https://$admin_host/$path" | cmp -s -- "$active/$stage" -; then
   say "Public admin response does not match the active release: /$path" >&2
   return 1
  fi
 done
 curl -fsS --max-time 8 "https://$admin_host/admin/api/login-mode" |
  "$node" -e 'if(JSON.parse(require("node:fs").readFileSync(0,"utf8")).personalAccounts!==true)process.exit(1)'
}

admin_status(){
 local active expected
 active=$(current "$base") || fail 'No deployed API'
 expected=$(ops "$active" admin-origin)
 [[ "$expected" == "https://$admin_host" ]] || fail 'Existing admin origin does not match the managed hostname'
 curl -fsS --max-time 8 -H "Host: $admin_host" http://127.0.0.1:3101/admin/api/login-mode |
  "$node" -e 'if(JSON.parse(require("node:fs").readFileSync(0,"utf8")).personalAccounts!==true)process.exit(1)'
 say 'Local personal administrator API available'
 test_admin_public || fail 'Public admin site is not ready. Check its DNS, certificate and managed Nginx site.'
 [[ $(current "$admin_base") == "$admin_base/releases/${active##*/}" ]] || fail 'Public admin assets need to be updated to the API release'
 say 'Public admin site and release verified'
}

admin_diagnose(){
 local active linked path code
 active=$(current "$base") || active=''
 linked=$(current "$admin_base") || linked=''
 say "API release: ${active##*/}; admin assets: ${linked##*/}"
 getent ahostsv4 "$admin_host" | awk '!seen[$1]++ {print "DNS " $1}' || true
 nginx -t
 # Only report file locations and whether the known maintenance response is present.
 nginx -T 2>/dev/null | awk '
  /^# configuration file / {file=$0; sub(/^# configuration file /,"",file); sub(/:$/,"",file)}
  /^[ \t]*server_name[ \t]+/ && /(^|[ \t])admin\.dgqfl\.xyz([ \t;]|$)/ {print "Admin virtual host: " file}
  /^[ \t]*return[ \t]+503[ \t]+/ && /Management platform is under maintenance\./ {print "Admin reservation response: " file}
 '
 for path in /admin /admin/app.css /admin/api/login-mode; do
  code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 8 "https://$admin_host$path") || code=unreachable
  say "Public $path: $code"
 done
 code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 8 -H "Host: $admin_host" http://127.0.0.1:3101/admin/api/login-mode) || code=unreachable
 say "Local admin login mode: $code"
}

switch_site(){
 local file=$1 candidate=$2 test=$3 original before tmp
 if ! before=$(web_status) || [[ "$before" != 200 ]]; then
  say 'Existing website failed the pre-switch HTTPS check' >&2
  return 1
 fi
 if [[ -e "$file" || -L "$file" ]]; then
  regular "$file" || fail "Unsafe Nginx config path: $file"
  original=$(mktemp "$backups/nginx-original.XXXXXX") || return 1
  cp -p -- "$file" "$original" || return 1
 else original=''; fi
 tmp=$(mktemp "$(dirname -- "$file")/.cunmeimei.XXXXXX") || return 1
 if ! install -m 0644 "$candidate" "$tmp" || ! mv -fT -- "$tmp" "$file"; then
  rm -f -- "$tmp"
  return 1
 fi
 if nginx -t && systemctl reload nginx && "$test" && [[ $(web_status) == "$before" ]]; then
  say "Nginx site ready: $file"
  return 0
 fi
 if [[ -n "$original" ]]; then
  if ! tmp=$(mktemp "$(dirname -- "$file")/.cunmeimei-recovery.XXXXXX") ||
     ! cp -p -- "$original" "$tmp" || ! mv -fT -- "$tmp" "$file"; then
   fail "Nginx recovery needs attention: $original"
  fi
 else rm -- "$file" || fail "Nginx recovery needs attention: $file"; fi
 nginx -t && systemctl reload nginx || fail "Nginx recovery needs attention: ${original:-$file}"
 say "Nginx switch rolled back: $file"
 return 1
}

activate_api(){
 local candidate=$bundle/infrastructure/nginx/dgqfl-api.conf.example original=$backups/api-reservation.original
 regular "$reserve" || fail 'Expected the specified API reservation file'
 healthcheck || fail 'Local health, readiness or login capability failed'
 if cmp -s "$reserve" "$candidate"; then test_api_public || fail 'Public API failed verification'; return; fi
 if ! regular "$original"; then
  grep -Eq 'return[[:space:]]+503([;[:space:]])' "$reserve" || fail 'Existing API site is not the expected reservation'
  install -m 0600 "$reserve" "$original"
 elif ! cmp -s "$reserve" "$original"; then fail 'The API site differs from the managed configuration and original reservation'; fi
 switch_site "$reserve" "$candidate" test_api_public || fail 'API cutover failed and the original config was restored'
}

deploy_admin(){
 local id previous candidate stage api_release cert key managed_site=$bundle/infrastructure/nginx/dgqfl-admin.conf.example
 api_release=$(current "$base") || fail 'Deploy the API first'
 [[ $(ops "$api_release" admin-origin) == "https://$admin_host" ]] || fail 'Admin origin does not match the deployed host'
 cert=/etc/nginx/ssl/$admin_host/${admin_host}_bundle.pem
 key=/etc/nginx/ssl/$admin_host/$admin_host.key
 regular "$cert" && regular "$key" || fail 'Admin hostname certificate and key are required before Nginx activation'
 openssl x509 -in "$cert" -noout -checkend 0 || fail 'Admin certificate is expired'
 openssl x509 -in "$cert" -noout -checkhost "$admin_host" || fail 'Admin certificate has the wrong hostname'
 if [[ -e "$admin_conf" || -L "$admin_conf" ]]; then
  regular "$admin_conf" && { cmp -s "$admin_conf" "$managed_site" ||
   cmp -s "$admin_conf" <(sed 's/admin-landscape\\.webp|//' "$managed_site") ||
   cmp -s "$admin_conf" <(sed -e 's/admin-landscape\\.webp|//' -e 's/brand-butterfly\\.png|//' "$managed_site") ||
   cmp -s "$admin_conf" <(sed -e 's/admin-landscape\\.webp|//' -e 's/brand-butterfly\\.png|//' -e 's/|control-center//' "$managed_site"); } ||
   fail 'An unmanaged admin Nginx configuration exists'
 fi
 id=$(release_id)
 [[ "${api_release##*/}" == "$id" ]] || fail 'Update the API to this release before deploying its admin assets'
 previous=$(current "$admin_base") || previous=''
 candidate=$admin_base/releases/$id
 if [[ ! -e "$candidate" && ! -L "$candidate" ]]; then
  install -d -m 0755 "$admin_base/releases"
  stage=$(mktemp -d "$admin_base/releases/.stage.XXXXXX")
  cp -a -- "$bundle/admin-dist/." "$stage/"
  chmod -R a+rX,go-w "$stage"
  chmod 0755 "$stage"
  mv -T -- "$stage" "$candidate"
 fi
 [[ -d "$candidate" && ! -L "$candidate" ]] || fail 'Unsafe admin release directory'
 diff -qr -- "$bundle/admin-dist" "$candidate" >/dev/null || fail 'Installed admin assets differ from the verified bundle'
 link_release "$admin_base" "$candidate"
 if ! switch_site "$admin_conf" "$managed_site" test_admin_public; then
  if [[ -n "$previous" ]]; then link_release "$admin_base" "$previous"; else rm -- "$admin_base/current"; fi
  fail 'Admin site activation failed'
 fi
}

rollback(){
 local id=$1 active candidate
 [[ "$id" =~ ^[0-9]+\.[0-9]+\.[0-9]+-g[0-9a-f]{12}$ ]] || fail 'Supply an installed release ID'
 active=$(current "$base") || fail 'No active release'
 candidate=$base/releases/$id
 [[ -d "$candidate" && ! -L "$candidate" ]] || fail 'Rollback release not found'
 [[ $(ops "$candidate" schema-state) == current ]] || fail 'Rollback refused because database migrations differ'
 ops "$candidate" preflight
 link_release "$base" "$candidate"
 if ! systemctl restart "$service" || ! wait_ready; then
  return_previous "$active" || say 'Rollback recovery needs attention'
  fail 'Rollback candidate did not pass readiness'
 fi
 say "Backend is running $id"
}

restore(){
 local file target stage release marker
 file=$1
 target=$2
 [[ "$target" =~ ^restore_drill_[a-z0-9_]{1,40}$ ]] || fail 'Restore into a new database named restore_drill_<name>'
 verify_backup "$file" || fail 'Choose a complete managed backup with verified checksums'
 release=$(current "$base") || release=$bundle
 admin_psql -c "CREATE DATABASE \"$target\" OWNER cunmeimei_migrate" >/dev/null
 ops "$release" restore-db "$file/database.dump" "$target"
 stage=$(mktemp -d "$backups/restored-files.XXXXXX")
 tar -xzf "$file/private.tar.gz" --no-same-owner --no-same-permissions -C "$stage"
 install -m 0600 "$file/api.env" "$file/db-passwords" "$stage/"
 marker=$(mktemp "$backups/.last-restore-check.XXXXXX")
 printf '%s\n' "$(date -u +%FT%TZ)" > "$marker"
 mv -fT -- "$marker" "$backups/last-restore-check"
 say "Database restored to $target. Private files and settings staged at $stage"
}

install_operations_worker(){
 local active name target template
 active=$(current "$base") || fail 'No deployed release'
 regular "$active/infrastructure/production/install.sh" || fail 'Update to the candidate release before enabling the operations worker'
 for name in cunmeimei-operations.service cunmeimei-operations.timer; do
  target=/etc/systemd/system/$name
  template=$bundle/infrastructure/systemd/$name.example
  regular "$template" || fail 'Missing operations worker unit'
  if [[ -e "$target" || -L "$target" ]]; then
   regular "$target" && cmp -s "$target" "$template" || fail 'Existing operations unit differs'
  fi
 done
 for name in cunmeimei-operations.service cunmeimei-operations.timer; do
  install -m 0644 "$bundle/infrastructure/systemd/$name.example" "/etc/systemd/system/$name"
 done
 systemd-analyze verify /etc/systemd/system/cunmeimei-operations.{service,timer}
 systemctl daemon-reload
 systemctl enable --now cunmeimei-operations.timer
}

verify_restore_drill() (
 local slot=$1 release_name release target stage
 verify_backup "$slot" || return 1
 read -r release_name < "$slot/release.txt" || return 1
 [[ "$release_name" =~ ^[0-9]+\.[0-9]+\.[0-9]+-g[0-9a-f]{12}$ ]] || return 1
 release=$base/releases/$release_name
 [[ -d "$release/backend/node_modules/pg" && ! -L "$release" ]] || return 1
 target=restore_drill_$(date -u +%s)_${BASHPID}
 admin_psql -c "CREATE DATABASE \"$target\" OWNER cunmeimei_migrate" >/dev/null || return 1
 stage=''
 cleanup(){
  local status=$?
  trap - EXIT
  [[ -z "$stage" ]] || rm -rf -- "$stage" || status=1
  admin_psql -c "DROP DATABASE \"$target\" WITH (FORCE)" >/dev/null || status=1
  exit "$status"
 }
 trap cleanup EXIT
 ops "$release" restore-db "$slot/database.dump" "$target" || return 1
 [[ $(ops "$release" restore-schema-state "$target") == current ]] || return 1
 stage=$(mktemp -d "$backups/.restore-verify.XXXXXX") || return 1
 tar -xzf "$slot/private.tar.gz" --no-same-owner --no-same-permissions -C "$stage" || return 1
 [[ -d "$stage/private" && ! -L "$stage/private" ]] || return 1
 [[ -s "$slot/api.env" && -s "$slot/db-passwords" ]] || return 1
)

write_ops_marker(){
 local file=$1 stage
 stage=$(mktemp "$data/.operations-marker.XXXXXX") || return 1
 if ! chown root:cunmeimei "$stage" || ! chmod 0640 "$stage" || ! mv -fT -- "$stage" "$file"; then
  rm -f -- "$stage"
  return 1
 fi
}

operations_worker(){
 local active claim id operation result code slot='' backup_ref='' previous='no' available=unavailable elapsed stamp
 local outage=$data/ops-api-outage snapshot=$data/ops-status.json
 active=$(current "$base") || fail 'No deployed release'
 if regular "$outage"; then previous=yes; fi
 if systemctl is-active --quiet "$service" && curl --silent --fail --max-time 8 http://127.0.0.1:3101/api/v1/ready |
   "$node" -e 'const s=JSON.parse(require("node:fs").readFileSync(0,"utf8")); if(s.ready!==true)process.exit(1)' 2>/dev/null; then
  available=ready
 else
  write_ops_marker "$outage" || fail 'Could not record incomplete API probe'
 fi
 if ops "$active" observe-backend-process "$available" "$previous" && [[ "$available" == ready ]]; then
  rm -f -- "$outage"
 fi
 stamp=0
 if regular "$snapshot"; then stamp=$(stat -c %Y "$snapshot"); fi
 elapsed=$(( $(date +%s) - stamp ))
 if (( elapsed >= 1800 )) && ! (operations_snapshot); then
  say 'Scheduled operations snapshot failed' >&2
 fi

 claim=$(ops "$active" claim-system-operation) || fail 'Could not read maintenance queue'
 write_ops_marker "$data/ops-worker-heartbeat" || fail 'Could not publish operations heartbeat'
 if [[ -z "$claim" ]]; then return 0; fi
 read -r id operation <<<"$claim"
 [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || fail 'Invalid maintenance request'
 result=failed
 case "$operation" in
  snapshot)
   code=SNAPSHOT_FAILED
   if (operations_snapshot); then result=passed; fi
   ;;
  backup)
   if [[ "$available" == ready ]] && systemctl is-active --quiet "$service"; then
    code=BACKUP_FAILED
    trap 'systemctl start "$service"; exit 1' TERM INT
    if slot=$(backup print-slot); then result=passed; fi
    trap - TERM INT
   else
    code=BACKUP_API_UNAVAILABLE
   fi
   ;;
  verify_backup)
   code=BACKUP_CHECK_FAILED
   slot=$(latest_backup)
   if (backup_status "$slot"); then result=passed; fi
   ;;
  restore_drill)
   code=RESTORE_DRILL_FAILED
   slot=$(latest_backup)
   local marker
   if verify_restore_drill "$slot" &&
      marker=$(mktemp "$backups/.last-restore-check.XXXXXX") &&
      printf '%s\n' "$(date -u +%FT%TZ)" > "$marker" &&
      mv -fT -- "$marker" "$backups/last-restore-check"; then
    result=passed
   fi
   ;;
  *) fail 'Unknown operation in maintenance queue';;
 esac
 if [[ "${slot##*/}" =~ ^backup-[A-Za-z0-9-]{1,64}$ ]]; then backup_ref=${slot##*/}; fi
 if [[ "$result" == passed ]]; then code=VERIFIED; fi
 ops "$active" finish-system-operation "$id" "$result" "$code" "$backup_ref"
 write_ops_marker "$data/ops-worker-heartbeat"
 if [[ "$operation" != snapshot ]]; then operations_snapshot; fi
}

uninstall(){
 local active
 active=$(current "$base") || fail 'No managed application installation found'
 regular "$unit" && cmp -s "$unit" "$bundle/infrastructure/systemd/cunmeimei-api.service.example" || fail 'Unexpected systemd service configuration'
 if regular "$reserve" && cmp -s "$reserve" "$bundle/infrastructure/nginx/dgqfl-api.conf.example"; then
  regular "$backups/api-reservation.original" || fail 'Original API reservation backup missing'
  test_reservation(){ [[ $(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "https://$api_host/api/v1/health") == 503 ]]; }
  switch_site "$reserve" "$backups/api-reservation.original" test_reservation || fail 'API reservation could not be restored'
 fi
 if regular "$admin_conf" && cmp -s "$admin_conf" "$bundle/infrastructure/nginx/dgqfl-admin.conf.example"; then
  local parked
  parked=$(mktemp "$backups/admin-uninstalled.XXXXXX")
  cp -p -- "$admin_conf" "$parked"
  rm -- "$admin_conf"
  if ! nginx -t || ! systemctl reload nginx; then
   install -m 0644 "$parked" "$admin_conf"
   nginx -t && systemctl reload nginx
   fail 'Admin site removal failed'
  fi
  if current "$admin_base" >/dev/null; then rm -- "$admin_base/current"; fi
 fi
 systemctl disable --now "$service"
 rm -- "$unit" "$base/current"
 systemctl daemon-reload
 say "Application removed. Releases at $base and data at $data are available for recovery."
}

action=${1:-install}
case "$action" in
 --help|-h)
  printf '%s\n' 'Usage: sudo bash install.sh [check|bootstrap|init-db|configure|install|deploy|activate-api|deploy-admin|admin-status|admin-diagnose|healthcheck|update [--apply-migrations]|configure-sms|sms-status|disable-sms|configure-map|map-status|rollback RELEASE_ID|backup|backup-status [BACKUP_DIR]|operations-snapshot|enable-operations-worker|restore BACKUP_DIR restore_drill_NAME|uninstall --confirm]'
  exit 0;;
esac
((EUID==0)) || fail 'Use sudo to run the production installer'
if [[ "$action" != check && "$action" != healthcheck && "$action" != sms-status && "$action" != map-status && "$action" != admin-status && "$action" != admin-diagnose && "$action" != backup-status ]]; then
 exec 9>/run/lock/cunmeimei-deploy.lock
 flock -n 9 || fail 'Another Cunmeimei deployment action is active'
fi
case "$action" in
 check) check_server;;
 bootstrap) bootstrap;;
 init-db) init_db;;
 configure) configure;;
 install) bootstrap; init_db; configure; deploy deploy no; bootstrap_admin; activate_api;;
 deploy) deploy deploy no; bootstrap_admin;;
 activate-api) activate_api;;
 deploy-admin) deploy_admin;;
 admin-status) admin_status;;
 admin-diagnose) admin_diagnose;;
 healthcheck) healthcheck "${2:-http://127.0.0.1:3101}"; say 'Health, database readiness and login capability passed';;
 update) [[ ${2:-} == --apply-migrations ]] && migrate=yes || migrate=no; deploy update "$migrate";;
 configure-sms) configure_provider enable;;
 sms-status) sms_status;;
 disable-sms) configure_provider disable;;
 configure-map) configure_provider map;;
 map-status) map_status;;
 rollback) rollback "${2:?Supply a release ID}";;
 backup) backup;;
 backup-status) backup_status "${2:-}";;
 operations-snapshot) operations_snapshot;;
 enable-operations-worker) install_operations_worker;;
 operations-worker) operations_worker;;
 restore) restore "${2:?Supply a backup directory}" "${3:?Supply a new restore database name}";;
 uninstall) [[ ${2:-} == --confirm ]] || fail 'Use uninstall --confirm to stop and remove managed services'; uninstall;;
 *) fail 'Unknown action. Run install.sh --help.';;
esac
