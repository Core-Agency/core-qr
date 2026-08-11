/* =====================================================================
   CORE — QR : l'atelier

   Assemble la charge utile, surveille ce qui rend un code illisible,
   compose le SVG et la planche d'autocollants. Le moteur est dans
   js/qr-code.js et ne connaît rien de cette page.
   ===================================================================== */

(function () {
  "use strict";

  const $ = s => document.querySelector(s);
  const $$ = s => Array.prototype.slice.call(document.querySelectorAll(s));

  /* ------------------------------------------------------------------
     ÉTAT
     ------------------------------------------------------------------ */

  const etat = {
    onglet: "lien",
    imageReserve: null,   // data-URI de l'image importée
    dernier: null,        // dernier symbole encodé avec succès
  };

  /* ------------------------------------------------------------------
     ONGLETS
     ------------------------------------------------------------------ */

  $$(".onglet").forEach(bouton => {
    bouton.addEventListener("click", () => {
      const cible = bouton.id.replace("ong-", "");
      etat.onglet = cible;
      $$(".onglet").forEach(b => {
        const actif = b === bouton;
        b.setAttribute("aria-selected", String(actif));
        $("#pan-" + b.id.replace("ong-", "")).hidden = !actif;
      });
      redessine();
    });
  });

  /* ------------------------------------------------------------------
     CHARGE UTILE

     Chaque type suit une convention d'écriture reconnue par les
     téléphones. Les caractères réservés doivent être échappés, sinon un
     mot de passe contenant un point-virgule casse la trame.
     ------------------------------------------------------------------ */

  const echappeWifi = s => String(s).replace(/([\\;,":])/g, "\\$1");

  function chargeUtile() {
    if (etat.onglet === "lien") {
      return $("#lienUrl").value.trim();
    }

    if (etat.onglet === "wifi") {
      const type = $("#wifiType").value;
      const morceaux = ["WIFI:T:" + type, "S:" + echappeWifi($("#wifiNom").value)];
      if (type !== "nopass") morceaux.push("P:" + echappeWifi($("#wifiMdp").value));
      if ($("#wifiCache").value === "true") morceaux.push("H:true");
      return morceaux.join(";") + ";;";
    }

    if (etat.onglet === "contact") {
      // vCard 3.0 : le format que lisent aussi bien Android qu'iOS.
      const nom = $("#vcNom").value.trim();
      const prenom = $("#vcPrenom").value.trim();
      const lignes = ["BEGIN:VCARD", "VERSION:3.0"];
      lignes.push("N:" + nom + ";" + prenom + ";;;");
      const complet = (prenom + " " + nom).trim();
      if (complet) lignes.push("FN:" + complet);
      const ajoute = (cle, valeur) => { if (valeur.trim()) lignes.push(cle + ":" + valeur.trim()); };
      ajoute("ORG", $("#vcSociete").value);
      ajoute("TEL;TYPE=CELL", $("#vcTel").value);
      ajoute("EMAIL", $("#vcMail").value);
      ajoute("URL", $("#vcSite").value);
      lignes.push("END:VCARD");
      return lignes.join("\n");
    }

    return $("#texteLibre").value;
  }

  const niveauChoisi = () => $('input[name="niveau"]:checked').value;

  /* ------------------------------------------------------------------
     CONTRASTE

     Un lecteur cherche du sombre sur du clair. Deux choses le mettent en
     échec : un écart de luminance trop faible, et l'inversion — des
     modules clairs sur fond sombre. Beaucoup de lecteurs savent lire un
     code inversé, mais pas tous, et jamais de façon garantie.
     ------------------------------------------------------------------ */

  function versRvb(hex) {
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) return null;
    let c = m[1];
    if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    return [
      parseInt(c.slice(0, 2), 16),
      parseInt(c.slice(2, 4), 16),
      parseInt(c.slice(4, 6), 16),
    ];
  }

  /** Luminance relative, définition WCAG 2.x. */
  function luminance(rvb) {
    const [r, v, b] = rvb.map(n => {
      const x = n / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * v + 0.0722 * b;
  }

  function rapportContraste(a, b) {
    const la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  function jugeContraste(sombre, clair) {
    const rs = versRvb(sombre), rc = versRvb(clair);
    if (!rs || !rc) return { classe: "faux", texte: "Couleur mal écrite : attendu un code hexadécimal, par exemple #6355E0." };

    const rapport = rapportContraste(rs, rc);
    const arrondi = rapport.toFixed(1).replace(".", ",");

    if (luminance(rs) > luminance(rc)) {
      return {
        classe: "faux",
        texte: "<strong>Code inversé.</strong> Les modules sont plus clairs que le fond. " +
               "Certains lecteurs s'en accommodent, beaucoup non. Échangez les deux couleurs.",
      };
    }
    if (rapport < 4) {
      return {
        classe: "faux",
        texte: "<strong>Contraste de " + arrondi + ":1 — insuffisant.</strong> " +
               "Sous 4:1, un lecteur ne distingue plus les modules de façon fiable, " +
               "surtout à l'impression où les encres bavent.",
      };
    }
    if (rapport < 7) {
      return {
        classe: "tiede",
        texte: "<strong>Contraste de " + arrondi + ":1 — limite.</strong> " +
               "Cela passera à l'écran. Faites un essai imprimé avant de lancer la série.",
      };
    }
    return {
      classe: "vrai",
      texte: "Contraste de <strong>" + arrondi + ":1</strong> — franc. Le code se lira.",
    };
  }

  /* ------------------------------------------------------------------
     COMPOSITION DU SVG
     ------------------------------------------------------------------ */

  function optionsRendu() {
    const transparent = $("#fondTransparent").value === "oui";
    const part = reserveActive() ? Number($("#reservePart").value) / 100 : 0;
    return {
      niveau: niveauChoisi(),
      marge: Math.max(0, Math.min(10, Number($("#marge").value) || 0)),
      sombre: $("#sombreHex").value.trim(),
      clair: transparent ? "none" : $("#claireHex").value.trim(),
      reserve: part || null,
    };
  }

  const reserveActive = () => $("#reserveType").value !== "aucune";

  /**
   * Le moteur efface les modules du centre ; c'est ici qu'on pose ce qui
   * vient à leur place. La pastille est peinte, pas simplement laissée
   * vide : sur un fond transparent, un trou reste un trou.
   */
  function composeSvg(symbole, options) {
    let svg = CoreQR.svg(null, Object.assign({ matrice: symbole }, options));
    if (!options.reserve) return svg;

    const zone = CoreQR.zoneReservee(symbole.taille, options.reserve);
    const x = zone.x + options.marge;
    const y = zone.y + options.marge;
    const fond = options.clair === "none" ? "#FFFFFF" : options.clair;

    let pose = '<rect x="' + x + '" y="' + y + '" width="' + zone.cote + '" height="' + zone.cote +
               '" rx="' + (zone.cote * 0.16).toFixed(2) + '" fill="' + fond + '"/>';

    if ($("#reserveType").value === "image" && etat.imageReserve) {
      // Un module de retrait de chaque côté : l'image ne doit pas venir
      // lécher les modules encore actifs.
      const marge = 1;
      pose += '<image href="' + etat.imageReserve + '" x="' + (x + marge) + '" y="' + (y + marge) +
              '" width="' + (zone.cote - marge * 2) + '" height="' + (zone.cote - marge * 2) +
              '" preserveAspectRatio="xMidYMid meet"/>';
    }

    // Remplacement par fonction : une image en data-URI peut contenir des
    // séquences que `String.replace` interpréterait comme des références
    // de capture, et la balise disparaîtrait sans la moindre erreur.
    return svg.replace("</svg>", () => pose + "</svg>");
  }

  /* ------------------------------------------------------------------
     RENDU
     ------------------------------------------------------------------ */

  function redessine() {
    majVisibiliteReserve();

    const texte = chargeUtile();
    const options = optionsRendu();

    // Contraste — indépendant du contenu, on le juge toujours.
    const juge = jugeContraste(options.sombre, options.clair === "none" ? "#FFFFFF" : options.clair);
    const vc = $("#verdictContraste");
    vc.className = "verdict verdict--" + juge.classe;
    vc.innerHTML = juge.texte;

    const scene = $("#scene");
    const alerte = $("#verdictContenu");

    if (!texte) {
      scene.innerHTML = "";
      alerte.hidden = false;
      alerte.className = "verdict verdict--neutre";
      alerte.textContent = "Saisissez un contenu.";
      videFaits();
      return;
    }

    let symbole;
    try {
      symbole = CoreQR.encoder(texte, { niveau: options.niveau });
    } catch (e) {
      scene.innerHTML = "";
      alerte.hidden = false;
      alerte.className = "verdict verdict--faux";
      alerte.textContent = e.message;
      videFaits();
      return;
    }

    alerte.hidden = true;
    etat.dernier = { symbole, options, texte };
    scene.innerHTML = composeSvg(symbole, options);
    majFaits(symbole);
    majVerdictReserve(symbole, options);
  }

  function videFaits() {
    etat.dernier = null;
    ["faitVersion", "faitNiveau", "faitTaille", "faitOctets"].forEach(id => { $("#" + id).textContent = "—"; });
    $("#jauge").style.width = "0";
    $("#verdictReserve").hidden = true;
  }

  function majFaits(s) {
    $("#faitVersion").textContent = s.version;
    $("#faitNiveau").textContent = s.niveau + " · " + { L: "7", M: "15", Q: "25", H: "30" }[s.niveau] + " %";
    $("#faitTaille").textContent = s.taille + " × " + s.taille;
    $("#faitOctets").textContent = s.octets + " / " + s.capacite + " o";
    const part = Math.min(100, Math.round(s.octets / s.capacite * 100));
    const jauge = $("#jauge");
    jauge.style.width = part + "%";
    jauge.className = "jauge__part" + (part > 92 ? " jauge__part--pleine" : "");
  }

  function majVisibiliteReserve() {
    $("#champImage").hidden = $("#reserveType").value !== "image";
  }

  /**
   * Une réserve centrale n'est pas gratuite : elle détruit des codets que
   * la correction d'erreur doit reconstituer. On le chiffre plutôt que de
   * laisser l'utilisateur découvrir le problème sur l'autocollant.
   */
  function majVerdictReserve(symbole, options) {
    const vr = $("#verdictReserve");
    if (!options.reserve) { vr.hidden = true; return; }

    const b = CoreQR.budgetReserve(symbole.version, symbole.niveau, options.reserve);
    const pourcent = Math.round(b.ratio * 100);
    vr.hidden = false;

    if (!b.tenable) {
      vr.className = "verdict verdict--faux";
      vr.innerHTML = "<strong>Réserve trop grande.</strong> Elle abîme " + b.codetsDetruits +
        " codets pour " + b.codetsCorrigibles + " réparables, soit " + pourcent +
        " % du budget de correction. Réduisez-la, ou montez d'un niveau" +
        (symbole.niveau === "H" ? "" : " — le niveau H tient le mieux un logo") + ".";
      return;
    }
    if (b.ratio > 0.45) {
      vr.className = "verdict verdict--tiede";
      vr.innerHTML = "Réserve tenable, mais elle consomme <strong>" + pourcent +
        " %</strong> du budget de correction. Il ne reste plus grand-chose pour les rayures " +
        "et les reflets : imprimez-en un et scannez-le avant la série.";
      return;
    }
    vr.className = "verdict verdict--vrai";
    vr.innerHTML = "Réserve confortable : <strong>" + pourcent +
      " %</strong> du budget de correction. Le reste absorbe l'usure.";
  }

  /* ------------------------------------------------------------------
     TÉLÉCHARGEMENTS
     ------------------------------------------------------------------ */

  function nomFichier(extension) {
    const base = etat.onglet === "lien"
      ? (chargeUtile().replace(/^https?:\/\//, "").replace(/[^a-z0-9]+/gi, "-").slice(0, 40) || "code")
      : "core-qr-" + etat.onglet;
    return base.replace(/^-+|-+$/g, "") + "." + extension;
  }

  function telecharge(blob, nom) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nom;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Révoquer trop tôt annule le téléchargement sur certains navigateurs.
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  $("#telSvg").addEventListener("click", () => {
    if (!etat.dernier) return;
    const svg = composeSvg(etat.dernier.symbole, etat.dernier.options);
    telecharge(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), nomFichier("svg"));
  });

  function exportePng(facteur) {
    if (!etat.dernier) return;
    const { symbole, options } = etat.dernier;
    const canvas = document.createElement("canvas");
    CoreQR.versCanvas(canvas, null, Object.assign({ matrice: symbole, module: facteur }, options));

    const poser = () => canvas.toBlob(b => telecharge(b, nomFichier("png")), "image/png");

    if (!options.reserve) return poser();

    const zone = CoreQR.zoneReservee(symbole.taille, options.reserve);
    const ctx = canvas.getContext("2d");
    const x = (zone.x + options.marge) * facteur;
    const y = (zone.y + options.marge) * facteur;
    const cote = zone.cote * facteur;

    ctx.fillStyle = options.clair === "none" ? "#FFFFFF" : options.clair;
    ctx.fillRect(x, y, cote, cote);

    if ($("#reserveType").value !== "image" || !etat.imageReserve) return poser();

    const img = new Image();
    img.onload = () => {
      const marge = facteur;
      const dispo = cote - marge * 2;
      // Conserver les proportions, comme le fait `preserveAspectRatio` du SVG.
      const echelle = Math.min(dispo / img.width, dispo / img.height);
      const l = img.width * echelle, h = img.height * echelle;
      ctx.drawImage(img, x + (cote - l) / 2, y + (cote - h) / 2, l, h);
      poser();
    };
    img.onerror = poser;
    img.src = etat.imageReserve;
  }

  $("#telPng4").addEventListener("click", () => exportePng(4));
  $("#telPng12").addEventListener("click", () => exportePng(12));

  /* ------------------------------------------------------------------
     IMAGE IMPORTÉE — lue en local, jamais téléversée
     ------------------------------------------------------------------ */

  $("#reserveFichier").addEventListener("change", e => {
    const fichier = e.target.files && e.target.files[0];
    if (!fichier) { etat.imageReserve = null; redessine(); return; }
    const lecteur = new FileReader();
    lecteur.onload = () => { etat.imageReserve = lecteur.result; redessine(); };
    lecteur.readAsDataURL(fichier);
  });

  /* ------------------------------------------------------------------
     PLANCHE D'AUTOCOLLANTS
     ------------------------------------------------------------------ */

  function adresseTable(base, parametre, numero) {
    // On passe par URL pour ne pas produire « ?a=1?table=2 » quand
    // l'adresse porte déjà une requête.
    try {
      const u = new URL(base);
      u.searchParams.set(parametre, String(numero));
      return u.toString();
    } catch {
      const separateur = base.indexOf("?") === -1 ? "?" : "&";
      return base + separateur + encodeURIComponent(parametre) + "=" + numero;
    }
  }

  $("#plancheFaire").addEventListener("click", () => {
    const base = $("#plancheUrl").value.trim();
    const parametre = $("#plancheParam").value.trim() || "table";
    const de = Math.max(1, Number($("#plancheDe").value) || 1);
    const a = Math.max(de, Number($("#plancheA").value) || de);
    const mot = $("#plancheMot").value.trim();
    const grille = $("#plancheGrille");
    const verdict = $("#verdictPlanche");

    grille.innerHTML = "";
    verdict.hidden = false;

    if (!base) {
      verdict.className = "verdict verdict--faux";
      verdict.textContent = "Indiquez l'adresse de base.";
      $("#plancheImprimer").disabled = true;
      return;
    }
    if (a - de + 1 > 200) {
      verdict.className = "verdict verdict--faux";
      verdict.textContent = "Deux cents étiquettes au maximum par planche.";
      $("#plancheImprimer").disabled = true;
      return;
    }

    const options = optionsRendu();
    // La planche ignore la réserve centrale : une étiquette de table fait
    // 3 cm, un logo dedans ne se verrait pas et coûterait de la lisibilité.
    options.reserve = null;
    options.clair = "#FFFFFF";
    options.marge = 2;

    const morceaux = [];
    let versionMax = 0;
    for (let n = de; n <= a; n++) {
      const url = adresseTable(base, parametre, n);
      let symbole;
      try {
        symbole = CoreQR.encoder(url, { niveau: options.niveau });
      } catch (e) {
        verdict.className = "verdict verdict--faux";
        verdict.textContent = "Table " + n + " : " + e.message;
        $("#plancheImprimer").disabled = true;
        return;
      }
      versionMax = Math.max(versionMax, symbole.version);
      morceaux.push(
        '<figure class="etiquette">' +
          composeSvg(symbole, options) +
          '<figcaption>' +
            '<p class="etiquette__nom">' + echappeHtml(mot) + " " + n + '</p>' +
            '<p class="etiquette__quoi">Scannez pour commander</p>' +
          '</figcaption>' +
        '</figure>'
      );
    }

    grille.innerHTML = morceaux.join("");
    $("#plancheImprimer").disabled = false;
    verdict.className = "verdict verdict--vrai";
    verdict.innerHTML = (a - de + 1) + " étiquettes composées, version " + versionMax +
      " au plus grand. <strong>Imprimez-en une seule d'abord</strong> et scannez-la : " +
      "c'est moins cher qu'une planche entière à refaire.";
  });

  const echappeHtml = s => String(s).replace(/[&<>"]/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  $("#plancheImprimer").addEventListener("click", () => window.print());

  /* ------------------------------------------------------------------
     LIAISONS
     ------------------------------------------------------------------ */

  // Les deux façons de saisir une couleur restent d'accord entre elles.
  function lieCouleur(pipette, texte) {
    $(pipette).addEventListener("input", () => {
      $(texte).value = $(pipette).value.toUpperCase();
      redessine();
    });
    $(texte).addEventListener("input", () => {
      const rvb = versRvb($(texte).value);
      if (rvb) $(pipette).value = "#" + rvb.map(n => n.toString(16).padStart(2, "0")).join("");
      redessine();
    });
  }
  lieCouleur("#couleurSombre", "#sombreHex");
  lieCouleur("#couleurClaire", "#claireHex");

  // Un seul écouteur pour tout le reste : chaque frappe redessine, et
  // encoder un symbole de version 10 coûte moins d'une milliseconde.
  $$("input, select, textarea").forEach(champ => {
    if (champ.type === "file" || champ.type === "color") return;
    if (champ.closest(".planche__reglages")) return;
    champ.addEventListener("input", redessine);
    champ.addEventListener("change", redessine);
  });

  redessine();
})();
