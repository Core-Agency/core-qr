/* =====================================================================
   CORE — QR : encodeur ISO/IEC 18004, autonome, sans dépendance

   Mode octet (UTF-8), versions 1 à 10, aux quatre niveaux de correction
   L, M, Q et H. Soit jusqu'à 271 caractères en L, 119 en H.

   CoreQR.encoder(texte, {niveau})  -> { taille, version, masque, modules }
   CoreQR.svg(texte, options)       -> chaîne SVG
   CoreQR.versCanvas(cv, txt, opts) -> dessine dans un <canvas>
   CoreQR.capacite(niveau)          -> octets utiles maximum

   Origine : ce code vient du système de commande à table écrit par Core
   pour le Maharaja, puis repris par The Building. Il y avait été vérifié
   bit à bit contre une implémentation de référence sur 399 charges
   utiles, au seul niveau M. L'ouverture aux niveaux L, Q et H est la
   seule extension ; voir tests/verifier.js pour ce qui la contrôle.
   ===================================================================== */

(function (racine, fabrique) {
  const api = fabrique();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else racine.CoreQR = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ------------------------------------------------------------------
     TABLES DE LA NORME

     Deux nombres par (version, niveau) suffisent : le nombre de codets
     de correction PAR BLOC, et le nombre de blocs. Tout le reste — codets
     de données, découpage en deux groupes — se déduit de la géométrie du
     symbole (voir codetsBruts). On ne recopie donc que le strict
     minimum, et chaque valeur recopiée est contrôlée par le harnais de
     test contre les capacités publiées de la norme.
     ------------------------------------------------------------------ */

  //                v1  v2  v3  v4  v5  v6  v7  v8  v9  v10
  const EC_PAR_BLOC = {
    L: [null, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18],
    M: [null, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
    Q: [null, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24],
    H: [null, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28],
  };
  const NB_BLOCS = {
    L: [null, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4],
    M: [null, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5],
    Q: [null, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8],
    H: [null, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8],
  };

  /* Bits du niveau dans l'information de format. L'ordre n'est pas
     L<M<Q<H : la norme code M=00, L=01, H=10, Q=11. */
  const BITS_NIVEAU = { M: 0, L: 1, H: 2, Q: 3 };

  const VERSION_MAX = 10;
  const NIVEAUX = ["L", "M", "Q", "H"];

  /** Centres des motifs d'alignement, par version. */
  const ALIGN = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
    6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
  };

  /* ------------------------------------------------------------------
     GÉOMÉTRIE

     Le nombre total de codets d'un symbole ne se recopie pas : il se
     calcule. On part de la surface, on retire les motifs de repérage,
     les chronomètres, les motifs d'alignement et les zones réservées.
     Ce calcul est la référence contre laquelle les tables ci-dessus
     sont vérifiées.
     ------------------------------------------------------------------ */

  /** Modules disponibles pour les données, en bits, avant découpage. */
  function bitsBruts(version) {
    let n = (16 * version + 128) * version + 64;
    if (version >= 2) {
      const nbAlign = Math.floor(version / 7) + 2;
      n -= (25 * nbAlign - 10) * nbAlign - 55;
      if (version >= 7) n -= 36;
    }
    return n;
  }

  const codetsBruts = version => Math.floor(bitsBruts(version) / 8);
  /** Bits de bourrage restants après le dernier codet entier. */
  const bitsRestants = version => bitsBruts(version) % 8;

  /** Structure complète d'un symbole : blocs, longueurs, capacité. */
  function structure(version, niveau) {
    const total = codetsBruts(version);
    const ecParBloc = EC_PAR_BLOC[niveau][version];
    const nbBlocs = NB_BLOCS[niveau][version];
    const donnees = total - ecParBloc * nbBlocs;

    // Les blocs longs portent un codet de plus que les courts. La norme
    // n'autorise pas d'autre écart.
    const court = Math.floor(donnees / nbBlocs);
    const nbLongs = donnees % nbBlocs;

    return {
      version, niveau, total, donnees, ecParBloc, nbBlocs,
      g1: nbBlocs - nbLongs, d1: court,
      g2: nbLongs, d2: nbLongs ? court + 1 : 0,
    };
  }

  /** Bits d'en-tête : 4 pour le mode, 8 ou 16 pour la longueur. */
  const bitsLongueur = version => (version < 10 ? 8 : 16);
  const enTete = version => 4 + bitsLongueur(version);

  /** Octets utiles d'un symbole donné. */
  function capaciteDe(version, niveau) {
    return Math.floor((structure(version, niveau).donnees * 8 - enTete(version)) / 8);
  }

  /** Octets utiles du plus grand symbole disponible à ce niveau. */
  function capacite(niveau) {
    return capaciteDe(VERSION_MAX, verifieNiveau(niveau));
  }

  function verifieNiveau(niveau) {
    const n = String(niveau || "M").toUpperCase();
    if (!NIVEAUX.includes(n)) {
      throw new Error("Niveau de correction inconnu : " + niveau + " (attendu L, M, Q ou H).");
    }
    return n;
  }

  /* ------------------------------------------------------------------
     CORPS DE GALOIS GF(256), polynôme primitif 0x11D
     ------------------------------------------------------------------ */

  function gfMul(a, b) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((b >>> i) & 1) * a;
    }
    return z & 0xFF;
  }

  /** Coefficients du polynôme générateur de degré `degre`. */
  function rsDiviseur(degre) {
    const r = new Uint8Array(degre);
    r[degre - 1] = 1;
    let racine = 1;
    for (let i = 0; i < degre; i++) {
      for (let j = 0; j < degre; j++) {
        r[j] = gfMul(r[j], racine);
        if (j + 1 < degre) r[j] ^= r[j + 1];
      }
      racine = gfMul(racine, 0x02);
    }
    return r;
  }

  function rsReste(donnees, diviseur) {
    const r = new Uint8Array(diviseur.length);
    for (let k = 0; k < donnees.length; k++) {
      const facteur = (donnees[k] ^ r[0]) & 0xFF;
      r.copyWithin(0, 1);
      r[r.length - 1] = 0;
      for (let i = 0; i < r.length; i++) r[i] ^= gfMul(diviseur[i], facteur);
    }
    return r;
  }

  /* ------------------------------------------------------------------
     ENCODAGE DES DONNÉES
     ------------------------------------------------------------------ */

  function utf8(texte) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(texte);
    const s = unescape(encodeURIComponent(texte));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function choisitVersion(nbOctets, niveau) {
    for (let v = 1; v <= VERSION_MAX; v++) {
      if (nbOctets <= capaciteDe(v, niveau)) return v;
    }
    throw new Error(
      "Texte trop long : " + nbOctets + " octets, maximum " +
      capaciteDe(VERSION_MAX, niveau) + " au niveau " + niveau + "."
    );
  }

  /** Flux binaire : mode + longueur + données + terminaison + bourrage. */
  function construitCodets(octets, struct) {
    const bits = [];
    const pousse = (valeur, longueur) => {
      for (let i = longueur - 1; i >= 0; i--) bits.push((valeur >>> i) & 1);
    };

    pousse(0b0100, 4);                                   // mode octet
    pousse(octets.length, bitsLongueur(struct.version));
    for (let i = 0; i < octets.length; i++) pousse(octets[i], 8);

    const capaciteBits = struct.donnees * 8;
    pousse(0, Math.min(4, capaciteBits - bits.length));  // terminateur
    while (bits.length % 8 !== 0) bits.push(0);

    const cw = new Uint8Array(struct.donnees);
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      cw[i >>> 3] = b;
    }
    // Bourrage réglementaire : 0xEC / 0x11 en alternance.
    for (let i = bits.length >>> 3, alt = 0; i < cw.length; i++, alt++) {
      cw[i] = alt % 2 === 0 ? 0xEC : 0x11;
    }
    return cw;
  }

  /** Découpage en blocs, correction d'erreur, puis entrelacement. */
  function entrelace(cw, struct) {
    const blocs = [];
    const blocsEc = [];
    const diviseur = rsDiviseur(struct.ecParBloc);

    let pos = 0;
    for (let i = 0; i < struct.nbBlocs; i++) {
      const longueur = i < struct.g1 ? struct.d1 : struct.d2;
      const bloc = cw.subarray(pos, pos + longueur);
      pos += longueur;
      blocs.push(bloc);
      blocsEc.push(rsReste(bloc, diviseur));
    }

    const out = [];
    const maxDonnees = Math.max(struct.d1, struct.d2);
    for (let i = 0; i < maxDonnees; i++) {
      for (let b = 0; b < blocs.length; b++) {
        if (i < blocs[b].length) out.push(blocs[b][i]);
      }
    }
    for (let i = 0; i < struct.ecParBloc; i++) {
      for (let b = 0; b < blocsEc.length; b++) out.push(blocsEc[b][i]);
    }
    return new Uint8Array(out);
  }

  /* ------------------------------------------------------------------
     CONSTRUCTION DE LA MATRICE
     ------------------------------------------------------------------ */

  function grille(taille, valeur) {
    const g = [];
    for (let y = 0; y < taille; y++) g.push(new Array(taille).fill(valeur));
    return g;
  }

  function motifsFixes(mod, fn, version) {
    const taille = mod.length;

    const set = (x, y, sombre) => {
      if (x < 0 || y < 0 || x >= taille || y >= taille) return;
      mod[y][x] = sombre;
      fn[y][x] = true;
    };

    // Chronomètres (ligne et colonne 6)
    for (let i = 0; i < taille; i++) {
      set(6, i, i % 2 === 0);
      set(i, 6, i % 2 === 0);
    }

    // Trois motifs de repérage et leur séparateur
    [[0, 0], [taille - 7, 0], [0, taille - 7]].forEach(([ox, oy]) => {
      for (let dy = -1; dy <= 7; dy++) {
        for (let dx = -1; dx <= 7; dx++) {
          const x = ox + dx, y = oy + dy;
          if (x < 0 || y < 0 || x >= taille || y >= taille) continue;
          const d = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
          set(x, y, d !== 2 && d <= 3);
        }
      }
    });

    // Motifs d'alignement, sauf ceux qui tomberaient sur un repère
    const pos = ALIGN[version];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        const saute = (i === 0 && j === 0) ||
                      (i === 0 && j === pos.length - 1) ||
                      (i === pos.length - 1 && j === 0);
        if (saute) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            set(pos[j] + dx, pos[i] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      }
    }

    // Emplacements réservés au format, plus le module toujours sombre.
    // On saute l'indice 6 : (8,6) et (6,8) appartiennent aux chronomètres.
    for (let i = 0; i <= 8; i++) {
      if (i === 6) continue;
      set(8, i, false); set(i, 8, false);
    }
    for (let i = 0; i < 8; i++) { set(taille - 1 - i, 8, false); set(8, taille - 1 - i, false); }
    set(8, taille - 8, true);

    // Information de version (à partir de la version 7)
    if (version >= 7) {
      let reste = version;
      for (let i = 0; i < 12; i++) reste = (reste << 1) ^ ((reste >>> 11) * 0x1F25);
      const bits = (version << 12 | reste) >>> 0;
      for (let i = 0; i < 18; i++) {
        const bit = ((bits >>> i) & 1) === 1;
        const a = taille - 11 + (i % 3), b = Math.floor(i / 3);
        set(a, b, bit);
        set(b, a, bit);
      }
    }
  }

  function bitsFormat(mod, fn, niveau, masque) {
    const taille = mod.length;
    const set = (x, y, sombre) => { mod[y][x] = sombre; fn[y][x] = true; };

    const donnees = (BITS_NIVEAU[niveau] << 3) | masque;
    let reste = donnees;
    for (let i = 0; i < 10; i++) reste = (reste << 1) ^ ((reste >>> 9) * 0x537);
    const bits = ((donnees << 10 | reste) ^ 0x5412) >>> 0;
    const bit = i => ((bits >>> i) & 1) === 1;

    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));

    for (let i = 0; i < 8; i++) set(taille - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, taille - 15 + i, bit(i));
    set(8, taille - 8, true);
  }

  /** Remplissage en zigzag depuis le coin bas-droit. */
  function poseCodets(mod, fn, donnees) {
    const taille = mod.length;
    let i = 0;
    for (let droite = taille - 1; droite >= 1; droite -= 2) {
      if (droite === 6) droite = 5;                 // la colonne 6 est un chronomètre
      for (let vert = 0; vert < taille; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = droite - j;
          const versLeHaut = ((droite + 1) & 2) === 0;
          const y = versLeHaut ? taille - 1 - vert : vert;
          if (!fn[y][x] && i < donnees.length * 8) {
            mod[y][x] = ((donnees[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
            i++;
          }
        }
      }
    }
  }

  function appliqueMasque(mod, fn, masque) {
    const taille = mod.length;
    for (let y = 0; y < taille; y++) {
      for (let x = 0; x < taille; x++) {
        if (fn[y][x]) continue;
        let inverse;
        switch (masque) {
          case 0: inverse = (x + y) % 2 === 0; break;
          case 1: inverse = y % 2 === 0; break;
          case 2: inverse = x % 3 === 0; break;
          case 3: inverse = (x + y) % 3 === 0; break;
          case 4: inverse = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: inverse = (x * y) % 2 + (x * y) % 3 === 0; break;
          case 6: inverse = ((x * y) % 2 + (x * y) % 3) % 2 === 0; break;
          case 7: inverse = ((x + y) % 2 + (x * y) % 3) % 2 === 0; break;
        }
        if (inverse) mod[y][x] = !mod[y][x];
      }
    }
  }

  /** Les quatre règles de pénalité : on garde le masque le moins pénalisé. */
  function penalite(mod) {
    const taille = mod.length;
    let score = 0;

    // Règle 1 — séries de 5 modules identiques ou plus
    for (let y = 0; y < taille; y++) {
      let serie = 1;
      for (let x = 1; x < taille; x++) {
        if (mod[y][x] === mod[y][x - 1]) { serie++; if (serie === 5) score += 3; else if (serie > 5) score++; }
        else serie = 1;
      }
    }
    for (let x = 0; x < taille; x++) {
      let serie = 1;
      for (let y = 1; y < taille; y++) {
        if (mod[y][x] === mod[y - 1][x]) { serie++; if (serie === 5) score += 3; else if (serie > 5) score++; }
        else serie = 1;
      }
    }

    // Règle 2 — blocs 2×2 de même couleur
    for (let y = 0; y < taille - 1; y++) {
      for (let x = 0; x < taille - 1; x++) {
        const c = mod[y][x];
        if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) score += 3;
      }
    }

    // Règle 3 — motif 1:1:3:1:1 bordé de 4 modules clairs. On fait glisser
    // une fenêtre de 11 modules et on cherche les deux silhouettes.
    for (let a = 0; a < taille; a++) {
      let ligne = 0, colonne = 0;
      for (let b = 0; b < taille; b++) {
        ligne = ((ligne << 1) & 0x7FF) | (mod[a][b] ? 1 : 0);
        colonne = ((colonne << 1) & 0x7FF) | (mod[b][a] ? 1 : 0);
        if (b >= 10) {
          if (ligne === 0x5D0 || ligne === 0x05D) score += 40;
          if (colonne === 0x5D0 || colonne === 0x05D) score += 40;
        }
      }
    }

    // Règle 4 — déséquilibre entre modules sombres et clairs
    let sombres = 0;
    for (let y = 0; y < taille; y++) for (let x = 0; x < taille; x++) if (mod[y][x]) sombres++;
    const k = Math.abs(Math.ceil((sombres * 100 / (taille * taille)) / 5) - 10);
    score += k * 10;

    return score;
  }

  /* ------------------------------------------------------------------
     API PUBLIQUE
     ------------------------------------------------------------------ */

  function encoder(texte, options) {
    const o = options || {};
    const niveau = verifieNiveau(o.niveau);
    const octets = utf8(String(texte));
    const version = o.version || choisitVersion(octets.length, niveau);
    const struct = structure(version, niveau);
    const taille = version * 4 + 17;

    const donnees = entrelace(construitCodets(octets, struct), struct);

    let meilleur = null;
    for (let masque = 0; masque < 8; masque++) {
      const mod = grille(taille, false);
      const fn = grille(taille, false);
      motifsFixes(mod, fn, version);
      poseCodets(mod, fn, donnees);
      bitsFormat(mod, fn, niveau, masque);
      appliqueMasque(mod, fn, masque);
      const p = penalite(mod);
      if (!meilleur || p < meilleur.p) meilleur = { p, mod, masque };
    }

    return {
      taille, version, niveau,
      masque: meilleur.masque,
      modules: meilleur.mod,
      octets: octets.length,
      capacite: capaciteDe(version, niveau),
      bitsRestants: bitsRestants(version),
    };
  }

  const DEFAUTS = { marge: 4, sombre: "#0E0E12", clair: "#FFFFFF", echelle: 1 };

  function svg(texte, options) {
    const o = Object.assign({}, DEFAUTS, options || {});
    const m = o.matrice || encoder(texte, o);
    const cote = m.taille + o.marge * 2;

    // Un seul <path> plutôt qu'un <rect> par module : sur un symbole de
    // version 10, cela fait un fichier six fois plus léger, et les
    // traceurs d'imprimante ne laissent pas de filet blanc entre les
    // modules adjacents.
    let trace = "";
    for (let y = 0; y < m.taille; y++) {
      for (let x = 0; x < m.taille; x++) {
        if (m.modules[y][x] && !estCache(m, o, x, y)) {
          trace += "M" + (x + o.marge) + " " + (y + o.marge) + "h1v1h-1z";
        }
      }
    }

    const dim = cote * o.echelle;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + cote + ' ' + cote + '" ' +
      'width="' + dim + '" height="' + dim + '" shape-rendering="crispEdges">' +
      (o.clair === "none" ? "" : '<rect width="' + cote + '" height="' + cote + '" fill="' + o.clair + '"/>') +
      '<path fill="' + o.sombre + '" d="' + trace + '"/></svg>';
  }

  /** Modules effacés au centre pour loger une pastille ou un logo. */
  function estCache(m, o, x, y) {
    if (!o.reserve) return false;
    const r = zoneReservee(m.taille, o.reserve);
    return x >= r.x && x < r.x + r.cote && y >= r.y && y < r.y + r.cote;
  }

  /**
   * Carré central réservé, exprimé en modules. `part` est la fraction du
   * côté occupée (0,2 = 20 % du côté, donc 4 % de la surface).
   */
  function zoneReservee(taille, part) {
    let cote = Math.round(taille * part);
    // Un côté de même parité que le symbole garde la réserve centrée
    // exactement : sans cela elle déborde d'un module d'un côté.
    if ((taille - cote) % 2 !== 0) cote++;
    const debut = (taille - cote) / 2;
    return { x: debut, y: debut, cote };
  }

  /**
   * Ce qu'une réserve centrale coûte, comparé à ce que le niveau de
   * correction sait reconstruire.
   *
   * Le calcul ne se fait pas en modules mais en CODETS, et c'est tout le
   * sujet. Reed-Solomon corrige des octets entiers : un codet touché par
   * un seul module effacé est un codet perdu, au même prix qu'un codet
   * effacé en entier. Or les codets sont posés en zigzag par colonnes de
   * deux modules de large, huit bits à la suite — soit un pavé de 2 × 4.
   * Une tache carrée de côté `s` recouvre donc de l'ordre de
   * (s/2 + 1) × (s/4 + 1) codets, le « + 1 » venant de ce que la tache ne
   * s'aligne pas sur les pavés.
   *
   * Compter en bits, comme on est tenté de le faire, surestime largement
   * ce qui passe : au niveau L une réserve de 20 % semble tenir, alors
   * qu'elle détruit une fois et demie le budget de correction.
   *
   * L'entrelacement répartit ces codets à peu près également entre les
   * blocs, ce qui autorise à raisonner sur le total plutôt que bloc par
   * bloc. Le décodeur ignore où est la tache : il voit des erreurs, pas
   * des effacements, et paie donc deux codets de correction par codet
   * faux.
   */
  function budgetReserve(version, niveau, part) {
    const taille = version * 4 + 17;
    const r = zoneReservee(taille, part);
    const struct = structure(version, niveau);

    const detruits = (Math.ceil(r.cote / 2) + 1) * (Math.ceil(r.cote / 4) + 1);
    const corrigibles = struct.nbBlocs * Math.floor(struct.ecParBloc / 2);
    const ratio = detruits / corrigibles;

    return {
      cote: r.cote,
      codetsDetruits: detruits,
      codetsCorrigibles: corrigibles,
      ratio,
      // On s'arrête aux deux tiers du budget théorique : un autocollant
      // se salit, se raye et se lit de travers, et ces défauts-là se
      // cumulent avec la réserve.
      tenable: ratio <= 0.66,
    };
  }

  function versCanvas(canvas, texte, options) {
    const o = Object.assign({}, DEFAUTS, { module: 8 }, options || {});
    const m = o.matrice || encoder(texte, o);
    const dim = (m.taille + o.marge * 2) * o.module;
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = o.clair === "none" ? "#FFFFFF" : o.clair;
    ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = o.sombre;
    for (let y = 0; y < m.taille; y++) {
      for (let x = 0; x < m.taille; x++) {
        if (m.modules[y][x] && !estCache(m, o, x, y)) {
          ctx.fillRect((x + o.marge) * o.module, (y + o.marge) * o.module, o.module, o.module);
        }
      }
    }
    return canvas;
  }

  return {
    encoder, svg, versCanvas,
    capacite, capaciteDe, structure, codetsBruts, bitsRestants,
    zoneReservee, budgetReserve,
    VERSION_MAX, NIVEAUX,
  };
});
