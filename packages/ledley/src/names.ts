// The name bank: what a recording's file name says it is, in English, Norwegian, Swedish, Danish,
// German, French and Spanish, with common abbreviations. Misspellings are caught by distance (one
// slip in a word of five letters or more, two in nine or more), compounds by the longest word inside
// them. Words are written without accents: a name is brought to the same form before it is read.

interface Instrument {
  readonly id: string;
  readonly name: string;
  readonly family: string;
  readonly words: readonly string[];
}

export const FAMILIES: Readonly<Record<string, string>> = {
  voice: "Voices", wood: "Woodwinds", brass: "Brass", bowed: "Bowed strings", plucked: "Guitars and plucked", bass: "Basses", keys: "Keyboards", synth: "Synths", drums: "Drums", perc: "Percussion", mallet: "Mallets",
};

const BANK: readonly (readonly [string, string, string, string])[] = [
  ["voice", "vocals", "Vocals", "vocal vocals vox voc vocs voice voices singer singing sing sang sanger sangerin vokal vokaler vokale stemme stemmer stimme stimmen gesang rost roster voix chant chanteur chanteuse voz voces canto cantante leadvox leadvocal hovedvokal lead-vocal huvudsang hovedsang hauptgesang"],
  ["voice", "choir", "Choir", "choir chorus kor korstemme koret chor choeur coro corale backing bgv bgvs backingvocal backingvocals backvox gangvocals koring korer"],
  ["voice", "soprano", "Sopranos", "soprano sopran sopraner sopranos soprane"],
  ["voice", "tenor", "Tenors", "tenor tenorer tenore tenors"],
  ["voice", "rap", "Rap and spoken", "rap rapper spoken spokenword tale parle hablado sprechen snakk"],
  ["wood", "flute", "Flutes", "flute flutes flt floyte floyter flojt flojte flote floten querflote tverrfloyte tvarflojt flauta flautas piccolo pikkolo traverso"],
  ["wood", "recorder", "Recorders", "recorder recorders blokkfloyte blockflojt blokflojte blockflote flauta-dulce flute-a-bec"],
  ["wood", "oboe", "Oboes", "oboe oboes obo oboen hautbois"],
  ["wood", "coranglais", "English horns", "cor-anglais english-horn engelsk-horn engelskt-horn englischhorn englisch-horn corno-ingles alt-obo altobo althorn"],
  ["wood", "clarinet", "Clarinets", "clarinet clarinets clarinette clarinettes clarinete clarinetes klarinett klarinetter klarinet klarinette klarinetten clar basklarinett bassclarinet"],
  ["wood", "bassoon", "Bassoons", "bassoon bassoons fagott fagotter fagot fagotte basson contrabassoon kontrafagott"],
  ["wood", "sax", "Saxophones", "sax saxes saxophone saxophones saksofon saksofoner saxofon saxofoner saxophon saxofono altsax tenorsax barisax"],
  ["wood", "whistle", "Whistles and pipes", "whistle tinwhistle pipes bagpipe bagpipes sekkepipe sackpipa dudelsack cornemuse gaita panflute panfloyte"],
  ["brass", "trumpet", "Trumpets", "trumpet trumpets tpt trp trompet trompeter trompete trompeten trompette trompettes trompeta trompetas trumpeter cornet kornett flugelhorn flygelhorn"],
  ["brass", "trombone", "Trombones", "trombone trombones tbn trb trombon tromboner basun basuner posaune posaunen trombon"],
  ["brass", "horn", "French horns", "horn horns frenchhorn french-horn valthorn waldhorn horner cor-d-harmonie trompa trompas"],
  ["brass", "tuba", "Tubas", "tuba tubaer tubas euphonium eufonium sousaphone"],
  ["brass", "brass", "Brass section", "brass messing messingblas blas blasere blaser blech blechblaser cuivres metales hornsection"],
  ["bowed", "violin", "Violins", "violin violins vln vlns vn fiddle fiolin fioliner violiner fiol fioler geige geigen violine violinen violon violons violines hardingfele fele"],
  ["bowed", "viola", "Violas", "viola violas vla bratsj bratsjer bratsch bratscher bratsche bratschen alto-cordes"],
  ["bowed", "cello", "Cellos", "cello cellos vlc vc celli celloer violoncello violoncelle violoncelles violonchelo violonchelos"],
  ["bowed", "strings", "String section", "strings string str stryk strykere stryker strak strakar strygere streicher cordes cuerdas"],
  ["plucked", "electric", "Electric guitars", "electricguitar electric-guitar eguitar egtr elgitar elgitarer elgitarr elgitarrer egitarre e-gitarre guitare-electrique guitarra-electrica distguitar dist-guitar leadguitar rhythmguitar"],
  ["plucked", "acoustic", "Acoustic guitars", "acousticguitar acoustic-guitar acgtr agtr acoustic akustisk kassegitar akustikgitarre guitare-acoustique guitarra-acustica steelstring nylon nylonstring"],
  ["plucked", "guitar", "Guitars", "guitar guitars gtr gtrs guit git gitar gitarer gitarr gitarrer guitarer gitarre gitarren guitare guitares guitarra guitarras"],
  ["plucked", "harp", "Harps", "harp harps harpe harper harpa harpor harfe harfen arpa arpas"],
  ["plucked", "mandolin", "Mandolins and banjos", "mandolin mandolins mandoline mandolina mandoliner banjo banjos bouzouki ukulele uke lute lutt luth laud laute"],
  ["bass", "upright", "Double basses", "doublebass double-bass upright uprightbass contrabass kontrabass kontrabas kontrabasser contrebasse contrabajo stabass stabas standup"],
  ["bass", "bass", "Basses", "bass basses bs elbass elbas ebass basse bajo bajos basser basgitar bassguitar bass-guitar bassgitar bassgitarre subbass synthbass"],
  ["keys", "piano", "Pianos", "piano pianos pno pianoer klaver klaverer klavier klaviere flygel flyglar flugel grand grandpiano upright-piano uprightpiano teclado-piano"],
  ["keys", "rhodes", "Electric pianos", "rhodes wurlitzer wurli wurly epiano e-piano ep elpiano electricpiano electric-piano clavinet clav"],
  ["keys", "organ", "Organs", "organ organs orgel orgler orgel hammond orgue orgues organo organos b3 harmonium"],
  ["keys", "accordion", "Accordions", "accordion trekkspill dragspel harmonika akkordeon accordeon acordeon bandoneon"],
  ["keys", "harpsichord", "Harpsichords", "harpsichord cembalo clavecin clavicembalo"],
  ["keys", "keys", "Keyboards", "keys keyboard keyboards kbd kbds tangenter tangent tasten clavier claviers teclado teclados"],
  ["synth", "synth", "Synths", "synth synths syn synthesizer synthesizers synt synthar synthe synthes sintetizador sintetizadores pad pads arp arpeggio pluck lead-synth moog juno"],
  ["drums", "kick", "Kicks", "kick kicks kik bd bassdrum bass-drum basstromme stortromme stortrumma bastrumma basstrommel grosse-caisse bombo kickin kickout"],
  ["drums", "snare", "Snares", "snare snares sn sd skarp skarptromme skarptrumma virvel virveltrumma lilletromme kleine-trommel caisse-claire caja tarola snaretop snarebottom"],
  ["drums", "toms", "Toms", "tom toms tomtom floortom racktom gulvtam hengetam tam golvpuka"],
  ["drums", "hat", "Hi-hats", "hihat hihats hi-hat hat hats hh hihatt charleston"],
  ["drums", "cymbals", "Cymbals and overheads", "cymbal cymbals cymbaler ride crash becken bekken bekkener cymbale cymbales platillo platillos overhead overheads oh ohs"],
  ["drums", "kit", "Drum kits", "drum drums drumkit kit trommer trommesett tromme trummor trumset trumma trommel trommeln schlagzeug batterie bateria slagverk room rooms roommic"],
  ["perc", "percussion", "Percussion", "percussion perc perkusjon perkussion percusion schlagwerk percussions conga congas bongo bongos djembe cajon tabla tamburin tambourine pandereta shaker shakers maracas claves clap claps klapp handclap triangle triangel cowbell"],
  ["perc", "timpani", "Timpani", "timpani timp pauker pauke pauken pukor timbales timbal"],
  ["mallet", "mallets", "Mallets", "marimba vibraphone vibes vibrafon vibraphon xylophone xylofon xylophon glockenspiel klokkespill klockspel celesta celeste mallets campanas"],
];

