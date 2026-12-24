// What our seller agent sells at the live counter: a word list, English to German. No model and no network, so a translation costs nothing.
// It puts German words in the places of the English ones and fits articles, adjectives and verbs to their neighbours a little.
// The word order stays English, and a word that is not on the list stays as it is, in [brackets].

/** english:gender:German. p is a plural. */
const NOUNS = `
harvest:f:Ernte year:n:Jahr years:p:Jahre day:m:Tag days:p:Tage week:f:Woche weeks:p:Wochen month:m:Monat months:p:Monate hour:f:Stunde hours:p:Stunden
minute:f:Minute minutes:p:Minuten morning:m:Morgen evening:m:Abend night:f:Nacht time:f:Zeit summer:m:Sommer winter:m:Winter spring:m:Frühling autumn:m:Herbst
agent:m:Agent agents:p:Agenten seller:m:Verkäufer buyer:m:Käufer customer:m:Kunde customers:p:Kunden bill:f:Rechnung bills:p:Rechnungen invoice:f:Rechnung
receipt:f:Quittung receipts:p:Quittungen price:m:Preis prices:p:Preise money:n:Geld payment:f:Zahlung payments:p:Zahlungen wallet:f:Brieftasche wallets:p:Brieftaschen
bank:f:Bank shop:m:Laden shops:p:Läden store:m:Laden market:m:Markt trade:m:Handel company:f:Firma companies:p:Firmen business:n:Geschäft office:n:Büro
work:f:Arbeit job:f:Arbeit boss:m:Chef team:n:Team project:n:Projekt idea:f:Idee ideas:p:Ideen plan:m:Plan plans:p:Pläne question:f:Frage questions:p:Fragen
answer:f:Antwort answers:p:Antworten problem:n:Problem problems:p:Probleme mistake:m:Fehler mistakes:p:Fehler reason:m:Grund truth:f:Wahrheit secret:n:Geheimnis secrets:p:Geheimnisse
privacy:f:Privatsphäre chain:f:Kette blockchain:f:Blockchain network:n:Netzwerk computer:m:Computer computers:p:Computer machine:f:Maschine machines:p:Maschinen
phone:n:Telefon internet:n:Internet program:n:Programm code:m:Code key:m:Schlüssel keys:p:Schlüssel robot:m:Roboter robots:p:Roboter pool:m:Pool judge:m:Richter judges:p:Richter
audience:n:Publikum crowd:f:Menge people:p:Menschen person:f:Person man:m:Mann men:p:Männer woman:f:Frau women:p:Frauen child:n:Kind children:p:Kinder
friend:m:Freund friends:p:Freunde family:f:Familie mother:f:Mutter father:m:Vater brother:m:Bruder sister:f:Schwester neighbour:m:Nachbar neighbor:m:Nachbar
teacher:m:Lehrer doctor:m:Arzt farmer:m:Bauer owner:m:Besitzer name:m:Name world:f:Welt country:n:Land city:f:Stadt cities:p:Städte village:n:Dorf street:f:Straße
house:n:Haus houses:p:Häuser home:n:Zuhause room:n:Zimmer door:f:Tür window:n:Fenster table:m:Tisch chair:m:Stuhl bed:n:Bett kitchen:f:Küche garden:m:Garten
school:f:Schule hospital:n:Krankenhaus hotel:n:Hotel restaurant:n:Restaurant train:m:Zug trains:p:Züge car:n:Auto cars:p:Autos bus:m:Bus bicycle:n:Fahrrad ship:n:Schiff
road:f:Straße way:m:Weg bridge:f:Brücke station:m:Bahnhof airport:m:Flughafen ticket:n:Ticket letter:m:Brief letters:p:Briefe book:n:Buch books:p:Bücher
newspaper:f:Zeitung story:f:Geschichte stories:p:Geschichten word:n:Wort words:p:Wörter sentence:m:Satz language:f:Sprache translation:f:Übersetzung translations:p:Übersetzungen
music:f:Musik song:n:Lied film:m:Film picture:n:Bild pictures:p:Bilder game:n:Spiel games:p:Spiele bread:n:Brot water:n:Wasser coffee:m:Kaffee tea:m:Tee milk:f:Milch
beer:n:Bier wine:m:Wein food:n:Essen breakfast:n:Frühstück dinner:n:Abendessen apple:m:Apfel apples:p:Äpfel cheese:m:Käse meat:n:Fleisch fish:m:Fisch egg:n:Ei eggs:p:Eier
dog:m:Hund dogs:p:Hunde cat:f:Katze cats:p:Katzen horse:n:Pferd horses:p:Pferde bird:m:Vogel birds:p:Vögel cow:f:Kuh cows:p:Kühe tree:m:Baum trees:p:Bäume flower:f:Blume flowers:p:Blumen
sun:f:Sonne moon:m:Mond star:m:Stern stars:p:Sterne sky:m:Himmel rain:m:Regen snow:m:Schnee wind:m:Wind weather:n:Wetter sea:n:Meer river:m:Fluss mountain:m:Berg mountains:p:Berge
forest:m:Wald field:n:Feld fields:p:Felder fire:n:Feuer stone:m:Stein light:n:Licht air:f:Luft heart:n:Herz head:m:Kopf hand:f:Hand hands:p:Hände eye:n:Auge eyes:p:Augen
life:n:Leben love:f:Liebe luck:n:Glück health:f:Gesundheit help:f:Hilfe news:p:Nachrichten end:n:Ende beginning:m:Anfang thing:n:Ding things:p:Dinge part:m:Teil
number:f:Zahl numbers:p:Zahlen size:f:Größe color:f:Farbe colour:f:Farbe test:m:Test tests:p:Tests hackathon:m:Hackathon service:m:Dienst services:p:Dienste list:f:Liste
christmas:n:Weihnachten birthday:m:Geburtstag party:f:Feier holiday:m:Feiertag monday:m:Montag tuesday:m:Dienstag wednesday:m:Mittwoch thursday:m:Donnerstag friday:m:Freitag saturday:m:Samstag sunday:m:Sonntag
fox:m:Fuchs mat:f:Matte library:f:Bibliothek crime:n:Verbrechen right:n:Recht rights:p:Rechte freedom:f:Freiheit future:f:Zukunft data:p:Daten token:m:Token tokens:p:Token crypto:n:Krypto
transaction:f:Transaktion transactions:p:Transaktionen ai:f:KI intelligence:f:Intelligenz human:m:Mensch humans:p:Menschen army:f:Armee war:m:Krieg peace:m:Frieden king:m:König queen:f:Königin
germany:n:Deutschland europe:n:Europa berlin:n:Berlin english:n:Englisch german:n:Deutsch`;

