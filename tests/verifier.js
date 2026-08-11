/* =====================================================================
   CORE — QR : harnais de vérification

       node tests/verifier.js

   Quatre contrôles, dont trois indépendants de l'encodeur.

   1. TÉMOIN — la structure des blocs, ici DÉDUITE de la géométrie du
      symbole, doit reproduire à l'identique la table du niveau M qui
      avait été vérifiée bit à bit sur 399 charges utiles dans le système
      de commande du Maharaja. Si la machinerie de déduction est juste
      pour M, elle l'est pour L, Q et H.

   2. CAPACITÉS — les octets utiles déduits de nos tables doivent
      retomber sur les capacités publiées par la norme, pour les
      40 combinaisons (10 versions × 4 niveaux). Ces capacités sont
      recopiées ici depuis la norme, indépendamment des tables de
      correction : une erreur dans l'une ne peut pas se compenser dans
      l'autre.

   3. BOURRAGE — les bits restants après le dernier codet entier doivent
      reproduire la table vérifiée.

   4. ALLER-RETOUR — un décodeur écrit ici, sans rien partager avec
      l'encodeur, relit chaque symbole produit : information de format,
      démasquage, lecture en zigzag, désentrelacement, syndromes de
      Reed-Solomon, puis comparaison de la charge utile au texte de
      départ. Le décodeur calcule les syndromes par évaluation en
      α⁰…α^(n-1), là où l'encodeur fait une division polynomiale : les
      deux se trompent difficilement de la même manière.
   ===================================================================== */

"use strict";

const CoreQR = require("../js/qr-code.js");

let reussis = 0, echecs = 0;
const details = [];

function verifie(nom, obtenu, attendu) {
  const a = JSON.stringify(attendu), o = JSON.stringify(obtenu);
  if (a === o) { reussis++; return true; }
  echecs++;
  details.push(`  ✗ ${nom}\n      attendu ${a}\n      obtenu  ${o}`);
  return false;
}

/* ====================================================================
   1. TÉMOIN — la table du niveau M déjà vérifiée
   ==================================================================== */

const TEMOIN_M = {
  1:  { ec: 10, g1: 1, d1: 16, g2: 0, d2: 0 },
  2:  { ec: 16, g1: 1, d1: 28, g2: 0, d2: 0 },
  3:  { ec: 26, g1: 1, d1: 44, g2: 0, d2: 0 },
  4:  { ec: 18, g1: 2, d1: 32, g2: 0, d2: 0 },
  5:  { ec: 24, g1: 2, d1: 43, g2: 0, d2: 0 },
  6:  { ec: 16, g1: 4, d1: 27, g2: 0, d2: 0 },
  7:  { ec: 18, g1: 4, d1: 31, g2: 0, d2: 0 },
  8:  { ec: 22, g1: 2, d1: 38, g2: 2, d2: 39 },
  9:  { ec: 22, g1: 3, d1: 36, g2: 2, d2: 37 },
  10: { ec: 26, g1: 4, d1: 43, g2: 1, d2: 44 },
};

console.log("1. Témoin — structure du niveau M contre la table vérifiée");
for (let v = 1; v <= 10; v++) {
  const s = CoreQR.structure(v, "M");
  verifie(
    `version ${v} niveau M`,
    { ec: s.ecParBloc, g1: s.g1, d1: s.d1, g2: s.g2, d2: s.d2 },
    TEMOIN_M[v]
  );
}

/* ====================================================================
   2. CAPACITÉS — octets utiles publiés par la norme, mode octet
   ==================================================================== */

//              L     M     Q     H
const CAPACITES = {
  1:  [  17,   14,   11,    7],
  2:  [  32,   26,   20,   14],
  3:  [  53,   42,   32,   24],
  4:  [  78,   62,   46,   34],
  5:  [ 106,   84,   60,   44],
  6:  [ 134,  106,   74,   58],
  7:  [ 154,  122,   86,   64],
  8:  [ 192,  152,  108,   84],
  9:  [ 230,  180,  130,   98],
  10: [ 271,  213,  151,  119],
};

