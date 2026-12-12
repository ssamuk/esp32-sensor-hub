#!/bin/sh
# Project-local CLI only. No sudo, shell-profile edits, credentials or cloud API calls.
set -eu
version=1.17.2
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
case "$(uname -s)/$(uname -m)" in
  Darwin/arm64) platform=darwin_arm64 ;;
  Darwin/x86_64) platform=darwin_amd64 ;;
  Linux/x86_64) platform=linux_amd64 ;;
  Linux/aarch64) platform=linux_arm64 ;;
  *) echo 'Tätä alustaa ei tueta asennusohjeessa.' >&2; exit 1 ;;
esac
destination="$root/.tools/terraform/$version"
if [ -e "$destination/terraform" ]; then
  echo 'Projektikohtainen Terraform on jo olemassa; sitä ei ylikirjoitettu.'
  exit 0
fi
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT HUP INT TERM
archive="terraform_${version}_${platform}.zip"
base="https://releases.hashicorp.com/terraform/$version"
curl --fail --silent --show-error --location --proto '=https' "$base/$archive" -o "$stage/$archive"
curl --fail --silent --show-error --location --proto '=https' "$base/terraform_${version}_SHA256SUMS" -o "$stage/SHA256SUMS"
node --input-type=module - "$stage" "$archive" <<'JS'
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const [directory, archive] = process.argv.slice(2);
const line = readFileSync(`${directory}/SHA256SUMS`, 'utf8').split('\n').find(line => line.trim().split(/\s+/).at(-1) === archive);
const expected = line?.trim().split(/\s+/)[0];
const actual = createHash('sha256').update(readFileSync(`${directory}/${archive}`)).digest('hex');
if (!expected || expected !== actual) throw new Error('Terraform-paketin tarkistussumma ei täsmää.');
JS
unzip -q "$stage/$archive" -d "$stage/extracted"
mkdir -p "$destination"
# Refuse to replace an existing binary even if another installer just finished.
if [ -e "$destination/terraform" ]; then echo 'Terraform ilmestyi asennuksen aikana; ei ylikirjoitusta.'; exit 1; fi
cp -n "$stage/extracted/terraform" "$destination/terraform"
chmod 755 "$destination/terraform"
echo 'Terraform asennettu projektin .tools/terraform/1.17.2-hakemistoon.'
