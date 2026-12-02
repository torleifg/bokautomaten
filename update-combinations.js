(async () => {
  const B = window.BOKAUTOMATEN;
  if (!B) { console.error("Fant ikke Bokautomaten – kjør skriptet på den publiserte siden."); return; }
  const { USER_AGENT, FASTE_FILTRE, SJANGRE, ALDERE } = B;
  const H = { headers: { "X-User-Agent": USER_AGENT } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const api = async (query, start, limit) => {
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`https://bibliografisk.bs.no/v1/publications?start=${start}&limit=${limit}&query=${encodeURIComponent(query)}`, H);
      if (r.status === 429) { await sleep(1500 * (i + 1)); continue; }
      if (!r.ok) throw new Error(r.status + " " + query);
      return r.json();
    }
    throw new Error("429 " + query);
  };
  const pool = async (tasks, n = 3) => { // maks 3 samtidige kall – API-et tåler 10 totalt
    const res = []; let i = 0;
    await Promise.all(Array.from({ length: n }, async () => { while (i < tasks.length) { const k = i++; res[k] = await tasks[k](); } }));
    return res;
  };
  const MIN_BOKER = 20;
  const ok = (r) => r.image?.thumbnailUrl && r.description?.trim();

  const EKSAKT_GRENSE = 500;
  const UTVALG = 100;
  const MAKS_VINDU = 10000;
  let eksakte = 0;

  const oppgaver = [];
  SJANGRE.forEach((g, gi) => ALDERE.forEach((a, ai) => oppgaver.push(async () => {
    const q = [FASTE_FILTRE, g.sporring, a.sporring].join(" AND ");
    const forste = await api(q, 1, UTVALG);
    const total = forste.total;
    let anslag;
    if (total <= UTVALG) {
      anslag = forste.records.filter(ok).length; eksakte++;
    } else if (total <= EKSAKT_GRENSE) {
      const alle = await api(q, 1, EKSAKT_GRENSE);
      anslag = alle.records.filter(ok).length; eksakte++;
    } else {
      const tak = Math.min(total, MAKS_VINDU);
      const start = 1 + Math.floor(Math.random() * (tak - UTVALG + 1));
      const utvalg = await api(q, start, UTVALG);
      anslag = Math.round((utvalg.records.filter(ok).length / Math.max(utvalg.records.length, 1)) * total);
    }
    return { k: [gi, ai, total, anslag], anslag };
  })));

  let ferdig = 0;
  const svar = await pool(oppgaver.map((f) => async () => {
    const x = await f();
    if (++ferdig % 50 === 0) console.log(`${ferdig}/${oppgaver.length}`);
    return x;
  }));
  const rader = svar.filter((s) => s.anslag >= MIN_BOKER).map((s) => s.k);

  const nokkel = (k) => k.slice(0, 2).join("|");
  const navn = (k) => `${SJANGRE[k[0]].navn} · ${ALDERE[k[1]].navn}`;
  const gammel = window.KOMBINASJONER || [];
  const gSet = new Set(gammel.map(nokkel)), nSet = new Set(rader.map(nokkel));
  const nye = rader.filter((k) => !gSet.has(nokkel(k)));
  const borte = gammel.filter((k) => !nSet.has(nokkel(k)));
  console.log(`✅ ${rader.length} gyldige kombinasjoner med minst ${MIN_BOKER} bøker (før: ${gammel.length}). ${eksakte} av ${svar.length} kombinasjoner er talt eksakt.`);
  if (nye.length) { console.log("➕ Nye:"); nye.forEach((k) => console.log("   " + navn(k))); }
  if (borte.length) { console.log("➖ Borte:"); borte.forEach((k) => console.log("   " + navn(k))); }
  if (borte.length > gammel.length / 4) console.warn("⚠️ Mange kombinasjoner forsvant – sjekk om API-et har endret sjanger- eller aldersnavn før du bytter fil.");

  const dato = new Date().toLocaleDateString("nb-NO", { month: "long", year: "numeric" });
  const js = `// Generert fra kombinasjonssjekken (${dato}), med fast filter: ${FASTE_FILTRE}.\n// Hver rad: [sjanger-indeks, alder-indeks, antall treff, bøker med omslag+beskrivelse (eksakt ≤ 500 treff, ellers anslag)]\n// Kun kombinasjoner med minst ${MIN_BOKER} bøker som har omslag og beskrivelse.\nwindow.KOMBINASJONER = [\n${rader.map((r) => "  " + JSON.stringify(r)).join(",\n")}\n];\n`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([js], { type: "text/javascript" }));
  a.download = "kombinasjoner.js";
  a.click();
})();
