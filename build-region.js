// Builds one combined playlist and guide for a country (US, UK …) from the
// free streaming services (Pluto TV, Samsung TV Plus, Plex, Roku, Xumo, Tubi …).
// A label like "BBC~^bbc one" keeps only channels whose name matches that pattern.
// A label like "IPTV-org@uk" keeps only that playlist's channels whose tvg-id
// is from that country (e.g. ".uk") and that aren't in a "Service: …" group.
//
// Step 1 – collect every channel, give it one shared category, write a raw playlist:
//   node build-region.js collect <raw.m3u> <Label=playlist.m3u>...
// (then run check-streams.js on raw.m3u so dead streams are removed)
// A label ending in "!" (e.g. "Plex!") marks a service whose streams can't be
// tested from GitHub (Plex answers mass checks with HTTP 429). Its channels go
// to <raw.m3u>.untested instead, to be added back after the check.
// Step 2 – remove duplicates and build the guide:
//   node build-region.js finish <alive.m3u> <out.m3u> <out-guide.xml> <guide-url> <report.txt> <Label=guide.xml[.gz]>...
//
// Duplicates are channels with the same name (ignoring case, punctuation and
// "HD"). One copy is kept, from the first source in the order given, so if
// that copy's stream is dead another service's copy takes its place.
// Channel ids are prefixed with the service (e.g. "pluto.") so ids from
// different services never clash; the guide is rewritten to match and holds
// only the channels in the final playlist.

const fs = require('fs');
const zlib = require('zlib');

