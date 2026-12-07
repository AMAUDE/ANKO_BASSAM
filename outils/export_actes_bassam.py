# Exporte la vue « Actes » de la plateforme Grand-Bassam à partir de l'Excel de saisie des ACD
# et de la carte de rattachement (GeoPackage + vectorisations des scans DU).
# Usage : python export_actes_bassam.py <dossier GRAND_BASSAM_COMPLET> <dossier de sortie data/bassam> [--noms]
#   --noms : publie le nom du demandeur au clic.
#   --numeros : publie aussi le n° d'arrêté ACD et le n° de titre foncier (choix de l'utilisateur, 07/12/2026).
#   Les contacts ne sont jamais publiés.
# Aucune superficie n'est calculée.
import sys, os, json, re, collections, unicodedata
import openpyxl, geopandas as gpd, pandas as pd

BASE, OUT = sys.argv[1], sys.argv[2]
NOMS = '--noms' in sys.argv
NUMS = '--numeros' in sys.argv
XLSX = os.path.join(BASE, 'ANALYSE_SOURCES', 'ACD_GRAND_BASSAM_SAISIE_RATTACHEMENT.xlsx')
GPKG = os.path.join(BASE, 'ANALYSE_SOURCES', 'ASSEMBLAGE_GRAND_BASSAM_ACTES_v1.gpkg')
VEC = os.path.join(BASE, '_scans', 'georef', 'vectorisation')
SCANS = ['a86-00000627_georef_v5_EPSG32630.gpkg', 'a86-00000671_georef_v2_EPSG32630.gpkg',
         'a86-00000727_georef_v2_EPSG32630.gpkg', 'a86-00000903_georef_v3_EPSG32630.gpkg']

ws = openpyxl.load_workbook(XLSX, read_only=True)['SAISIE_ACD']
it = ws.iter_rows(values_only=True); H = next(it); X = {k: i for i, k in enumerate(H)}
rows = [dict(zip(H, r)) for r in it if any(v is not None for v in r)]
s = lambda v: str(v).strip() if v is not None and str(v).strip() not in ('', 'None', 'nan') else ''

# Groupes de statut (affichés)
def groupe(st):
    st = st or ''
    if st.startswith('rattaché'):
        return 'incertain' if ('îlot différent' in st or 'îlot non lu' in st) else 'rattache'
    if st.startswith('ambigu'): return 'ambigu'
    if st.startswith('lot introuvable'): return 'introuvable'
    if st.startswith('lotissement non cartographié'): return 'sans_geometrie'
    return 'non_renseigne'   # lotissement non renseigné / numéro de lot absent

def an(d):
    m = re.search(r'(\d{4})', s(d)); return m.group(1) if m else ''

# 1. Regroupement par objet de la carte
par_obj = collections.defaultdict(list)
synth = collections.defaultdict(collections.Counter)
tot = collections.Counter()
for r in rows:
    g = groupe(s(r['Statut de rattachement']))
    lt = s(r['Lotissement (carte)']) or '(lotissement non renseigné)'
    synth[lt][g] += 1; synth[lt]['total'] += 1; tot[g] += 1; tot['total'] += 1
    oid = s(r['Identifiant objet carte']).split('|')[0].strip()   # lot dessiné en double : on garde le premier
    if oid and g in ('rattache', 'incertain'):
        par_obj[oid].append((r, g))

# 2. Géométries
lot = gpd.read_file(GPKG, layer='lot', columns=['fid'], fid_as_index=True)
geo = {str(int(k)): v for k, v in lot.geometry.items()}
for f in SCANS:
    g = gpd.read_file(os.path.join(VEC, f), layer='lot', fid_as_index=True)
    if g.crs is None: g = g.set_crs(32630)
    g = g.to_crs(32630); pfx = f.split('_')[0]
    for k, v in g.geometry.items(): geo['%s#%d' % (pfx, int(k))] = v

feats, manquants = [], 0
for oid, lst in par_obj.items():
    if oid not in geo or geo[oid] is None: manquants += len(lst); continue
    r0 = lst[0][0]
    noms = list(dict.fromkeys(s(r['Propriétaire (nom et prénoms)']) for r, _ in lst if s(r['Propriétaire (nom et prénoms)'])))
    nb = len(lst)
    inc = any(g == 'incertain' for _, g in lst)
    if inc: k = 3
    elif nb == 1: k = 0
    elif s(r0['Même titulaire']).lower() == 'non' or len(noms) > 1: k = 2
    else: k = 1
    props = dict(n=s(r0['Lotissement (carte)']), i=s(r0['Îlot sur la carte']) or s(r0['Îlot (saisi)']),
                 is_=s(r0['Îlot (saisi)']), l=s(r0['Lot']), k=k, a=nb,
                 y=' ; '.join(sorted({an(r['Date arrêté ACD']) for r, _ in lst if an(r['Date arrêté ACD'])})))
    if props['is_'] == props['i']: props.pop('is_')
    if NOMS and noms: props['t'] = ' ; '.join(noms)
    if NUMS:
        u = lambda c: ' ; '.join(dict.fromkeys(s(r[c]) for r, _ in lst if s(r[c])))
        if u('N° arrêté ACD'): props['c'] = u('N° arrêté ACD')
        if u('N° TF'): props['f'] = u('N° TF')
    feats.append(dict(geometry=geo[oid], **props))

gdf = gpd.GeoDataFrame(feats, geometry='geometry', crs=32630).to_crs(4326)
gdf['geometry'] = gdf.geometry.set_precision(1e-6)
gdf = gdf.rename(columns={'is_': 's'})
os.makedirs(OUT, exist_ok=True)
fc = json.loads(gdf.to_json(drop_id=True))
for f in fc['features']:
    f['properties'] = {k: v for k, v in f['properties'].items() if v not in (None, '') and v == v}
json.dump(fc, open(os.path.join(OUT, 'actes_lots.geojson'), 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))

# 3. Synthèse par lotissement
bb = gdf.groupby('n').geometry.agg(lambda g: list(g.total_bounds))
cls = gdf.groupby(['n', 'k']).size().unstack(fill_value=0)
lots_carte = gdf.groupby('n').size()
L = []
for lt, c in sorted(synth.items(), key=lambda x: -x[1]['total']):
    e = dict(nom=lt, lignes=c['total'], rattache=c['rattache'], incertain=c['incertain'], ambigu=c['ambigu'],
             introuvable=c['introuvable'], sans_geometrie=c['sans_geometrie'], non_renseigne=c['non_renseigne'],
             lots_carte=int(lots_carte.get(lt, 0)))
    if lt in cls.index: e['classes'] = [int(cls.loc[lt].get(i, 0)) for i in range(4)]
    if lt in bb.index: e['bbox'] = [round(float(v), 6) for v in bb[lt]]
    L.append(e)
meta = dict(source='Liste des ACD signés transmis à la Conservation foncière (Direction de la Construction, Grand-Bassam)',
            periode='juin 2014 à octobre 2026', date_traitement='07/12/2026', noms=NOMS, numeros=NUMS,
            totaux=dict(tot), lots_carte=len(gdf), lignes_sans_geometrie=manquants, lotissements=L)
json.dump(meta, open(os.path.join(OUT, 'actes.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=0)
print('lots sur la carte', len(gdf), 'classes', gdf.k.value_counts().to_dict(), 'totaux', dict(tot), 'géométrie manquante', manquants)