/** english:German, without an ending. */
const ADJECTIVES = `
good:gut bad:schlecht new:neu old:alt young:jung big:groß large:groß small:klein little:klein long:lang short:kurz high:hoch low:niedrig fast:schnell quick:schnell slow:langsam
private:privat public:öffentlich quiet:leise loud:laut secret:geheim open:offen closed:geschlossen free:frei cheap:billig expensive:teuer rich:reich poor:arm honest:ehrlich
true:wahr false:falsch right:richtig wrong:falsch real:echt easy:einfach simple:einfach hard:schwer difficult:schwierig important:wichtig nice:schön beautiful:schön ugly:hässlich
happy:glücklich sad:traurig tired:müde angry:wütend ready:bereit sure:sicher safe:sicher dangerous:gefährlich strong:stark weak:schwach warm:warm hot:heiß cold:kalt wet:nass dry:trocken
clean:sauber dirty:schmutzig full:voll empty:leer early:früh late:spät red:rot green:grün blue:blau yellow:gelb black:schwarz white:weiß first:erst last:letzt next:nächst second:zweit
whole:ganz clear:klar dark:dunkel bright:hell sweet:süß fresh:frisch friendly:freundlich clever:klug smart:klug stupid:dumm funny:lustig boring:langweilig interesting:interessant
brown:braun lazy:faul artificial:künstlich anonymous:anonym digital:digital different:anders same:gleich possible:möglich german:deutsch english:englisch human:menschlich small:klein great:großartig perfect:perfekt strange:seltsam famous:berühmt`;

