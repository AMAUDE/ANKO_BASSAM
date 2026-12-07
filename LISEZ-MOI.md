# ANKO Grand-Bassam – plans de lotissement

Plateforme dédiée à la seule localité de Grand-Bassam.
Adresse : https://amaude.github.io/ANKO_BASSAM/

Vues : Vue d'ensemble (recherche, type, n° d'arrêté) · Direction (source du plan) · Conformité · Chevauchement · **Actes**.
Aucune superficie n'est calculée.

Lancer en local : double-cliquer `demarrer.bat` (ou `node server.js`), puis ouvrir http://localhost:3000
(commentaires partagés entre collègues du même réseau, base `collab.db`).

## Données (`data/bassam/`)
- `plans.json`, `lots.geojson`, `zones.geojson`, `limites_lotissements.geojson`, `config.json` : plans, lots, zones de chevauchement, limites (repris de la plateforme ANKO).
- `actes.json` (synthèse par lotissement) et `actes_lots.geojson` (un objet par lot de la carte) : vue Actes.

## Vue Actes
Lots cités dans les ACD signés transmis à la Conservation foncière (Direction de la Construction, Grand-Bassam, juin 2014 à octobre 2026),
colorés selon le rattachement : un ACD ; plusieurs ACD même titulaire ; plusieurs ACD titulaires différents ; rattachement incertain (îlot différent ou non lu).
Au clic sur un lot : îlot, lot, nombre d'ACD, année de l'arrêté, demandeur, n° d'arrêté ACD, n° de titre foncier. **Les contacts ne sont jamais publiés.**

Mise à jour, sur le poste :
```
python outils/export_actes_bassam.py "<...>\GRAND_BASSAM_COMPLET" data/bassam --noms --numeros
node build-pages.js
```
Le script lit `ANALYSE_SOURCES\ACD_GRAND_BASSAM_SAISIE_RATTACHEMENT.xlsx`, la carte de rattachement
`ANALYSE_SOURCES\ASSEMBLAGE_GRAND_BASSAM_ACTES_v1.gpkg` et les vectorisations des scans DU (`_scans\georef\vectorisation`).

### Couverture des actes par direction
Dans la vue Actes, les boutons « Assemblage » montrent soit l'assemblage retenu (un plan par lotissement),
soit les plans d'une direction (Direction MULCV, DMISSA, DTC) avec les lots qui portent un ACD.
Chaque lot cité dans un ACD est cherché sur les plans de la direction par lotissement, n° de lot et îlot.
Fichiers : `actes_directions.json` (chiffres par direction et lotissement), `actes_registre.json` (une ligne par lot cité),
champs `ac`, `ak`, `ar` ajoutés aux lots de `lots.geojson`. Correspondance plans ↔ lotissements des ACD : `outils/correspondance_plans_acd.json`.
```
python outils/actes_par_direction.py "<...>\ACD_GRAND_BASSAM_SAISIE_RATTACHEMENT.xlsx" data/bassam --noms --numeros
```

## Mise en ligne (GitHub Pages)
`node build-pages.js` génère le dossier `docs/`. Dans GitHub : Settings → Pages → Source « Deploy from a branch » → branche `main`, dossier `/docs`.