// ---------- shared categories ----------
// Order here is the order of groups in the final playlist.
const CATEGORIES = [
  ['UK Channels', /^uk channels$/],
  ['News', /^(news|news \+ opinion|news & opinion|weather)$/],
  ['Local News', /local news/],
  ['Sports', /sport|speedvision|racer|nhra|\bpfl\b|\bxfc\b|bassmaster|bowling|fuel tv|powder|waypoint|dazn|fifa|\bmutv\b|horse|motor|wrestl|bowling|basketball|card games|fight|combat|automotive/],
  ['Movies', /^movies?$/],
  ['Crime', /crime/],
  ['Drama & Action', /drama|action|romance|tv series|bingeable/],
  ['Comedy', /comedy/],
  ['Reality', /reality|dragons. den|operation repo|counting cars|married to|little women|cheaters|\bjail\b|nosey|hot bench|judge|auction|real life/],
  ['Game Shows', /game show/],
  ['Classic TV & Westerns', /classic|western/],
  ['Sci-Fi & Horror', /sci-fi|horror|paranormal|fantasy/],
  ['Kids & Family', /kids|children|animated/],
  ['Anime & Gaming', /anime|gaming/],
  ['Food & Home', /food|emeril|martha stewart|gusto|this old house|cooking|home/],
  ['Documentary & Nature', /animal|nature|history|science|documentar|educational|environment|learning/],
  ['Lifestyle & Travel', /lifestyle|living|travel|health|shopping|^art$|pop culture/],
  ['Music', /music|clubland|now (rock|70s|80s|90s)|\bpop$|radio/],
  ['Faith', /faith/],
  ['Holiday', /holiday|season's greetings|christmas/],
  ['En Español', /latino|español|espanol/],
  ['Ambiance', /ambiance|ambient/],
  ['World', /^world$/],
  ['Entertainment', /entertainment|daytime|^other$/],
];
const ORDER = CATEGORIES.map(c => c[0]);
// Groups that say nothing about the channel (whole-service groups)
const NO_INFO = /^(united states|united kingdom|fast tubi|tv & entertainment|entertainment|other|new on .*|)$/;

// Used when a service gives no useful group: guess from the channel name
const NAME_RULES = [
  ['En Español', /español|espanol|latin|en vivo|novel|telemundo|univision|\bcine\b|series? (de|en|gratis)\b|pel[ií]culas|\bpelis?|noticias|deportes|cielo|coraz[oó]n|historias|\b(del|los|las|vas)\b|\bmi (casa|raza)|\bamor\b|\bcanal\b|azteca|venevisi|teleonce|\brcn\b|\blatv\b|tarima|pelimex|esc[aá]ndalos|investigaci[oó]n|naturaleza|cr[ií]menes|concursos|todo familia|delito|emoci[oó]n|[eé]xitos|ideas en|buen viaje|^clic$|comercio|gata salvaje|banda|sure[ñn]o|lucha/],
  ['UK Channels', /^(bbc (one|two|three|four|alba|uhd|scotland|parliament)|channel [45]\b|\bitv\d?\b|s4c|sky arts|challenge$|e4$|more4|film4|dave$|5star|5usa|great! (movies|romance))/],
  ['Holiday', /christmas|holiday|xmas|yule/],
  ['World', /bangla|tamil|punjab|panjab|iran|afghan|bharat|\bzee\b|starplus|\bmta\d|\bdeen\b|islam|iqra|takbeer|\bnoor\b|ahlulbayt|kalemeh|hellenic|albuk|aathavan|sangat|akaal|kanshi|anand tv|\bder tv|utsav|\bibc\b|channel s$|\batn\b|hala london|kalsan|magnavision|canaf|simaye|alhiwar|eman channel|garshom|brit asia|\bmbc\b|bakthi|panjab/],
  ['Local News', /local now|^very /],
  ['News', /\bnews\b|reuters|usa today|yahoo finance|tv5monde info|newsworld|euronews|talktv|\bcnbc\b|france 24|weather|\bcnn\b|bloomberg|cheddar|grio|newsmax|\bnow$|breakfast club/],
  ['Sports', /sport|speedvision|racer|nhra|\bpfl\b|\bxfc\b|bassmaster|bowling|fuel tv|powder|waypoint|dazn|fifa|\bmutv\b|horse|\bnfl\b|\bnba\b|\bmlb\b|\bnhl\b|golf|boxing|\bufc\b|\baew\b|wrestl|racing|rally|\bf1\b|motor|soccer|football|uefa|bar[cç]a|man city|inter 24|fubo|outdoor|fishing|2fish|hunting|poker|\bpga\b|tennis|surf|cornhole|billiard|strongman|cricket|comba|pac-12|\b(sec|acc|accdn)\b|slopes|hard knocks|fight club|unbeaten/],
  ['Kids & Family', /\bkids?\b|he-man|yu-gi-oh|inazuma|pitufo|degrassi|pocket\.watch|brat tv|dhar mann|cartoon|cbeebies|cbbc|tiny pop|jimjam|toon|junior|baby|nick|barney|teletubbies|sesame|beyblade|wiggles|mr\. bean|pink panther|sonic|nastya|fgteev|ryan|candyjar|hasbro|life with derek|unspeakable|jesser|speed tv/],
  ['Crime', /crime|criminal|murder|mystery|mysteries|detective|court|\bcops?\b|forensic|unsolved|48 hours|dateline|\blaw|justice|investigat|patrol|sheriff|behind bars|suspect|witness|frost|sherlock|providence|new tricks|doctor blake|heat of the night|outlaw|on cam|real emergency/],
  ['Sci-Fi & Horror', /sci-?fi|z nation|charmed|horror|scream|paranormal|ghost|alien|monster|zombie|star trek|stargate|farscape|continuum|mutant|andromeda|dread|haunt|spoopy|librarians|outpost|beyond belief|teen wolf/],
  ['Game Shows', /game show|quiz|pointless|the chase|tipping point|the cube|whose line|jeopardy|wheel of|price is right|family feud|let's make a deal|deal or no|match game|millionaire/],
  ['Movies', /movie|cinepride|cinema|\bfilms?\b|filmrise|flix|cinevault|blackpix|asiancrush|tribeca|trailers|bollywood|shemaroo|nolly|viki|picks$|hollywood/],
  ['Comedy', /comedy|8 out of 10|graham norton|conan|letterman|trevor noah|carol burnett|rules of engagement|laugh|funny|\bsnl\b|madtv|stand-?up|sitcom|corner gas|kim's convenience|\bifc\b|penn & teller/],
  ['Classic TV & Westerns', /western|bewitched|little house|rifleman|death valley|mcleod|classic|retro|nostalgia|gunsmoke|bonanza|dick van dyke|ed sullivan|carson|that girl|\balf\b|\b(50|60|70|80|90)s\b|y2k/],
  ['Food & Home', /food|emeril|martha stewart|gusto|this old house|cook|kitchen|\bchef|ramsay|yummy|\bhome|garden|design|\bdiy\b|renovat|flip|tastemade|crafts|in the garage|fifth gear/],
  ['Anime & Gaming', /anime|gaming|esports|game ?play|\bign\b/],
  ['Music', /music|clubland|now (rock|70s|80s|90s)|\bpop$|\bhits\b|\bmtv\b|vevo|karaoke|jazz|\brock|hip-?hop|r&b|\btrace\b|xite|k-pop|metal|easy listening|alternative|pop adult|def jam|qwest|stingray|concert/],
  ['Reality', /reality|dragons. den|operation repo|counting cars|married to|little women|cheaters|\bjail\b|nosey|hot bench|judge|housewives|survivor|big brother|bachelor|love island|top model|ink master|bar rescue|pawn|storage wars|fear factor|biggest loser|masked singer|bride|four in a bed|braxton|growing up|love & marriage|duck dynasty|ice pilots|jade fever|extreme jobs|unscripted|gladiators|robot wars|people are awesome|dr\. phil|wendy williams/],
  ['Documentary & Nature', /nature|mega machines|highway thru hell|life down under|cosmic|quantum|startalk|mark rober|xtreme caution|whisperer|wedo big stories|animal|wild|\bpets?\b|dogs|paws|cesar|science|history|docu|planet|earth|space|discovery|nasa|smithsonian|curiosity|nat ?geo|factual|shouldn't be alive|medical|addicta/],
  ['Lifestyle & Travel', /travel|carwow|wedotv cars|bon voyage|\bqvc\b|\btjc\b|gems tv|hobby|lifestyle|fashion|style|health|fitness|yoga|wellness|luxury|\bspa\b|hersphere/],
  ['Faith', /faith|god tv|\btbn\b|miracle tv|gospel|bible|church|christian|catholic|\bewtn\b|daystar|light & love/],
  ['Ambiance', /fireplace|aquarium|ambient|relax|scenic|slow tv|yule ?log/],
  ['Drama & Action', /drama|action|thriller|\bcsi\b|\bncis\b|soaps|scandal|bold and the beautiful|eastenders|lone star|\bmi-5\b|hunter|lawless|legacy/],
];

function categoryOfGroup(group) {
  const g = (group || '').toLowerCase().trim();
  if (NO_INFO.test(g)) return null;
  for (const [name, re] of CATEGORIES) if (re.test(g)) return name;
  return null;
}
function categoryOfName(name) {
  // US station call signs such as WSOC or KIRO mean local news
  if (/\b[WK][A-Z]{3}\b/.test(name || '') && !/español|espanol/i.test(name)) return 'Local News';
  const n = (name || '').toLowerCase();
  for (const [cat, re] of NAME_RULES) if (re.test(n)) return cat;
  return 'Entertainment';
}

// ---------- helpers ----------
const attr = (inf, k) => (inf.match(new RegExp(`\\b${k}="([^"]*)"`)) || [])[1] || '';
const setAttr = (inf, k, v) => new RegExp(`\\b${k}="[^"]*"`).test(inf)
  ? inf.replace(new RegExp(`\\b${k}="[^"]*"`), `${k}="${v}"`)
  : inf.replace(/^(#EXTINF:[^ ,]*)/, `$1 ${k}="${v}"`);
const titleOf = inf => {
  // the title is everything after the first comma that is outside quotes
  let q = false;
  for (let i = 0; i < inf.length; i++) {
    if (inf[i] === '"') q = !q;
    else if (inf[i] === ',' && !q) return inf.slice(i + 1).trim();
  }
  return '';
};
const norm = s => s.toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ')
  .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
  .replace(/^(pluto tv|samsung tv plus|xumo|tubi)\s+/, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .replace(/\b(hd|sd|fhd|uhd|tv|channel|network|the)\b/g, ' ')
  .replace(/\s+/g, '')
  || s.toLowerCase();
const prefixOf = label => label.split(/[@~]/)[0].toLowerCase().replace(/[^a-z0-9]/g, '');

function parse(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] && lines[0].startsWith('#EXTM3U')) lines.shift();
  const entries = [];
  let block = null;
  for (const line of lines) {
    if (line.startsWith('#EXTINF')) block = [line];
    else if (block) {
      block.push(line);
      if (line.trim() && !line.startsWith('#')) { entries.push(block); block = null; }
    }
  }
  return entries;
}
const splitArg = a => { const i = a.indexOf('='); return [a.slice(0, i), a.slice(i + 1)]; };

// ---------- step 1 ----------
function collect(rawFile, sources) {
  const all = [];
  const untested = new Set();
  sources.forEach(([label, file], rank) => {
    const skipCheck = label.endsWith('!');
    if (skipCheck) label = label.slice(0, -1);
    let only = null;
    if (label.includes('~')) { only = new RegExp(label.slice(label.indexOf('~') + 1), 'i'); label = label.slice(0, label.indexOf('~')); }
    let country = null;
    if (label.includes('@')) [label, country] = label.split('@');
    if (skipCheck) untested.add(label);
    if (!fs.existsSync(file)) { console.log(`${label}: not downloaded, skipped`); return; }
    const p = prefixOf(label);
    let n = 0;
    // within one service, list plain HLS (.m3u8) copies before DASH or HEVC ones,
    // so that when a channel appears twice the more widely playable copy is kept
    const playability = b => (/\.m3u8(\?|$)/.test(b[b.length - 1]) ? 0 : 1) + (/hevc/i.test(b[0]) ? 2 : 0);
    const blocks = parse(fs.readFileSync(file, 'utf8')).sort((x, y) => playability(x) - playability(y));
    for (const b of blocks) {
      const inf = b[0];
      if (only && !only.test((attr(inf, 'tvg-name') || titleOf(inf)).replace(/\s*\([^)]*\)|\s*\[[^\]]*\]/g, '').trim())) continue;
      if (country) {
        const cid = attr(inf, 'tvg-id').toLowerCase();
        const c = country === 'uk' ? '(uk|gb)' : country;
        if (!new RegExp(`\\.${c}\\d*(@|$)`).test(cid) || attr(inf, 'group-title').includes(':')) continue;
      }
      const name = attr(inf, 'tvg-name') || titleOf(inf);
      const id = attr(inf, 'tvg-id');
      all.push({ b, label, rank, name, key: norm(name), id: id ? `${p}.${id}` : '', group: attr(inf, 'group-title') });
      n++;
    }
    console.log(`${label}: ${n} channels`);
  });

  // One category per channel name: the best service group wins, else guess from the name
  const catByKey = new Map();
  for (const e of [...all].sort((a, b) => a.rank - b.rank)) {
    const c = categoryOfGroup(e.group);
    if (c && !catByKey.has(e.key)) catByKey.set(e.key, c);
  }
  const out = ['#EXTM3U'], outUntested = ['#EXTM3U'];
  const counts = {};
  for (const e of all) {
    const cat = catByKey.get(e.key) || categoryOfName(e.name);
    counts[cat] = (counts[cat] || 0) + 1;
    let inf = e.b[0];
    inf = inf.replace(/\s(channel-id|tvg-chno)="[^"]*"/g, '');
    if (e.id) inf = setAttr(inf, 'tvg-id', e.id);
    inf = setAttr(inf, 'group-title', cat);
    // remember the service and the duplicate key for step 2
    inf = setAttr(inf, 'x-source', `${e.rank}|${e.label}`);
    (untested.has(e.label) ? outUntested : out).push(inf, ...e.b.slice(1));
  }
  fs.writeFileSync(rawFile, out.join('\n') + '\n');
  fs.writeFileSync(rawFile + '.untested', outUntested.join('\n') + '\n');
  console.log(`Collected ${all.length} channels (${new Set(all.map(e => e.key)).size} different names)`);
}

// ---------- step 2 ----------
async function finish(aliveFile, outFile, guideOut, guideUrl, reportFile, guides) {
  const entries = parse(fs.readFileSync(aliveFile, 'utf8')).map(b => {
    const src = attr(b[0], 'x-source').split('|');
    const name = attr(b[0], 'tvg-name') || titleOf(b[0]);
    return { b, rank: +src[0], label: src[1], name, key: norm(name), cat: attr(b[0], 'group-title'), id: attr(b[0], 'tvg-id') };
  });

  // Which channel ids actually have programmes (prefer those copies)
  const hasProg = new Set();
  const guideFiles = guides.filter(([, f]) => fs.existsSync(f) && fs.statSync(f).size);
  for (const [label, f] of guideFiles) {
    const p = prefixOf(label) + '.';
    await scanGuide(f, (el, isCh) => { if (!isCh) { const m = el.match(/\schannel="([^"]*)"/); if (m) hasProg.add(p + m[1]); } });
  }

  const best = new Map();
  const dupes = new Map();
  for (const e of entries) {
    const cur = best.get(e.key);
    const score = x => (hasProg.has(x.id) ? 0 : 100) + x.rank;
    if (!cur) best.set(e.key, e);
    else {
      const [keep, drop] = score(e) < score(cur) ? [e, cur] : [cur, e];
      best.set(e.key, keep);
      if (!dupes.has(e.key)) dupes.set(e.key, []);
      dupes.get(e.key).push(drop);
    }
  }
  const kept = [...best.values()].sort((a, b) =>
    ORDER.indexOf(a.cat) - ORDER.indexOf(b.cat) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  const out = [`#EXTM3U url-tvg="${guideUrl}" x-tvg-url="${guideUrl}"`];
  const wanted = new Set();
  const perCat = {}, perSrc = {};
  kept.forEach((e, i) => {
    let inf = e.b[0].replace(/\sx-source="[^"]*"/, '');
    const title = titleOf(inf), clean = title.replace(/\s*\((\d{3,4}[pi]|4K|HEVC)\)|\s*\[[^\]]*\]/gi, '').trim();
    if (clean && clean !== title) inf = inf.slice(0, inf.length - title.length) + clean;
    inf = setAttr(inf, 'tvg-chno', String(i + 1));
    if (!attr(inf, 'tvg-name')) inf = setAttr(inf, 'tvg-name', e.name.replace(/"/g, ''));
    out.push(inf, ...e.b.slice(1));
    if (e.id) wanted.add(e.id);
    perCat[e.cat] = (perCat[e.cat] || 0) + 1;
    perSrc[e.label] = (perSrc[e.label] || 0) + 1;
  });
  fs.writeFileSync(outFile, out.join('\n') + '\n');

  // Guide: only the kept channels, ids prefixed to match the playlist
  const fd = fs.openSync(guideOut, 'w');
  fs.writeSync(fd, '<?xml version="1.0" encoding="UTF-8"?>\n<tv generator-info-name="my-epg">\n');
  const progLines = [];
  const tmpProg = guideOut + '.prog';
  const pfd = fs.openSync(tmpProg, 'w');
  let chCount = 0, prCount = 0;
  const done = new Set();
  for (const [label, f] of guideFiles) {
    const p = prefixOf(label) + '.';
    const mine = new Set();
    await scanGuide(f, (el, isCh) => {
      const re = isCh ? /(\sid=")([^"]*)"/ : /(\schannel=")([^"]*)"/;
      const m = el.match(re);
      if (!m) return;
      const id = p + m[2];
      if (!wanted.has(id)) return;
      if (isCh) { if (done.has(id)) return; done.add(id); mine.add(id); chCount++; }
      else if (!mine.has(id)) return;
      else prCount++;
      const line = '  ' + el.replace(re, `$1${id.replace(/&/g, '&amp;')}"`) + '\n';
      if (isCh) fs.writeSync(fd, line); else fs.writeSync(pfd, line);
    });
  }
  fs.closeSync(pfd);
  fs.writeSync(fd, fs.readFileSync(tmpProg));
  fs.writeSync(fd, '</tv>\n');
  fs.closeSync(fd);
  fs.rmSync(tmpProg);

  const noGuide = kept.filter(e => !hasProg.has(e.id)).length;
  const report = [
    `# Playlist: ${kept.length} channels after removing ${entries.length - kept.length} duplicates`,
    `# Channels without listings: ${noGuide}`, '',
    '## Channels per category', ...ORDER.filter(c => perCat[c]).map(c => `${c}\t${perCat[c]}`), '',
    '## Channels kept from each service', ...Object.entries(perSrc).map(([k, v]) => `${k}\t${v}`), '',
    '## Duplicates removed (kept copy <- dropped copies)',
    ...[...dupes.entries()].map(([k, d]) => `${best.get(k).name} [${best.get(k).label}] <- ${d.map(x => x.label).join(', ')}`)
      .sort((a, b) => a.localeCompare(b)),
  ];
  fs.writeFileSync(reportFile, report.join('\n') + '\n');
  console.log(report.slice(0, 2).join('\n'));
  console.log(`Guide: ${chCount} channels, ${prCount} programmes`);
  console.log('Per category: ' + ORDER.filter(c => perCat[c]).map(c => `${c} ${perCat[c]}`).join(', '));
  console.log('Per service: ' + Object.entries(perSrc).map(([k, v]) => `${k} ${v}`).join(', '));
}

// Streams a guide and calls fn(elementText, isChannel) for each element
async function scanGuide(file, fn) {
  const head = Buffer.alloc(2);
  const h = fs.openSync(file, 'r'); fs.readSync(h, head, 0, 2, 0); fs.closeSync(h);
  let stream = fs.createReadStream(file);
  if (head[0] === 0x1f && head[1] === 0x8b) stream = stream.pipe(zlib.createGunzip());
  stream.setEncoding('utf8');
  let buf = '';
  try {
    for await (const chunk of stream) {
      buf += chunk;
      let pos = 0;
      for (;;) {
        const c = buf.indexOf('<channel', pos), p = buf.indexOf('<programme', pos);
        const start = c < 0 ? p : p < 0 ? c : Math.min(c, p);
        if (start < 0) { pos = Math.max(pos, buf.length - 12); break; }
        const isCh = start === c;
        const tagEnd = buf.indexOf('>', start);
        if (tagEnd < 0) { pos = start; break; }
        let end;
        if (buf[tagEnd - 1] === '/') end = tagEnd + 1;
        else {
          const close = isCh ? '</channel>' : '</programme>';
          const e = buf.indexOf(close, tagEnd);
          if (e < 0) { pos = start; break; }
          end = e + close.length;
        }
        fn(buf.slice(start, end).replace(/\s*\r?\n\s*/g, ' '), isCh);
        pos = end;
      }
      buf = buf.slice(pos);
    }
  } catch (e) { console.log(`${file}: could not be read fully (${e.message})`); }
}

const [mode, ...args] = process.argv.slice(2);
if (mode === 'collect' && args.length >= 2) collect(args[0], args.slice(1).map(splitArg));
else if (mode === 'finish' && args.length >= 6)
  finish(args[0], args[1], args[2], args[3], args[4], args.slice(5).map(splitArg)).catch(e => { console.error(e); process.exit(1); });
else {
  console.error('Usage: node build-region.js collect <raw.m3u> <Label=playlist.m3u>...\n' +
    '       node build-region.js finish <alive.m3u> <out.m3u> <out-guide.xml> <guide-url> <report.txt> <Label=guide>...');
  process.exit(1);
}