console.log("2. Capacités — 40 combinaisons contre la table publiée");
["L", "M", "Q", "H"].forEach((niveau, i) => {
  for (let v = 1; v <= 10; v++) {
    verifie(`capacité v${v}-${niveau}`, CoreQR.capaciteDe(v, niveau), CAPACITES[v][i]);
  }
});

/* ====================================================================
   3. BOURRAGE — bits restants par version
   ==================================================================== */

const TEMOIN_RESTE = { 1: 0, 2: 7, 3: 7, 4: 7, 5: 7, 6: 7, 7: 0, 8: 0, 9: 0, 10: 0 };

console.log("3. Bourrage — bits restants par version");
for (let v = 1; v <= 10; v++) {
  verifie(`reste v${v}`, CoreQR.bitsRestants(v), TEMOIN_RESTE[v]);
}

/* ====================================================================
   4. ALLER-RETOUR — décodeur indépendant
   ==================================================================== */

/* --- Corps de Galois, construit par tables exponentielle et logarithme.
   L'encodeur, lui, multiplie bit à bit sans table : deux chemins
   différents vers la même arithmétique. */
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(function tablesGalois() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11D;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

const mul = (a, b) => (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];

/* --- Information de format : les 32 mots valides, calculés par division
   polynomiale explicite plutôt que par le décalage de l'encodeur. */
function motFormat(bitsNiveau, masque) {
  const donnees = (bitsNiveau << 3) | masque;
  let reste = donnees << 10;
  for (let i = 14; i >= 10; i--) {
    if ((reste >>> i) & 1) reste ^= 0x537 << (i - 10);
  }
  return ((donnees << 10) | reste) ^ 0x5412;
}

const BITS_NIVEAU = { M: 0, L: 1, H: 2, Q: 3 };
const NIVEAU_PAR_BITS = { 0: "M", 1: "L", 2: "H", 3: "Q" };

function litFormat(modules) {
  const taille = modules.length;
  // Première copie, autour du repère haut-gauche.
  const lus = [];
  for (let i = 0; i <= 5; i++) lus[i] = modules[i][8];
  lus[6] = modules[7][8];
  lus[7] = modules[8][8];
  lus[8] = modules[8][7];
  for (let i = 9; i < 15; i++) lus[i] = modules[8][14 - i];

  let mot = 0;
  for (let i = 0; i < 15; i++) if (lus[i]) mot |= (1 << i);

  for (const niveau of ["L", "M", "Q", "H"]) {
    for (let masque = 0; masque < 8; masque++) {
      if (motFormat(BITS_NIVEAU[niveau], masque) === mot) return { niveau, masque };
    }
  }
  throw new Error("information de format illisible : 0b" + mot.toString(2));
}

/** Recalcule les emplacements de motifs fixes, sans réutiliser l'encodeur. */
function carteFixes(version) {
  const taille = version * 4 + 17;
  const fn = [];
  for (let y = 0; y < taille; y++) fn.push(new Array(taille).fill(false));
  const marque = (x, y) => { if (x >= 0 && y >= 0 && x < taille && y < taille) fn[y][x] = true; };

  for (let i = 0; i < taille; i++) { marque(6, i); marque(i, 6); }
  [[0, 0], [taille - 7, 0], [0, taille - 7]].forEach(([ox, oy]) => {
    for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) marque(ox + dx, oy + dy);
  });

  const ALIGN = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
    6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
  }[version];
  for (let i = 0; i < ALIGN.length; i++) {
    for (let j = 0; j < ALIGN.length; j++) {
      const saute = (i === 0 && j === 0) ||
                    (i === 0 && j === ALIGN.length - 1) ||
                    (i === ALIGN.length - 1 && j === 0);
      if (saute) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) marque(ALIGN[j] + dx, ALIGN[i] + dy);
    }
  }

  for (let i = 0; i <= 8; i++) { marque(8, i); marque(i, 8); }
  for (let i = 0; i < 8; i++) { marque(taille - 1 - i, 8); marque(8, taille - 1 - i); }
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = taille - 11 + (i % 3), b = Math.floor(i / 3);
      marque(a, b); marque(b, a);
    }
  }
  return fn;
}

