/* Task descriptions compared by meaning instead of wording (used by
   lib/ze-memory, always within one matching vehicle). Purely rule-based: the
   same two texts always give the same result.

   A description becomes its actions ("ersetzen", "reparieren", …) and its
   parts, without filler words, punctuation and word order:
     "Krümmer aus- und einbauen" = "Abgaskrümmer tauschen" → "kruemmer | ersetzen"

   gleicheArbeit  the same work, safe to fill in automatically
   aehnlichkeit   related work, only ever offered to pick from
   A different action (ersetzen / reparieren) or position (links / rechts,
   vorne / hinten) is neither. */

export type ZeTyp = 'arbeit' | 'material';

const INTERVALL_ZUSATZ = /\s*\(Intervall [^)]*\)\s*$/;

export const ohneIntervall = (s: string) => s.replace(INTERVALL_ZUSATZ, '');

/** "Bremsflüssigkeit wechseln (Intervall 2 Jahre)" → "bremsfluessigkeit wechseln".
    Part of the stored ids (lib/ze-memory zeId): must not change. */
export function normTask(s: string): string {
  return ohneIntervall(s).toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

const woerter = (s: string) => s.split(/\s+/).filter(Boolean);

/** { ziel: 'wort wort' } → Map(wort → ziel), each ziel included. */
const tabelle = (t: Record<string, string>) =>
  new Map(Object.entries(t).flatMap(([ziel, w]) => [ziel, ...woerter(w)].map((x): [string, string] => [x, ziel])));

/** Words without meaning for the work (VERNEINUNG never belongs here). */
const FUELLWOERTER = new Set(woerter(`und mit der die das den dem des von vom am an im in zu zum zur fuer
  ein eine einen einem einer inkl inklusive samt sowie wieder bei beim auf seite
  neu neue neuen neuer neues bitte durchfuehren machen arbeit arbeiten`));

/** These change what is done: kept, and the word order counts. */
const VERNEINUNG = new Set(woerter('ohne nicht nur oder statt ausser'));

/** Different words for one action. Actions that take different time stay apart. */
const AKTIONEN = tabelle({
  ersetzen: `ersetzt ersatz ersetzung tauschen tausch getauscht austauschen austausch ausgetauscht wechseln wechsel
    gewechselt auswechseln ausgewechselt erneuern erneuert erneuerung`,
  ausbauen: 'ausbau ausgebaut demontieren demontage demontiert',
  einbauen: 'einbau eingebaut montieren montage montiert',
  reparieren: 'reparatur repariert instandsetzen instandsetzung',
  ueberholen: 'ueberholung ueberholt revidieren revision revidiert',
  pruefen: 'pruefung geprueft ueberpruefen ueberpruefung kontrollieren kontrolle kontrolliert checken check testen test',
  diagnose: 'diagnostizieren fehlersuche fehlerdiagnose',
  reinigen: 'reinigung gereinigt saeubern putzen',
  einstellen: 'einstellung eingestellt justieren justierung',
  spuelen: 'spuelung gespuelt',
  entlueften: 'entlueftung entlueftet',
  abdichten: 'abdichtung abgedichtet',
  nachfuellen: 'auffuellen nachgefuellt aufgefuellt',
  schweissen: 'geschweisst',
  anpassen: 'anpassung angepasst',
  anlernen: 'angelernt',
  codieren: 'codierung kodieren kodierung',
  ablassen: 'abgelassen',
});

/** "Zahnriemenwechsel" = "Zahnriemen Wechsel". Longer ones first; no "ersatz" ("Querlenkersatz"). */
const AKTION_ENDUNGEN = woerter(`austausch wechsel tausch reparatur diagnose ueberpruefung pruefung kontrolle
  reinigung spuelung revision ausbau einbau erneuerung einstellung`);

/** Different names of one part (without any: a known part, never a typo of another one). */
const TEILE = tabelle({
  kruemmer: 'abgaskruemmer auspuffkruemmer',
  ansaugkruemmer: 'ansaugbruecke saugrohr',
  bremsbelaege: 'bremsbelag bremskloetze bremsklotz',
  bremsfluessigkeit: 'bremsoel',
  innenraumfilter: 'pollenfilter mikrofilter kabinenfilter',
  kraftstofffilter: 'benzinfilter dieselfilter treibstofffilter',
  zahnriemen: 'steuerriemen',
  wasserpumpe: 'kuehlwasserpumpe kuehlmittelpumpe',
  kuehlmittel: 'kuehlfluessigkeit kuehlwasser',
  stossdaempfer: 'daempfer',
  simmerring: 'simmering wellendichtring radialwellendichtring',
  differenzial: 'differential',
  motoroel: 'motorenoel',
  getriebe: 'automatikgetriebe automatgetriebe schaltgetriebe',
  luftfilter: 'motorluftfilter',
  oel: '', filter: '', oelfilter: '', zuendkerze: '', zuendkerzen: '', bremsscheibe: '', bremsscheiben: '', steuerkette: '',
});

const LAGE = tabelle({
  links: 'li linke linker linken linkes',
  rechts: 're rechte rechter rechten rechtes',
  beidseitig: 'beidseits',
  vorne: 'vorn va vordere vorderer vorderen vorderes vorderachse',
  hinten: 'ha hintere hinterer hinteren hinteres hinterachse',
  rundum: '',
  oben: 'obere oberer oberen oberes',
  unten: 'untere unterer unteren unteres',
  innen: 'innere innerer inneren inneres',
  aussen: 'aeussere aeusserer aeusseren aeusseres',
});
const LAGE_ACHSEN = [['links', 'rechts', 'beidseitig'], ['vorne', 'hinten', 'rundum'], ['oben', 'unten'], ['innen', 'aussen']];
const aufAchse = (achse: string[], lage: string[]) => achse.filter((l) => lage.includes(l));

/** Several words (in the normTask text) with one meaning. */
const WENDUNGEN: [RegExp, string][] = [
  // "aus- und (wieder) einbauen", "Aus-/Einbau", "Ein- und Ausbau"
  [/\b(?:aus (?:und )?(?:wieder )?ein|ein (?:und )?aus)(?:bau|bauen|gebaut)\b/g, 'ersetzen'],
  [/\bde (?:und )?(?:re)?(?:montage|montieren|montiert)\b/g, 'ersetzen'],
  [/\binstand (?:setzen|gesetzt|stellen|gestellt)\b/g, 'reparieren'],
  [/\b(?:links (?:und )?rechts|rechts (?:und )?links|beiden? seiten)\b/g, 'beidseitig'],
  [/\b(?:vorne? (?:und )?hinten|hinten (?:und )?vorne?)\b/g, 'rundum'],
  [/\bvl\b/g, 'vorne links'], [/\bvr\b/g, 'vorne rechts'], [/\bhl\b/g, 'hinten links'], [/\bhr\b/g, 'hinten rechts'],
  [/\b(?:abgas|auspuff) kruemmer\b/g, 'kruemmer'],
  // Ölservice, Öl-Service, Ölwechsel-Service, Motoröldienst
  [/\b((?:motor(?:en)? ?)?oel) ?(?:wechsel ?)?(?:service|dienst)\b/g, '$1 wechsel'],
  [/\batf(?: oel)?\b/g, 'getriebe oel'],
];

/** Replaced when no action is given ("Bremsflüssigkeit", "Zahnriemen / Wasserpumpe") … */
const WARTUNGSTEILE = new Set(woerter(`motoroel oel oelfilter luftfilter innenraumfilter kraftstofffilter zuendkerzen
  bremsfluessigkeit kuehlmittel zahnriemen nassriemen wasserpumpe`));
/** … and these only together with oil ("Getriebeöl", never "Getriebe"). */
const MIT_OEL = new Set(woerter('filter getriebe differenzial verteilergetriebe hinterachsdifferenzial haldex allrad kupplung'));
const MOTOROEL = new Set(woerter('oel motoroel oelfilter filter motor'));
const GETRIEBEART = new Set(woerter('automat automatik cvt dsg'));

export interface Arbeitstext {
  /** Canonical task, e.g. "kruemmer | ersetzen"; '' when nothing meaningful is left. */
  kanon: string;
  /** Canonical words: parts, positions, actions. */
  tokens: string[];
  teile: string[];
  lage: string[];
  aktionen: string[];
  /** The word order decides what belongs to what: only equal `kanon` is the same work. */
  geordnet: boolean;
  /** Everything but actions, joined: "Kurbelwellen-Simmerring" = "Kurbelwellensimmerring". */
  kompakt: string;
}

const eindeutig = (a: string[]) => [...new Set(a)].sort();

/** One word → its canonical word(s). */
function kanonisch(w: string): string[] {
  const bekannt = AKTIONEN.get(w) ?? TEILE.get(w) ?? LAGE.get(w);
  if (bekannt) return [bekannt];
  const endung = AKTION_ENDUNGEN.find((e) => w.endsWith(e) && w.length >= e.length + 3);
  if (endung) {
    const rest = w.slice(0, -endung.length).replace(/(ung|keit|heit|ion|taet)s$/, '$1');
    return [...kanonisch(rest), AKTIONEN.get(endung) ?? endung];
  }
  // Getriebeöl, Haldexöl, Servoöl (Motoröl is a part of its own, see TEILE).
  if (w.length >= 8 && w.endsWith('oel')) return [...kanonisch(w.slice(0, -3)), 'oel'];
  return [w];
}

function lesen(text: string, typ: ZeTyp): Arbeitstext {
  const s = WENDUNGEN.reduce((t, [re, neu]) => t.replace(re, neu), normTask(text));
  const folge: string[] = [];
  for (const t of woerter(s).filter((w) => !FUELLWOERTER.has(w)).flatMap(kanonisch)) {
    const vor = folge[folge.length - 1];
    // "ausbauen und einbauen" is one job, but only directly next to each other
    // ("Motor ausbauen, Getriebe einbauen" is not).
    if ((vor === 'ausbauen' && t === 'einbauen') || (vor === 'einbauen' && t === 'ausbauen')) folge[folge.length - 1] = 'ersetzen';
    else folge.push(t);
  }
  const istAktion = (t: string) => AKTIONEN.get(t) === t;
  const istLage = (t: string) => LAGE.get(t) === t;
  const aktionen = eindeutig(folge.filter(istAktion));
  const lage = eindeutig(folge.filter(istLage));
  let teile = eindeutig(folge.filter((t) => !istAktion(t) && !istLage(t)));

  // "Krümmer reparieren, Dichtung ersetzen", "mit A ohne B",
  // "Querlenker links, Stossdämpfer rechts", "1 Zündspule, 4 Zündkerzen"
  const geordnet = aktionen.length > 1 || teile.some((t) => VERNEINUNG.has(t))
    || LAGE_ACHSEN.some((a) => aufAchse(a, lage).length > 1) || folge.filter((t) => /^\d/.test(t)).length > 1;

  // The vehicle has one gearbox: "Getriebeöl (CVT)" = "Getriebeöl".
  if (teile.includes('getriebe') && teile.includes('oel')) teile = teile.filter((t) => !GETRIEBEART.has(t));
  if (!aktionen.length && teile.length) {
    const wartung = teile.every((t) => WARTUNGSTEILE.has(t) || (MIT_OEL.has(t) && teile.some((x) => x === 'oel' || x === 'motoroel')));
    // A material line's ZE are the time to fit the part.
    if (typ === 'material' || wartung) aktionen.push('ersetzen');
  }
  // Ölwechsel = Motoröl & Ölfilter = Ölservice. Not for material (oil and filter
  // are separate lines) and not with another component (Getriebe, Haldex, …).
  if (typ === 'arbeit' && aktionen.join() === 'ersetzen' && !lage.length && teile.every((t) => MOTOROEL.has(t))
    && (teile.includes('oel') || teile.includes('motoroel'))) teile = ['motoroelwechsel'];

  const kanon = [geordnet ? folge.join(' ') : [...teile, ...lage].join(' '), aktionen.join(' ')].filter(Boolean).join(' | ');
  return {
    kanon, tokens: [...teile, ...lage, ...aktionen], teile, lage, aktionen, geordnet,
    kompakt: folge.filter((t) => !istAktion(t)).join(''),
  };
}

const gelesen = new Map<string, Arbeitstext>();

/** The canonical form of a description (cached: forms ask for it on every render). */
export function arbeitstext(text: string, typ: ZeTyp): Arbeitstext {
  const k = `${typ}|${text}`;
  let a = gelesen.get(k);
  if (!a) {
    if (gelesen.size > 2000) gelesen.clear();
    a = lesen(text, typ);
    gelesen.set(k, a);
  }
  return a;
}

/** One letter wrong, missing, extra or swapped with its neighbour. */
function einFehler(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

/** A typo of the same word. Not: short words, numbers, two known parts, or only
    another ending ("Zündspule" / "Zündspulen" may be one or four). */
function tippfehler(a: string, b: string): boolean {
  return a.length >= 6 && b.length >= 6 && /^[a-z]+$/.test(a + b) && a[0] === b[0]
    && !(TEILE.has(a) && TEILE.has(b)) && a.slice(0, -1) !== b.slice(0, -1)
    && !a.startsWith(b) && !b.startsWith(a) && einFehler(a, b);
}

/** 2 = the same work, 1 = the same except for one typo, 0 = not (surely) the same. */
export function gleicheArbeit(a: Arbeitstext, b: Arbeitstext): 0 | 1 | 2 {
  if (!a.kanon || !b.kanon) return 0;
  if (a.kanon === b.kanon) return 2;
  if (a.geordnet || b.geordnet || a.aktionen.join() !== b.aktionen.join() || a.lage.join() !== b.lage.join()) return 0;
  // "Zylinder 1 2" is not "Zylinder 12".
  if (a.kompakt && a.kompakt === b.kompakt && !/\d/.test(a.kompakt)) return 2;
  const nurA = a.teile.filter((t) => !b.teile.includes(t));
  const nurB = b.teile.filter((t) => !a.teile.includes(t));
  return nurA.length === 1 && nurB.length === 1 && tippfehler(nurA[0], nurB[0]) ? 1 : 0;
}

/** Without the plural / case ending. */
const stamm = (w: string) => (w.length >= 6 ? w.replace(/(en|e|n|s)$/, '') : w);

/** From this similarity on an entry is offered to pick from. */
export const AEHNLICH_AB = 0.5;

/** 0–1: how much the parts of two descriptions overlap; 0 when their actions or
    positions contradict. Never enough to fill in ZE on its own. */
export function aehnlichkeit(a: Arbeitstext, b: Arbeitstext): number {
  if (gleicheArbeit(a, b)) return 1;
  if (a.aktionen.length && b.aktionen.length && !a.aktionen.some((x) => b.aktionen.includes(x))) return 0;
  for (const achse of LAGE_ACHSEN) {
    const la = aufAchse(achse, a.lage).join(), lb = aufAchse(achse, b.lage).join();
    if (la && lb && la !== lb) return 0;
  }
  if (!a.teile.length || !b.teile.length) return 0;
  const offen = [...b.teile];
  let gemeinsam = 0;
  for (const t of a.teile) {
    const i = offen.findIndex((x) => x === t || stamm(x) === stamm(t) || tippfehler(x, t));
    if (i >= 0) { offen.splice(i, 1); gemeinsam++; }
  }
  return (2 * gemeinsam) / (a.teile.length + b.teile.length);
}