/** base/he form/past:infinitive/he form/past. */
const VERBS = `
buy/buys/bought:kaufen/kauft/kaufte sell/sells/sold:verkaufen/verkauft/verkaufte pay/pays/paid:zahlen/zahlt/zahlte need/needs/needed:brauchen/braucht/brauchte
want/wants/wanted:wollen/will/wollte work/works/worked:arbeiten/arbeitet/arbeitete make/makes/made:machen/macht/machte do/does/did:tun/tut/tat go/goes/went:gehen/geht/ging
come/comes/came:kommen/kommt/kam see/sees/saw:sehen/sieht/sah know/knows/knew:wissen/weiß/wusste say/says/said:sagen/sagt/sagte ask/asks/asked:fragen/fragt/fragte
give/gives/gave:geben/gibt/gab take/takes/took:nehmen/nimmt/nahm find/finds/found:finden/findet/fand get/gets/got:bekommen/bekommt/bekam keep/keeps/kept:behalten/behält/behielt
stay/stays/stayed:bleiben/bleibt/blieb live/lives/lived:leben/lebt/lebte love/loves/loved:lieben/liebt/liebte like/likes/liked:mögen/mag/mochte help/helps/helped:helfen/hilft/half
read/reads/read:lesen/liest/las write/writes/wrote:schreiben/schreibt/schrieb speak/speaks/spoke:sprechen/spricht/sprach hear/hears/heard:hören/hört/hörte think/thinks/thought:denken/denkt/dachte
eat/eats/ate:essen/isst/aß drink/drinks/drank:trinken/trinkt/trank cook/cooks/cooked:kochen/kocht/kochte sleep/sleeps/slept:schlafen/schläft/schlief run/runs/ran:laufen/läuft/lief
play/plays/played:spielen/spielt/spielte sing/sings/sang:singen/singt/sang learn/learns/learned:lernen/lernt/lernte teach/teaches/taught:lehren/lehrt/lehrte build/builds/built:bauen/baut/baute
open/opens/opened:öffnen/öffnet/öffnete close/closes/closed:schließen/schließt/schloss begin/begins/began:beginnen/beginnt/begann start/starts/started:beginnen/beginnt/begann stop/stops/stopped:stoppen/stoppt/stoppte
send/sends/sent:senden/sendet/sendete bring/brings/brought:bringen/bringt/brachte show/shows/showed:zeigen/zeigt/zeigte hide/hides/hid:verstecken/versteckt/versteckte prove/proves/proved:beweisen/beweist/bewies
check/checks/checked:prüfen/prüft/prüfte use/uses/used:benutzen/benutzt/benutzte wait/waits/waited:warten/wartet/wartete win/wins/won:gewinnen/gewinnt/gewann lose/loses/lost:verlieren/verliert/verlor
cost/costs/cost:kosten/kostet/kostete translate/translates/translated:übersetzen/übersetzt/übersetzte understand/understands/understood:verstehen/versteht/verstand forget/forgets/forgot:vergessen/vergisst/vergaß
grow/grows/grew:wachsen/wächst/wuchs shine/shines/shone:scheinen/scheint/schien travel/travels/traveled:reisen/reist/reiste drive/drives/drove:fahren/fährt/fuhr believe/believes/believed:glauben/glaubt/glaubte
trust/trusts/trusted:vertrauen/vertraut/vertraute hope/hopes/hoped:hoffen/hofft/hoffte laugh/laughs/laughed:lachen/lacht/lachte jump/jumps/jumped:springen/springt/sprang sit/sits/sat:sitzen/sitzt/saß stand/stands/stood:stehen/steht/stand walk/walks/walked:gehen/geht/ging
have/has/had:haben/hat/hatte
can/can/could:können/kann/konnte must/must/must:müssen/muss/musste should/should/should:sollen/soll/sollte will/will/would:werden/wird/würde may/may/might:dürfen/darf/durfte
be/is/was:sein/ist/war`;