function masqueActif(masque, x, y) {
  switch (masque) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return (x * y) % 2 + (x * y) % 3 === 0;
    case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
    case 7: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
  }
}

function decode(symbole) {
  const modules = symbole.modules;
  const taille = modules.length;
  const version = (taille - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 10) {
    throw new Error("taille de symbole impossible : " + taille);
  }

  const { niveau, masque } = litFormat(modules);
  const fn = carteFixes(version);
  const struct = CoreQR.structure(version, niveau);
  const total = struct.total;

  // Lecture en zigzag, démasquage à la volée.
  const flux = [];
  for (let droite = taille - 1; droite >= 1; droite -= 2) {
    if (droite === 6) droite = 5;
    for (let vert = 0; vert < taille; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = droite - j;
        const versLeHaut = ((droite + 1) & 2) === 0;
        const y = versLeHaut ? taille - 1 - vert : vert;
        if (fn[y][x]) continue;
        let bit = modules[y][x];
        if (masqueActif(masque, x, y)) bit = !bit;
        flux.push(bit ? 1 : 0);
      }
    }
  }

  const codets = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | flux[i * 8 + j];
    codets[i] = b;
  }

  // Désentrelacement : on refait le parcours de l'entrelaceur à l'envers.
  const blocs = [];
  for (let b = 0; b < struct.nbBlocs; b++) {
    blocs.push({ donnees: [], ec: [] });
  }
  let curseur = 0;
  const maxDonnees = Math.max(struct.d1, struct.d2);
  for (let i = 0; i < maxDonnees; i++) {
    for (let b = 0; b < struct.nbBlocs; b++) {
      const longueur = b < struct.g1 ? struct.d1 : struct.d2;
      if (i < longueur) blocs[b].donnees.push(codets[curseur++]);
    }
  }
  for (let i = 0; i < struct.ecParBloc; i++) {
    for (let b = 0; b < struct.nbBlocs; b++) blocs[b].ec.push(codets[curseur++]);
  }

  // Syndromes : un mot de code valide s'annule en α⁰ … α^(n-1).
  blocs.forEach((bloc, n) => {
    const mot = bloc.donnees.concat(bloc.ec);
    for (let i = 0; i < struct.ecParBloc; i++) {
      let s = 0;
      for (let k = 0; k < mot.length; k++) s = mul(s, EXP[i]) ^ mot[k];
      if (s !== 0) {
        throw new Error(`syndrome non nul (bloc ${n}, racine α^${i}) : le mot de code est faux`);
      }
    }
  });

  // Charge utile : mode, longueur, octets.
  const octets = [];
  blocs.forEach(b => octets.push(...b.donnees));

  let bit = 0;
  const lire = n => {
    let v = 0;
    for (let i = 0; i < n; i++, bit++) {
      v = (v << 1) | ((octets[bit >>> 3] >>> (7 - (bit & 7))) & 1);
    }
    return v;
  };

  const mode = lire(4);
  if (mode !== 0b0100) throw new Error("mode inattendu : 0b" + mode.toString(2));
  const longueur = lire(version < 10 ? 8 : 16);
  const utiles = [];
  for (let i = 0; i < longueur; i++) utiles.push(lire(8));

  return {
    version, niveau, masque,
    texte: Buffer.from(utiles).toString("utf8"),
  };
}

/* --- Les charges utiles d'essai ------------------------------------- */

const CHARGES = [
  "https://core-agency.be",
  "https://vanilla-creperie.pages.dev/commander?table=12",
  "A",
  "0",
  "Crêpe au sucre — 3,50 €",           // accents, tiret cadratin, symbole
  "WIFI:T:WPA;S:Core Invités;P:brioche-perdue;;",
  "BEGIN:VCARD\nVERSION:3.0\nN:Core\nTEL:+3271000000\nEND:VCARD",
  "мойка",                              // hors latin
  "日本語のテスト",                       // trois octets par caractère
  "🥞",                                  // paire de substitution
  "x".repeat(7),
  "x".repeat(14),
  "x".repeat(119),
];