export const INSTRUMENTS: readonly Instrument[] = BANK.map(([family, id, name, words]) => ({ id, name, family, words: [...new Set(words.split(" "))] }));

/** Lower case, no accents, words apart: "LeadVocal_02 (Å)" reads "lead vocal a". */
export function wordsOf(name: string): string[] {
  return name
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/([a-zà-ÿ])([A-ZÀ-Þ])/g, "$1 $2")
    .toLowerCase()
    .replace(/æ/g, "ae").replace(/[øö]/g, "o").replace(/å/g, "a").replace(/ß/g, "ss").replace(/œ/g, "oe").replace(/ü/g, "u").replace(/ä/g, "a")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .flatMap((w) => (/^(b3)$/.test(w) ? [w] : w.split(/\d+/)))
    .filter(Boolean);
}

/** Slips between two words: a letter wrong, missing, added, or two changed places. */
export function slips(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let two: number[] = [];
  let one = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(one[j]! + 1, row[j - 1]! + 1, one[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, two[j - 2]! + 1);
      row.push(v);
    }
    two = one;
    one = row;
  }
  return one[b.length]!;
}

const known = new Map<string, { inst: Instrument; words: number }>();
for (const inst of INSTRUMENTS) for (const w of inst.words) if (!known.has(w)) known.set(w, { inst, words: w.split("-").length });
const long = [...known].filter(([w]) => w.length >= 5 && !w.includes("-"));
const cache = new Map<string, Instrument | null>();