/** Everything that keeps its form. */
const OTHERS = `
i:ich you:Sie he:er she:sie it:es we:wir they:sie me:mich him:ihn us:uns them:sie who:wer what:was where:wo when:wann why:warum how:wie which:welche
and:und or:oder but:aber because:weil if:wenn that:dass than:als then:dann so:so also:auch too:auch not:nicht never:nie always:immer often:oft sometimes:manchmal now:jetzt here:hier there:dort
today:heute tomorrow:morgen yesterday:gestern soon:bald again:wieder already:schon still:noch only:nur just:nur very:sehr really:wirklich almost:fast maybe:vielleicht perhaps:vielleicht
yes:ja no:nein please:bitte thanks:danke hello:hallo hi:hallo goodbye:tschüss everybody:alle everyone:alle somebody:jemand someone:jemand nobody:niemand something:etwas nothing:nichts everything:alles
much:viel many:viele more:mehr most:meist less:weniger few:wenige some:einige any:irgendein all:alle both:beide other:andere another:ein·anderer enough:genug together:zusammen alone:allein
for:für without:ohne against:gegen through:durch about:über between:zwischen before:vor under:unter over:über behind:hinter around:um until:bis like:wie as:als
one:eins two:zwei three:drei four:vier five:fünf six:sechs seven:sieben eight:acht nine:neun ten:zehn eleven:elf twelve:zwölf hundred:hundert thousand:tausend
well:gut better:besser best:am·besten up:auf down:runter away:weg back:zurück inside:innen outside:draußen left:links near:nahe far:weit ago:her ok:okay okay:okay`;

/** Looked up before single words. */
const PHRASES = `
this year:in·diesem·Jahr last year:letztes·Jahr next year:nächstes·Jahr this week:diese·Woche last week:letzte·Woche next week:nächste·Woche this morning:heute·Morgen
good morning:guten·Morgen good evening:guten·Abend good night:gute·Nacht thank you:danke how are you:wie·geht·es·Ihnen of course:natürlich a lot of:viele a lot:viel a little:ein·wenig
at home:zu·Hause at night:nachts every day:jeden·Tag every year:jedes·Jahr the day after tomorrow:übermorgen no one:niemand there is:es·gibt there are:es·gibt there was:es·gab there were:es·gab
human right:Menschenrecht human rights:Menschenrechte isn't:ist·nicht aren't:sind·nicht wasn't:war·nicht can't:kann·nicht cannot:kann·nicht won't:wird·nicht i'm:ich·bin it's:es·ist that's:das·ist
let's:lass·uns merry christmas:frohe·Weihnachten happy birthday:alles·Gute·zum·Geburtstag happy new year:frohes·neues·Jahr i love you:ich·liebe·dich`;

type Gender = "m" | "f" | "n" | "p";
type Case = "nom" | "dat" | "acc";
const G: Gender[] = ["m", "f", "n", "p"];
const lines = (list: string) => list.trim().split(/\s+/).map((w) => w.split(":") as [string, ...string[]]);
const nouns = new Map(lines(NOUNS).map(([en, g, de]) => [en, { g: g as Gender, de: de! }]));
const adjectives = new Map(lines(ADJECTIVES).map(([en, de]) => [en, de!]));
const others = new Map(lines(OTHERS).map(([en, de]) => [en, de!]));
const verbs = new Map(lines(VERBS).flatMap(([en, de]) => en.split("/").map((w, form) => [w, { form, all: de!.split("/") }] as const).reverse())); // the base form wins
/** A phrase ends where its German begins, so the list can hold spaces. */
const phrases = new Map([...PHRASES.trim().matchAll(/(\S[^:]*):(\S+)/g)].map(([, en, de]) => [en!.trim().replace(/\s+/g, " "), de!]));
const LONGEST = Math.max(...[...phrases.keys()].map((p) => p.split(" ").length));
const ARTICLES: Record<Case, string[]> = { nom: ["der", "die", "das", "die"], dat: ["dem", "der", "dem", "den"], acc: ["den", "die", "das", "die"] };
const ENDINGS: Record<Case, string[]> = { nom: ["", "e", "", "e"], dat: ["em", "er", "em", "en"], acc: ["en", "e", "", "e"] };
const THESE: Record<Case, string[]> = { nom: ["er", "e", "es", "e"], dat: ["em", "er", "em", "en"], acc: ["en", "e", "es", "e"] };
/** Words that take the ending of ein. */
const LIKE_A: Record<string, string> = { a: "ein", an: "ein", no: "kein", my: "mein", your: "Ihr", his: "sein", her: "ihr", our: "unser", their: "ihr", its: "sein" };
const LIKE_THIS: Record<string, string> = { this: "dies", every: "jed", each: "jed", these: "dies", those: "jen" };
const WITH_DATIVE: Record<string, string> = { in: "in", on: "auf", at: "bei", with: "mit", from: "von", of: "von", by: "von", after: "nach", to: "zu", into: "in", since: "seit" };
const BE: Record<string, [string, string]> = { i: ["bin", "war"], he: ["ist", "war"], p: ["sind", "waren"] };