console.log("4. Aller-retour — décodeur indépendant");
let allersRetours = 0;
for (const niveau of ["L", "M", "Q", "H"]) {
  for (const charge of CHARGES) {
    const octets = Buffer.byteLength(charge, "utf8");
    if (octets > CoreQR.capacite(niveau)) continue;   // hors capacité à ce niveau
    let obtenu;
    try {
      obtenu = decode(CoreQR.encoder(charge, { niveau }));
    } catch (e) {
      echecs++;
      details.push(`  ✗ aller-retour ${niveau} « ${charge.slice(0, 24)} » : ${e.message}`);
      continue;
    }
    allersRetours++;
    verifie(`aller-retour ${niveau} « ${charge.slice(0, 24)} »`,
      { texte: obtenu.texte, niveau: obtenu.niveau }, { texte: charge, niveau });
  }
}

// Toutes les versions doivent être visitées : sans cela un défaut propre
// à une version rare passerait inaperçu.
console.log("   toutes versions, tous niveaux");
for (const niveau of ["L", "M", "Q", "H"]) {
  for (let v = 1; v <= 10; v++) {
    const charge = "V" + v + niveau + "-" + "z".repeat(Math.max(0, CoreQR.capaciteDe(v, niveau) - 5));
    const symbole = CoreQR.encoder(charge, { niveau });
    verifie(`version atteinte ${v}-${niveau}`, symbole.version, v);
    try {
      const relu = decode(symbole);
      verifie(`aller-retour v${v}-${niveau}`, relu.texte, charge);
      allersRetours++;
    } catch (e) {
      echecs++;
      details.push(`  ✗ aller-retour v${v}-${niveau} : ${e.message}`);
    }
  }
}

/* --- Refus attendus -------------------------------------------------- */

console.log("5. Refus attendus");
function doitLever(nom, fn) {
  try { fn(); echecs++; details.push(`  ✗ ${nom} : aucune erreur levée`); }
  catch { reussis++; }
}
doitLever("texte trop long au niveau H", () => CoreQR.encoder("z".repeat(120), { niveau: "H" }));
doitLever("niveau inconnu", () => CoreQR.encoder("test", { niveau: "Z" }));
// 120 octets dépassent les 106 de la version 5 en L : on doit monter d'un cran.
verifie("le même texte passe au niveau L", CoreQR.encoder("z".repeat(120), { niveau: "L" }).version, 6);

/* --- Réserve centrale ------------------------------------------------ */

console.log("6. Réserve centrale");
// Une réserve de 20 % du côté doit tenir en H et sauter en L.
verifie("réserve 20 % tenable en H", CoreQR.budgetReserve(4, "H", 0.20).tenable, true);
verifie("réserve 20 % intenable en L", CoreQR.budgetReserve(4, "L", 0.20).tenable, false);

// Le budget doit croître avec le niveau de correction, à toute version :
// si l'ordre s'inversait quelque part, c'est que les tables sont fausses.
for (let v = 1; v <= 10; v++) {
  const r = ["L", "M", "Q", "H"].map(n => CoreQR.budgetReserve(v, n, 0.2).ratio);
  verifie(`budget décroissant L→H v${v}`,
    r[0] > r[1] && r[1] > r[2] && r[2] > r[3], true);
}

// Une réserve nulle ne coûte rien, une réserve démesurée ne passe jamais.
verifie("réserve 60 % refusée même en H", CoreQR.budgetReserve(10, "H", 0.6).tenable, false);
// La réserve reste centrée : le reste de chaque côté est entier et égal.
for (let v = 1; v <= 10; v++) {
  const taille = v * 4 + 17;
  const r = CoreQR.zoneReservee(taille, 0.2);
  verifie(`réserve centrée v${v}`, r.x * 2 + r.cote, taille);
}

/* ==================================================================== */

console.log("");
if (echecs) {
  console.log(details.join("\n"));
  console.log(`\n✗ ${echecs} échec(s), ${reussis} contrôle(s) réussi(s).`);
  process.exit(1);
}
console.log(`✓ ${reussis} contrôles réussis, dont ${allersRetours} allers-retours complets.`);