/** The instrument a file's name (or, failing that, its folder's) says it is, or null. */
export function instrumentOf(path: string): Instrument | null {
  const had = cache.get(path);
  if (had !== undefined) return had;
  const parts = path.split("/");
  let got: Instrument | null = null;
  for (let i = parts.length - 1; i >= 0 && !got; i--) got = readName(parts[i]!);
  if (cache.size > 50_000) cache.clear();
  cache.set(path, got);
  return got;
}

/** Whether a recording is sung or spoken, by its own name, or failing that by its track's. */
export const sings = (path: string, track: string): boolean => (instrumentOf(path) ?? instrumentOf(track))?.family === "voice";

/** The tracks a file's name speaks for: those of its instrument, or failing that of its family. */
export function namesakes(path: string, tracks: readonly { readonly id: string; readonly label: string }[]): string[] {
  const i = instrumentOf(path);
  if (!i) return [];
  const same = tracks.filter((t) => instrumentOf(t.label)?.id === i.id);
  return (same.length ? same : tracks.filter((t) => instrumentOf(t.label)?.family === i.family)).map((t) => t.id);
}

function readName(name: string): Instrument | null {
  const w = wordsOf(name);
  let best: { inst: Instrument; score: number } | null = null;
  const offer = (inst: Instrument, score: number) => {
    if (!best || score > best.score) best = { inst, score };
  };
  for (let i = 0; i < w.length; i++) {
    // Whole words first, several together before one ("cor anglais", "alt obo").
    for (let n = 3; n >= 1; n--) {
      if (i + n > w.length) continue;
      const together = w.slice(i, i + n);
      const k = known.get(together.join("-")) ?? (n > 1 ? known.get(together.join("")) : undefined);
      if (k) offer(k.inst, 100 + 10 * n + together.join("").length);
    }
    const one = w[i]!;
    if (known.has(one) || one.length < 4) continue;
    // A compound ("hovedvokal", "leadgitarre"): the longest word inside, best at its end.
    for (const [k, v] of long) if (one.length > k.length && one.includes(k)) offer(v.inst, 60 + k.length + (one.endsWith(k) ? 3 : 0));
    // A misspelling.
    for (const [k, v] of long) {
      const most = k.length >= 9 ? 2 : 1;
      if (one.length < 5 || k[0] !== one[0]) continue;
      const d = slips(one, k, most);
      if (d <= most) offer(v.inst, 40 + k.length - 8 * d);
    }
  }
  return (best as { inst: Instrument; score: number } | null)?.inst ?? null;
}
