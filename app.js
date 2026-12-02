(() => {
  "use strict";

  const KONTAKT = "https://github.com/torleifg/bokautomaten";
  const USER_AGENT = `Bokautomaten (${KONTAKT})`;

  const API = "https://bibliografisk.bs.no/v1/publications";
  const FASTE_FILTRE = "type:book AND level:full AND literaryForm:fiction AND datePublished:>=2020 AND language:(nob OR nno)";
  const BATCH = 50;          // antall bøker vi henter per forsøk
  const MAKS_VINDU = 10000;  // søkemotoren tillater ikke start + limit over dette
  const LAGRING = "bokautomaten-hylle";

  // Sjangre fra NTSF (https://www.nb.no/nbvok/ntsf/). Vi søker på id, ikke navn, så søket tåler navneendringer.
  // En sjanger kan ha flere id-er; da treffer den bøker med hvilken som helst av dem.
  // NB: Rekkefølgen må stemme med kombinasjoner.js – indeksene peker hit.
  const NTSF = "https://id.nb.no/vocabulary/ntsf/";
  // Sjangre (innhold) fra NTSF kommer først. Til slutt kommer «reserveverdier» for form (Romaner, Bildebøker …):
  // de treffer bare bøker som har formen, men INGEN av sjangrene over – så en krimroman havner under
  // Krim og spenning, mens en roman uten sjanger havner under Romaner. Ingen bok havner to steder.
  // Alle navn er NTSF-termer. Overbegreper tar med alle underbegreper. Kortet viser bokas egne, mer presise sjangre.
  const SJANGRE = [
    [["577", "186", "271", "572", "68", "91"], "Fantastisk litteratur", "🔮"], // Fantastisk litteratur + 5 underbegreper
    [["127", "13", "223", "2278", "270", "332", "655", "140"], "Humor", "😂"], // Humor + 7 underbegreper
    [["578", "159", "282", "5", "118", "306", "598", "1081", "3062"], "Krim og spenning", "🔍"], // Krim og spenning + 8 underbegreper
    [["125"], "Historiske fortellinger", "🏰"],
    [["147"], "Romantikk", "💘"],
    [["83", "898", "897", "2234"], "Eventyr", "🧚"], // Eventyr + 3 underbegreper
    [["38"], "Biografiske fortellinger", "👤"],
    // Reserveverdier for form – bare bøker uten noen av sjangrene over
    [["258", "157", "273", "3069", "1104", "2082", "532", "62"], "Romaner", "📖", "form"],
    [["33", "199", "225", "6", "425", "148", "428", "528", "529"], "Bildebøker", "🎨", "form"],
    [["59", "78", "255", "580", "330", "1024", "1027", "1056", "2100", "2120", "2137", "2251", "2275", "2347", "2430", "2956", "3011", "3015", "3020", "3040", "73", "1048", "1083", "277", "587", "592", "2128", "2901", "287", "23", "2123", "2133", "2141", "2379", "588", "211", "2304", "2416", "2931", "1104", "1125"], "Lyrikk", "🪶", "form"],
    [["301", "188", "2071", "302", "3066", "641"], "Tegneserier", "💥", "form"],
    [["208"], "Noveller", "📚", "form"],
    [["107", "1381"], "Fortellinger", "📜", "form"],
  ].map(([ider, navn, emoji, type]) => ({ ider, navn, emoji, form: type === "form" }));
  const gruppe = (ider) => ider.length === 1
    ? `genre:"${NTSF}${ider[0]}"`
    : `genre:(${ider.map((id) => `"${NTSF}${id}"`).join(" OR ")})`;
  const INNHOLD_IDER = [...new Set(SJANGRE.filter((s) => !s.form).flatMap((s) => s.ider))];
  SJANGRE.forEach((s) => {
    s.sporring = s.form ? `(${gruppe(s.ider)} AND NOT ${gruppe(INNHOLD_IDER)})` : gruppe(s.ider);
  });

  // Merk: API-et krever vanlig bindestrek i aldersgruppene, selv om dataene viser tankestrek.
  const ALDERE = [
    { navn: "0–6 år", emoji: "🍼", sporring: 'audience:("0-3 år" OR "3-6 år")' },
    { navn: "6–9 år", emoji: "🧸", sporring: 'audience:"6-9 år"' },
    { navn: "9–11 år", emoji: "🛹", sporring: 'audience:"9-11 år"' },
    { navn: "11–13 år", emoji: "🎒", sporring: 'audience:"11-13 år"' },
    { navn: "13–16 år", emoji: "🎧", sporring: 'audience:"13-16 år"' },
    { navn: "Unge voksne", emoji: "🌱", sporring: 'audience:"unge voksne"' },
    { navn: "Voksne", emoji: "☕", sporring: "NOT _exists_:audience" },
  ];

  const HJUL = [SJANGRE, ALDERE];
  // Gjøres tilgjengelig for vedlikeholdsskriptet (oppdater-kombinasjoner.js), så hjulene og sjekken alltid er like.
  window.BOKAUTOMATEN = { USER_AGENT, FASTE_FILTRE, SJANGRE, ALDERE };
  const KOMBOS = window.KOMBINASJONER || []; // [sjanger, alder, antall treff, bøker med omslag+beskrivelse]

  const FORMAT = {
    Hardcover: "Innbundet", Paperback: "Heftet", EBook: "E-bok",
    GraphicNovel: "Tegneserie", AudiobookFormat: "Lydbok",
  };

  // ---------- Tilstand ----------
  let naa = tilfeldig(KOMBOS);           // kombinasjonen som vises nå
  const holdt = [null, null];             // låste hjul (indeks) eller null
  let spinner = false;
  const vist = new Set();               // bøker vi allerede har vist, for variasjon
  let gjentakelse = false;
  let forrigeBok = null;                // aldri samme bok to ganger på rad              // satt når en kombinasjon er «tømt» for nye bøker

  // ---------- DOM ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const automat = $(".automat");
  const hjulEl = $$(".hjul");
  const holdKnapper = $$(".hold");
  const pilKnapper = $$(".pil");
  const spinnKnapp = $("#spinn");
  const spak = $("#spak");
  const melding = $("#melding");
  const resultat = $("#resultat");

  // ---------- Hjelpefunksjoner ----------
  function tilfeldig(liste) { return liste[Math.floor(Math.random() * liste.length)]; }
  function vent(ms) { return new Promise((r) => setTimeout(r, ms)); }
  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function hjulHoyde() {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hjul-h")) || 72;
  }
  function vendNavn(navn) { // "Nesbø, Jo" → "Jo Nesbø"
    const deler = String(navn).split(", ");
    return deler.length === 2 ? `${deler[1]} ${deler[0]}` : navn;
  }

  function symbolHTML(verdi) {
    return `<div class="symbol"><span class="emoji" aria-hidden="true">${verdi.emoji}</span><span class="tekst">${esc(verdi.navn)}</span></div>`;
  }

  // Viser [over, valgt, under] i et hjul uten animasjon.
  function tegnHjul(i, indeks) {
    const verdier = HJUL[i];
    const n = verdier.length;
    const stripe = $(".stripe", hjulEl[i]);
    stripe.style.transition = "none";
    stripe.style.transform = "translateY(0)";
    stripe.innerHTML = [verdier[(indeks - 1 + n) % n], verdier[indeks], verdier[(indeks + 1) % n]].map(symbolHTML).join("");
    hjulEl[i].setAttribute("aria-label", `${["Sjanger", "Alder"][i]}: ${verdier[indeks].navn}`);
  }

  // Snurrer et hjul fra nåværende verdi til mål-verdien.
  function snurrHjul(i, fra, til, varighet) {
    return new Promise((ferdig) => {
      const verdier = HJUL[i];
      const n = verdier.length;
      const h = hjulHoyde();
      const stripe = $(".stripe", hjulEl[i]);
      const runder = 14 + i * 5;
      const sekvens = [verdier[(fra - 1 + n) % n], verdier[fra], verdier[(fra + 1) % n]];
      for (let k = 0; k < runder; k++) sekvens.push(tilfeldig(verdier));
      sekvens.push(verdier[(til - 1 + n) % n], verdier[til], verdier[(til + 1) % n]);

      stripe.style.transition = "none";
      stripe.style.transform = "translateY(0)";
      stripe.innerHTML = sekvens.map(symbolHTML).join("");
      void stripe.offsetHeight; // tving reflow før animasjonen starter
      stripe.style.transition = `transform ${varighet}ms cubic-bezier(.15, .9, .25, 1.06)`;
      stripe.style.transform = `translateY(${-(sekvens.length - 3) * h}px)`;

      setTimeout(() => { tegnHjul(i, til); ferdig(); }, varighet + 30);
    });
  }

  // Trekk sjanger først (lik sjanse for hver sjanger som fortsatt er mulig), deretter en tilfeldig
  // gyldig kombinasjon innenfor den. Da kommer sjeldne sjangre (f.eks. Western) like ofte som store.
  // Holdte hjul er allerede låst i «valg».
  function trekkKombo(valg) {
    const sjanger = tilfeldig([...new Set(valg.map((k) => k[0]))]);
    return tilfeldig(valg.filter((k) => k[0] === sjanger));
  }

  function kandidater() {
    return KOMBOS.filter((k) => holdt.every((h, i) => h === null || k[i] === h));
  }

  function oppdaterKontroller() {
    const ingen = kandidater().length === 0;
    spinnKnapp.disabled = spak.disabled = spinner || ingen;
    holdKnapper.forEach((b) => (b.disabled = spinner));
    pilKnapper.forEach((b) => (b.disabled = spinner));
    if (!spinner && ingen) melding.textContent = "Ingen bøker her – slipp et hjul 🔓";
  }

  // ---------- API ----------
  async function api(sporring, start, limit) {
    const url = `${API}?query=${encodeURIComponent(sporring)}&start=${start}&limit=${limit}`;
    for (let forsok = 0; forsok < 4; forsok++) {
      const svar = await fetch(url, { headers: { "X-User-Agent": USER_AGENT } });
      if (svar.status === 429) { await vent(1200 * (forsok + 1)); continue; } // maks 10 samtidige
      if (!svar.ok) throw new Error(`API svarte ${svar.status}`);
      return svar.json();
    }
    throw new Error("API-et er opptatt");
  }

  const harAlt = (r) => r.image?.thumbnailUrl && r.description && r.description.trim();

  async function hentBok(kombo) {
    const [g, a] = kombo;
    const sporring = [FASTE_FILTRE, SJANGRE[g].sporring, ALDERE[a].sporring].join(" AND ");
    let totalt = kombo[2];

    for (let forsok = 0; forsok < 4; forsok++) {
      const tak = Math.min(totalt, MAKS_VINDU);
      const start = tak <= BATCH ? 1 : 1 + Math.floor(Math.random() * (tak - BATCH + 1));
      const data = await api(sporring, start, BATCH);
      if (typeof data.total === "number") totalt = data.total; // tallene kan ha endret seg siden sjekken
      const gode = (data.records || []).filter(harAlt);
      const nye = gode.filter((r) => !vist.has(r.id));
      const ikkeForrige = gode.filter((r) => r.id !== forrigeBok);
      const valgt = tilfeldig(nye.length ? nye : ikkeForrige.length ? ikkeForrige : gode);
      if (valgt) {
        vist.add(valgt.id);
        forrigeBok = valgt.id;
        // Alle bøkene i dette utvalget er vist før: si fra, så folk skjønner hvorfor de får gjentakelser.
        if (!nye.length && totalt <= BATCH) gjentakelse = true;
        return tilBok(valgt);
      }
      if (totalt === 0) break;
    }
    return null;
  }

  function tilBok(r) {
    const skapere = r.creator || [];
    let hoved = skapere.filter((c) => c.role === "aut");
    if (!hoved.length) hoved = skapere.filter((c) => c.role === "edt");
    if (!hoved.length) hoved = skapere.filter((c) => ["art", "ill"].includes(c.role));
    if (!hoved.length) hoved = skapere;
    return {
      id: r.id,
      tittel: r.nameParts?.title || r.name,
      undertittel: r.nameParts?.remainderOfTitle || "",
      forfattere: [...new Set(hoved.map((c) => vendNavn(c.name)))].slice(0, 3),
      aar: r.datePublished || "",
      sider: r.numberOfPages || "",
      forlag: r.publisher || "",
      format: FORMAT[r.bookFormat] || "",
      isbn: r.isbn || "",
      beskrivelse: r.description.trim(),
      bilde: r.image.thumbnailUrl,
      sjangre: [...new Set((r.genre || []).map((x) => x.name?.nob).filter(Boolean))].slice(0, 5),
      alder: (r.audience || []).filter((x) => x.group === "Aldersgruppe").map((x) => x.name),
    };
  }

  // ---------- Visning ----------
  function visBok(bok) {
    const fakta = [bok.aar, bok.format, bok.sider && `${bok.sider} sider`, bok.forlag, bok.isbn && `ISBN ${bok.isbn}`]
      .filter(Boolean).map(esc).join(" · ");
    const brikker = [...bok.sjangre, ...bok.alder].map((b) => `<span class="brikke">${esc(b)}</span>`).join("");
    const lagret = hylle().some((b) => b.id === bok.id);

    resultat.innerHTML = `
      <img src="${esc(bok.bilde)}" alt="Omslag: ${esc(bok.tittel)}" />
      <div>
        <h2>${esc(bok.tittel)}</h2>
        ${bok.undertittel ? `<p class="undertittel">${esc(bok.undertittel)}</p>` : ""}
        ${bok.forfattere.length ? `<p class="forfatter">${esc(bok.forfattere.join(", "))}</p>` : ""}
        <p class="fakta">${fakta}</p>
        <div class="brikker">${brikker}</div>
        <p class="beskrivelse">${esc(bok.beskrivelse)}</p>
        <div class="knapper">
          <button class="knapp" id="lagre" ${lagret ? "disabled" : ""}>${lagret ? "✓ På hylla" : "📚 Lagre på hylla"}</button>
          <button class="knapp sekundar" id="igjen">🎰 Spinn igjen</button>
        </div>
      </div>`;
    resultat.hidden = false;
    $("img", resultat).addEventListener("error", (e) => { e.target.style.visibility = "hidden"; }, { once: true });
    $("#lagre", resultat).addEventListener("click", (e) => {
      leggPaHylla(bok);
      e.target.disabled = true;
      e.target.textContent = "✓ På hylla";
    });
    $("#igjen", resultat).addEventListener("click", () => {
      automat.scrollIntoView({ behavior: "smooth", block: "center" });
      spinn();
    });
  }

  // ---------- Hylle (lagres i nettleseren) ----------
  function hylle() {
    try { return JSON.parse(localStorage.getItem(LAGRING)) || []; } catch { return []; }
  }
  function lagreHylle(liste) {
    try { localStorage.setItem(LAGRING, JSON.stringify(liste)); } catch { /* privat modus o.l. */ }
    tegnHylle(liste);
  }
  function leggPaHylla(bok) {
    const liste = hylle();
    if (!liste.some((b) => b.id === bok.id)) lagreHylle([bok, ...liste]);
  }
  function tegnHylle(liste = hylle()) {
    $("#hylle-antall").textContent = liste.length;
    $("#hylle-tom").hidden = liste.length > 0;
    $("#hylle").innerHTML = liste.map((b) => `
      <li>
        <img src="${esc(b.bilde)}" alt="${esc(b.tittel)}" title="${esc(b.tittel)}" data-id="${esc(b.id)}" />
        <button class="fjern" data-fjern="${esc(b.id)}" aria-label="Fjern ${esc(b.tittel)}">×</button>
      </li>`).join("");
  }
  $("#hylle").addEventListener("click", (e) => {
    const fjern = e.target.dataset.fjern;
    if (fjern) return lagreHylle(hylle().filter((b) => b.id !== fjern));
    const id = e.target.dataset.id;
    const bok = id && hylle().find((b) => b.id === id);
    if (bok) { visBok(bok); resultat.scrollIntoView({ behavior: "smooth", block: "start" }); }
  });

  // ---------- Spinn! ----------
  async function spinn() {
    if (spinner) return;
    const valg = kandidater();
    if (!valg.length) return oppdaterKontroller();

    spinner = true;
    oppdaterKontroller();
    automat.classList.add("spinner");
    spak.classList.remove("dratt"); void spak.offsetWidth; spak.classList.add("dratt");
    melding.textContent = "Hjulene snurrer… 🎶";

    const maal = trekkKombo(valg);
    const forrige = naa;
    naa = maal;

    gjentakelse = false;
    const bokLoftet = hentBok(maal).then((b) => ({ b }), (feil) => ({ feil }));
    const animasjoner = [0, 1].map((i) =>
      holdt[i] !== null ? Promise.resolve() : snurrHjul(i, forrige[i], maal[i], 1100 + i * 450));

    await Promise.all(animasjoner);
    melding.textContent = "Ser i bokhylla… 🔎";
    const { b, feil } = await bokLoftet;

    automat.classList.remove("spinner");
    if (feil) {
      console.error(feil);
      melding.textContent = "Automaten fikk hikke 😵 Prøv igjen om litt.";
    } else if (!b) {
      melding.textContent = "Tom skuff denne gangen – spinn igjen! 🍀";
    } else {
      const k = `${SJANGRE[maal[0]].navn} · ${ALDERE[maal[1]].navn}`;
      melding.textContent = gjentakelse
        ? `Du har sett alle bøkene i ${k} 🔁 Slipp et hjul for nye!`
        : `Gevinst! 🎉 ${k}`;
      automat.classList.add("jackpot");
      setTimeout(() => automat.classList.remove("jackpot"), 1300);
      visBok(b);
    }
    spinner = false;
    oppdaterKontroller();
  }

  // ---------- Hendelser ----------
  function settHold(i, verdi) {
    holdt[i] = verdi;
    const knapp = holdKnapper[i];
    knapp.setAttribute("aria-pressed", verdi !== null);
    knapp.textContent = verdi !== null ? "🔒 Holdt" : "Hold";
    hjulEl[i].classList.toggle("holdt", verdi !== null);
  }

  holdKnapper.forEach((knapp, i) => knapp.addEventListener("click", () => {
    settHold(i, holdt[i] === null ? naa[i] : null);
    melding.textContent = "Klar! Dra i spaken.";
    oppdaterKontroller();
  }));

  // Pilene velger en bestemt verdi på et hjul og holder den. De hopper over verdier som ikke gir
  // noen bøker sammen med de andre holdte hjulene, så man kan ikke pile seg inn i en blindvei.
  function mulig(i, verdi) {
    return KOMBOS.some((k) => k[i] === verdi && holdt.every((h, j) => j === i || h === null || k[j] === h));
  }

  function stegHjul(i, fra, til, retning) {
    const verdier = HJUL[i];
    const n = verdier.length;
    const h = hjulHoyde();
    const v = (x) => verdier[((x % n) + n) % n];
    const stripe = $(".stripe", hjulEl[i]);
    const sekvens = retning > 0 ? [v(fra - 1), v(fra), v(til), v(til + 1)] : [v(til - 1), v(til), v(fra), v(fra + 1)];
    stripe.style.transition = "none";
    stripe.style.transform = `translateY(${retning > 0 ? 0 : -h}px)`;
    stripe.innerHTML = sekvens.map(symbolHTML).join("");
    void stripe.offsetHeight;
    stripe.style.transition = "transform 180ms ease-out";
    stripe.style.transform = `translateY(${retning > 0 ? -h : 0}px)`;
    setTimeout(() => tegnHjul(i, til), 200);
  }

  pilKnapper.forEach((knapp) => knapp.addEventListener("click", () => {
    if (spinner) return;
    const i = Number(knapp.dataset.pil);
    const retning = Number(knapp.dataset.retning);
    const n = HJUL[i].length;
    const fra = naa[i];
    let til = fra;
    for (let steg = 1; steg < n; steg++) {
      const kandidat = (((fra + retning * steg) % n) + n) % n;
      if (mulig(i, kandidat)) { til = kandidat; break; }
    }
    if (til === fra) { melding.textContent = "Ingen andre valg passer med hjulene du holder 🔒"; return; }
    naa = [...naa]; naa[i] = til;
    stegHjul(i, fra, til, retning);
    settHold(i, til);
    melding.textContent = `Valgt: ${HJUL[i][til].emoji} ${HJUL[i][til].navn} – dra i spaken!`;
    oppdaterKontroller();
  }));

  spinnKnapp.addEventListener("click", spinn);
  spak.addEventListener("click", spinn);
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && e.target === document.body) { e.preventDefault(); spinn(); }
  });

  // ---------- Start ----------
  if (!naa) {
    melding.textContent = "Fant ingen kombinasjoner – mangler kombinasjoner.js?";
    spinnKnapp.disabled = spak.disabled = true;
    return;
  }
  [0, 1].forEach((i) => tegnHjul(i, naa[i]));
  tegnHylle();
  oppdaterKontroller();
})();
