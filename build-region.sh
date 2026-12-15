#!/usr/bin/env bash
# Builds a combined country playlist and guide into public/.
# Usage: build-region.sh <name> "<sources>"   (sources: one "<Label> <playlist> <guide>" per line;
# playlist/guide may be a web address or a file already in the workspace)
# Writes public/<name>.m3u, <name>-guide.xml.gz, <name>-report.txt, <name>-dead-channels.txt
set -e
name=$1; sources=$2
dir=region-$name; mkdir -p "$dir"; pl=(); gd=(); i=0
fetch() { if [ -f "$1" ]; then cp "$1" "$2"; else curl -fsSL --retry 2 --max-time 600 -o "$2" "$1"; fi; }
while read -r label purl gurl; do
  [ -z "$purl" ] && continue
  i=$((i+1))
  if fetch "$purl" "$dir/p$i.m3u"; then pl+=("$label=$dir/p$i.m3u"); else echo "Could not get $label playlist, skipping it"; fi
  if [ -n "$gurl" ]; then
    if fetch "$gurl" "$dir/g$i"; then gd+=("$label=$dir/g$i"); else echo "Could not get $label guide"; fi
  fi
done <<< "$sources"
node build-region.js collect "$dir/raw.m3u" "${pl[@]}"
node check-streams.js "$dir/raw.m3u" "$dir/alive.m3u" "public/$name-dead-channels.txt"
tail -n +2 "$dir/raw.m3u.untested" >> "$dir/alive.m3u"
echo "Dead $name streams by service and reason:"
awk -F'\t' 'NR>2{split($1,a,"."); print a[1]" | "$3}' "public/$name-dead-channels.txt" | sort | uniq -c | sort -rn | head -20
node build-region.js finish "$dir/alive.m3u" "public/$name.m3u" "public/$name-guide.xml" \
  "https://$GITHUB_REPOSITORY_OWNER.github.io/${GITHUB_REPOSITORY#*/}/$name-guide.xml.gz" \
  "public/$name-report.txt" "${gd[@]}"
gzip -9 -f "public/$name-guide.xml"