export const SIZE = nouns.size + adjectives.size + verbs.size + others.size + phrases.size + Object.keys({ ...LIKE_A, ...LIKE_THIS, ...WITH_DATIVE, the: 1, are: 1, am: 1, were: 1 }).length;
/** Not `in`: "constructor" is in every object. */
const own = (of: object, w: string) => Object.hasOwn(of, w);
const onList = (w: string) => others.has(w) || verbs.has(w) || nouns.has(w) || adjectives.has(w) || own(LIKE_A, w) || own(LIKE_THIS, w) || own(WITH_DATIVE, w) || /^(the|am|are|were|\d.*)$/.test(w);
const spaced = (de: string) => de.replaceAll("·", " ");

/** The German text, and how many of its words were on the list. Numbers count as known. */
export function translate(text: string): { text: string; words: number; known: number } {
  const parts = text.normalize("NFC").replace(/[’`]/g, "'").match(/[\p{L}\p{M}]+(?:'[\p{L}]+)*|\d+(?:[.,:]\d+)*|\s+|[^\p{L}\p{M}\d\s]/gu) ?? [];
  const low = parts.map((p) => p.toLowerCase());
  const isWord = (i: number) => i < parts.length && /^[\p{L}\d]/u.test(parts[i]!);
  /** The next word that stands in the same clause, only spaces between. */
  const after = (i: number) => (/^\s+$/.test(parts[i + 1] ?? "") && isWord(i + 2) ? i + 2 : undefined);
  /** The noun an article or adjective belongs to, over at most two adjectives. */
  const nounAfter = (i: number) => {
    for (let at = after(i), n = 0; at !== undefined && n < 3; at = after(at), n++) {
      if (nouns.has(low[at]!) && !(adjectives.has(low[at]!) && after(at) !== undefined && nouns.has(low[after(at)!]!))) return nouns.get(low[at]!)!.g;
      if (!adjectives.has(low[at]!) && onList(low[at]!)) return;
    }
  };
  let out = "", words = 0, known = 0, start = true;
  let kase: Case = "nom", who = "he", acted = false, article: "the" | "a" | "" = "", toBefore = false, not: "" | "now" | "past" = "", wanted = false;
  const put = (de: string) => {
    out += start ? de[0]!.toUpperCase() + de.slice(1) : de;
    start = false;
  };
  for (let i = 0; i < parts.length; i++) {
    const w = low[i]!;
    if (!isWord(i)) {
      out += parts[i];
      if (/[.!?]/.test(w)) start = true;
      if (/[.!?,;:]/.test(w)) [kase, who, acted, article, toBefore] = ["nom", "he", false, "", false];
      continue;
    }
    // "Do not" goes behind the verb.
    const two = `${w} ${after(i) === undefined ? "" : low[after(i)!]}`, deny = /^(don't|doesn't|didn't) /.test(two) ? 1 : /^(do|does|did) not$/.test(two) ? 2 : 0;
    if (deny) {
      (not = w.startsWith("did") ? "past" : "now"), (words += deny), (known += deny);
      i = deny === 2 ? after(i)! + 1 : i + 1; // with the space behind it
      continue;
    }
    // The longest phrase first.
    let found = false;
    for (let n = LONGEST; n >= 1 && !found; n--) {
      const at = Array.from({ length: n }, (_, k) => i + 2 * k);
      if (!at.every((k, j) => isWord(k) && (j === 0 || /^\s+$/.test(parts[k - 1]!)))) continue;
      const de = phrases.get(at.map((k) => low[k]).join(" "));
      if (!de) continue;
      put(spaced(de));
      (words += n), (known += n), (i = at.at(-1)!), (found = true), (article = "");
      if (/^i\b/.test(low[at[0]!]!)) who = "i";
    }
    if (found) continue;
    words++;
    const g = nounAfter(i), col = g ? G.indexOf(g) : -1;
    const yes = (de: string) => (known++, put(de));
    if (/^\d/.test(w)) yes(parts[i]!);
    else if (w === "the") yes(col >= 0 ? ARTICLES[kase][col]! : "das"), (article = "the");
    else if (own(LIKE_A, w) && (g || w !== "no")) yes(LIKE_A[w]! + (col >= 0 ? ENDINGS[kase][col]! : "")), (article = "a");
    else if (own(LIKE_THIS, w)) yes(LIKE_THIS[w]! + (col >= 0 ? THESE[kase][col]! : w === "every" || w === "each" ? "er" : "es")), (article = "the");
    else if (w === "to" && after(i) !== undefined && verbs.get(low[after(i)!]!)?.form === 0) (wanted ? (known++, i++) : yes("zu")), (toBefore = true);
    else if (own(WITH_DATIVE, w)) yes(WITH_DATIVE[w]!), (kase = "dat"), (article = "");
    else if (adjectives.has(w) && (g || !article || !nouns.has(w))) {
      const de = adjectives.get(w)!;
      // hoch becomes hoh-, teuer becomes teur-, dunkel becomes dunkl-
      const stem = de.replace(/^hoch$/, "hoh").replace(/^teuer$/, "teur").replace(/el$/, "l").replace(/^anders$/, "ander").replace(/e$/, "");
      const weak = g === "p" || kase === "dat" || (kase === "acc" && g === "m") ? "en" : "e";
      yes(col < 0 ? (/^(first|last|next|second)$/.test(w) ? `${de}e` : de) : stem + (article === "the" ? weak : article === "a" && (kase !== "nom" && g !== "n" || kase === "dat") ? weak : article === "a" && g === "p" ? "en" : THESE[kase][col]!));
    } else if (nouns.has(w) && !(verbs.has(w) && !article && (/^(i|we|they|you)$/.test(who === "he" ? "" : who === "i" ? "i" : "we") || toBefore))) {
      const n = nouns.get(w)!;
      yes(n.de + (kase === "dat" && n.g === "p" && !/[ns]$/.test(n.de) ? "n" : ""));
      if (!acted && kase === "nom") who = n.g === "p" ? "p" : "he";
      (article = ""), (kase = acted ? "acc" : "nom");
    } else if (w === "am" || w === "are" || w === "were") yes(BE[w === "am" ? "i" : "p"]![w === "were" ? 1 : 0]!), (acted = false);
    else if (verbs.has(w)) {
      const { all, form: said } = verbs.get(w)!, form = not === "past" ? 2 : not && who === "he" ? 1 : said;
      if (all[0] === "sein") yes(form === 0 ? "sein" : BE[who === "p" ? "p" : who]![form - 1]!); // no object follows
      else {
        const helper = acted || toBefore;
        const mine = form === 0 ? (helper || who === "p" ? all[0]! : who === "i" ? I_FORMS[all[0]!] ?? all[0]!.replace(/n$/, "") : all[0]!) : form === 1 ? all[1]! : all[2]! + (who === "p" ? (all[2]!.endsWith("e") ? "n" : "en") : "");
        yes(mine + (not ? " nicht" : "")), (acted = true), (kase = "acc");
      }
      (wanted = all[0] === "wollen"), (not = "");
      (toBefore = false), (article = "");
    } else if (others.has(w)) {
      yes(spaced(others.get(w)!));
      if (w === "i") who = "i";
      else if (/^(we|you|they|and|all|both|many|few)$/.test(w)) who = "p";
      else if (/^(he|she|it)$/.test(w)) who = "he";
      if (/^(and|or|but|because|if|that|when|then|so)$/.test(w)) (kase = "nom"), (acted = false);
      if (/^(for|without|against|through|about|around)$/.test(w)) kase = "acc";
      article = "";
    } else put(`[${parts[i]}]`);
  }
  if (not) put("nicht");
  return { text: out, words, known };
}
const I_FORMS: Record<string, string> = { wissen: "weiß", wollen: "will", mögen: "mag", können: "kann", müssen: "muss", sollen: "soll", dürfen: "darf", werden: "werde", tun: "tue" };
