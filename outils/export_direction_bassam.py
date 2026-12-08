# Met à jour les données de la Direction de Bassam (plans « MULCV SECTEUR ») de la plateforme Grand-Bassam
# à partir de l'assemblage PLAN BASSAM (77 lotissements) : lots, emprises/contours, limites, actes, chevauchements.
# Les plans DMISSA et DTC ne sont pas modifiés ; seuls les chevauchements qui touchent un plan de la Direction
# de Bassam sont remplacés par ceux de l'assemblage (chevauchements internes à la Direction de Bassam).
# Usage : python export_direction_bassam.py <ASSEMBLAGE_PLAN_BASSAM.gpkg> <dossier data/bassam>
# Aucun nom, prénom ni contact n'est publié : seulement des comptes, des n° d'arrêté ACD, de TF et l'année.
# Aucune superficie n'est calculée.
import sys, os, json, re, unicodedata, collections
import pyogrio, geopandas as gpd, pandas as pd
from shapely.ops import unary_union

G, D = sys.argv[1], sys.argv[2]
SRC = 'MULCV SECTEUR'
C = lambda s: re.sub(r'[^A-Z0-9]', '', unicodedata.normalize('NFKD', str(s or '').upper()).encode('ascii', 'ignore').decode())
vide = lambda v: v is None or (isinstance(v, float) and v != v) or str(v).strip() in ('', 'None', 'nan')
s_ = lambda v: '' if vide(v) else str(v).strip()
rd = lambda o: json.load(open(os.path.join(D, o), encoding='utf8'))

def ecrit_fc(nom, feats):
    with open(os.path.join(D, nom), 'w', encoding='utf8') as o:
        o.write('{"type":"FeatureCollection","features":[\n')
        o.write(',\n'.join(json.dumps(f, ensure_ascii=False, separators=(',', ':')) for f in feats))
        o.write('\n]}\n')

def geom(g, nd=6):
    """GeoJSON MultiPolygon arrondi (points consécutifs identiques retirés)."""
    if g is None or g.is_empty: return None
    polys = [g] if g.geom_type == 'Polygon' else [p for p in getattr(g, 'geoms', []) if p.geom_type == 'Polygon']
    out = []
    for p in polys:
        rings = []
        for r in [p.exterior, *p.interiors]:
            pts = []
            for x, y in r.coords:
                q = [round(x, nd), round(y, nd)]
                if not pts or pts[-1] != q: pts.append(q)
            if len(pts) >= 4: rings.append(pts)
        if rings: out.append(rings)
    return {'type': 'MultiPolygon', 'coordinates': out} if out else None

# ---------- plans du site ----------
plans = rd('plans.json')
pid = {C(p['nom']): p['id'] for p in plans if p['source'] == SRC}
src_de = {p['id']: p['source'] for p in plans}
ids_b = set(pid.values())
ID = lambda nom: pid[C(nom)]

# ---------- assemblage ----------
lot = gpd.read_file(G, layer='lot').to_crs(4326)
emp = gpd.read_file(G, layer='emprise_contour_plan').to_crs(4326)
lim = gpd.read_file(G, layer='limite_lotissement').to_crs(4326)
lts = pyogrio.read_dataframe(G, layer='lotissement', read_geometry=False)
acd = pyogrio.read_dataframe(G, layer='acd', read_geometry=False)
chl = gpd.read_file(G, layer='chevauchement_lot').to_crs(4326)
chz = gpd.read_file(G, layer='chevauchement_limite').to_crs(4326)
chp = pyogrio.read_dataframe(G, layer='chevauchement_lotissement', read_geometry=False)
rep = pyogrio.read_dataframe(G, layer='lotissement_repete', read_geometry=False)
assert set(C(x) for x in lts.plan_source) <= set(pid), 'plan de l\'assemblage absent du site'
# plans du site retirés de l'assemblage (ex. EBOI (2), copie d'EBOI) : retirés aussi du site
retires = {pid[k] for k in set(pid) - set(C(x) for x in lts.plan_source)}
plans = [p for p in plans if p['id'] not in retires]
pid = {k: v for k, v in pid.items() if v not in retires}
ids_b = set(pid.values())
print('plans retirés du site :', sorted(retires))

# ---------- actes par lot (numéros seulement) ----------
NOM = 'proprietaire_nom_et_prenoms'
per = collections.defaultdict(list)
for r in acd.itertuples():
    if r.statut_rattachement in ('confirme', 'probable') and not vide(r.lot_uid):
        for u in str(r.lot_uid).split(' ; '): per[u.strip()].append(r)
def an(d): m = re.search(r'(\d{4})', s_(d)); return m.group(1) if m else ''
def uniq(vals): return list(dict.fromkeys(v for v in vals if v))

# ---------- chevauchements de la Direction de Bassam ----------
zones_old = rd('zones.geojson')['features']
garde = [f for f in zones_old if not any(src_de.get(i) == SRC for i in f['properties']['plans'])]
ids_gardes = {f['properties']['id'] for f in garde}
zid0 = max([f['properties']['id'] for f in zones_old] + [0]) + 1
NAT = {'superposition': 'superposition', 'debord_limite': 'débord en limite'}
lim_geo = {}
for r in chz.itertuples(): lim_geo[frozenset((r.lotissement_a, r.lotissement_b))] = r.geometry
nz, zones_b, z_lot = zid0, [], collections.defaultdict(set)
cle_paire = lambda a, b: frozenset((a, b))
paire_zone = {}
for r in chp.itertuples():
    k = cle_paire(r.lotissement_a, r.lotissement_b)
    g = chl[(chl.lotissement_a.isin([r.lotissement_a, r.lotissement_b])) & (chl.lotissement_b.isin([r.lotissement_a, r.lotissement_b]))]
    pl = uniq([*sorted(set(g.plan_source_a)), *sorted(set(g.plan_source_b))]) or uniq([*str(r.plans_a).split(' ; '), *str(r.plans_b).split(' ; ')])
    # zone = emprise des lots en conflit (sinon recouvrement des limites), lissée plus bas
    gz = unary_union(list(g.geometry)) if len(g) else lim_geo.get(k)
    nat = NAT.get(r.nature, 'limites seulement')
    st = dict(a=r.lotissement_a, b=r.lotissement_b, paires=int(r.nb_paires_lots), sup=int(r.nb_superposition), par=int(r.nb_partiel),
              deb=int(r.nb_debord_limite), meme=int(r.nb_meme_numero), acd=int(r.nb_paires_avec_acd))
    zones_b.append(dict(id=nz, plans=[ID(x) for x in pl], conflit=bool(r.nb_paires_lots), type_chev=nat, direction=SRC, st=st, _g=gz))
    for u in [*g.uid_a, *g.uid_b]: z_lot[u].add(nz)
    nz += 1
# plans repetes dans une meme limite (ex. EBOI / EBOI (2)) : copie du meme plan, pas un chevauchement (decision du 08/12/2026)
for r in rep.iloc[0:0].itertuples():
    a, b = lot[lot.plan_source == r.plan_a], lot[lot.plan_source == r.plan_b]
    gz = unary_union(list(a.geometry)).intersection(unary_union(list(b.geometry)))
    tous = lot[lot.plan_source.isin([r.plan_a, r.plan_b]) & lot.superpose_avec.notna()]
    st = dict(a=r.plan_a, b=r.plan_b, paires=int(r.paires_superposees), sup=int(r.paires_superposees), par=0, deb=0,
              meme=int(r.paires_meme_ilot_lot), acd=0)
    zones_b.append(dict(id=nz, plans=[ID(r.plan_a), ID(r.plan_b)], conflit=True, type_chev='plan en double', direction=SRC, st=st, _g=gz))
    for u in tous.uid: z_lot[u].add(nz)
    nz += 1

# ---------- lots ----------
CONF = {'OUI': 1, 'NON': 0}
old = rd('lots.geojson')['features']
autres = []
for f in old:
    pr = f['properties']
    if src_de.get(pr['p']) == SRC: continue
    if pr.get('z'):
        z = [x for x in pr['z'].strip('|').split('|') if x and int(x) in ids_gardes]
        if z: pr['z'] = '|' + '|'.join(z) + '|'
        else: pr.pop('z')
    autres.append(f)
modele = {p['id']: p for p in plans}
def base(p):
    o = next((f['properties'] for f in old if f['properties']['p'] == p), None)
    return {k: o[k] for k in ('t', 's', 'a')} if o else {'t': 2, 's': 2, 'a': 0}
B = {i: base(i) for i in ids_b}
feats_b, bb = [], {}
def ajoute_bbox(p, g):
    x0, y0, x1, y1 = g.bounds; b = bb.get(p)
    bb[p] = [x0, y0, x1, y1] if not b else [min(b[0], x0), min(b[1], y0), max(b[2], x1), max(b[3], y1)]
# emprises / contours d'abord (dessinés sous les lots)
for r in emp.itertuples():
    p = ID(r.plan_source); g = geom(r.geometry)
    if not g: continue
    pr = {'p': p, **B[p], 'c': CONF.get(s_(r.conforme), 2), 'u': 'Emprise / contour du plan', 'e': 1}
    feats_b.append({'type': 'Feature', 'properties': pr, 'geometry': g}); ajoute_bbox(p, r.geometry)
n_acd = collections.Counter()
for r in lot.itertuples():
    p = ID(r.plan_source); g = geom(r.geometry)
    if not g: continue
    pr = {'p': p, **B[p], 'c': CONF.get(s_(r.conforme), 2)}
    if s_(r.ilot): pr['i'] = s_(r.ilot)
    if s_(r.lot): pr['l'] = s_(r.lot)
    u = s_(r.infos_usage) or ('' if r.type_objet == 'LOT' else s_(r.type_objet))
    if u: pr['u'] = u
    if r.uid in z_lot: pr['z'] = '|' + '|'.join(map(str, sorted(z_lot[r.uid]))) + '|'
    L = per.get(r.uid)
    if L:
        cles = uniq(f'{s_(x.n_arrete_acd)}#{s_(x.n_tf)}' for x in L)
        noms = {C(getattr(x, NOM)) for x in L} - {''}
        pr['ac'] = len(cles)
        pr['ak'] = 3 if all(x.statut_rattachement == 'probable' for x in L) else 0 if len(cles) == 1 else 2 if len(noms) > 1 else 1
        pr['an'] = ' | '.join(uniq(s_(x.n_arrete_acd) for x in L))
        pr['af'] = ' | '.join(uniq(s_(x.n_tf) for x in L))
        pr['ay'] = ' | '.join(uniq(an(x.date_arrete_acd) for x in L))
        ils = uniq(s_(x.ilot_saisi) for x in L)
        if ils and ils != [pr.get('i', '')]: pr['ai'] = ' | '.join(ils)
        n_acd[p] += 1
    feats_b.append({'type': 'Feature', 'properties': pr, 'geometry': g}); ajoute_bbox(p, r.geometry)
ecrit_fc('lots.geojson', feats_b + autres)

# ---------- zones ----------
from shapely.geometry import shape, Polygon, MultiPolygon
def lisse(g):
    """Polygone de zone lissé et simplifié, sans creux (calculé en mètres, EPSG:32630)."""
    if g is None or g.is_empty: return g
    m = gpd.GeoSeries([g], crs=4326).to_crs(32630).iloc[0]
    m = m.buffer(15, join_style=1).buffer(-12, join_style=1)
    ps = [m] if m.geom_type == 'Polygon' else list(getattr(m, 'geoms', []))
    ps = [Polygon(p.exterior) for p in ps if p.geom_type == 'Polygon' and p.area > 25]
    m = unary_union(ps).simplify(3)
    return gpd.GeoSeries([m], crs=32630).to_crs(4326).iloc[0]
for f in garde: f['geometry'] = geom(lisse(shape(f['geometry'])))
zf = [f for f in garde if f['geometry']]
for z in zones_b:
    g = geom(lisse(z.pop('_g')))
    if g: zf.append({'type': 'Feature', 'properties': z, 'geometry': g})
ecrit_fc('zones.geojson', zf)

# ---------- plans ----------
lt = {C(r.plan_source): r for r in lts.itertuples()}
for p in plans:
    if p['source'] != SRC: continue
    r = lt[C(p['nom'])]
    p['nb_lots'] = int(r.nb_lots)
    cf = s_(r.conforme)
    if ';' in cf:   # plan couvert par plusieurs limites (OUI et NON) : valeur de la majorité de ses lots
        cc = lot[(lot.plan_source == r.plan_source) & lot.conforme.isin(['OUI', 'NON'])].conforme.value_counts()
        cf = cc.index[0] if len(cc) else ''
    p['conformite'] = {'OUI': 'conforme', 'NON': 'non_conforme'}.get(cf)
    p['lotissement'] = s_(r.lotissement)
    if p['id'] in bb: p['bbox'] = [round(v, 6) for v in bb[p['id']]]
json.dump(plans, open(os.path.join(D, 'plans.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=0)

# ---------- limites ----------
li = rd('limites_lotissements.geojson')['features']
li = [f for f in li if f['properties'].get('source') != SRC]
dl = lim.dissolve(by='Nom', aggfunc={'conforme': 'first', 'nb_lots': 'sum', 'plans': 'first'}).reset_index()
for r in dl.itertuples():
    g = geom(r.geometry)
    if g: li.append({'type': 'Feature', 'properties': {'lotissement': r.Nom, 'source': SRC, 'conforme': s_(r.conforme) or 'non renseigné',
                     'plans': s_(r.plans), 'nb_lots': int(r.nb_lots or 0)}, 'geometry': g})
# lien limite -> plans du site (propriété z = |id|id|) pour afficher la limite d'un lotissement en chevauchement
pl_lim = collections.defaultdict(set)
for d_ in (lot, emp):
    for lt_, ps in d_.groupby('lotissement').plan_source: pl_lim[C(lt_)] |= {ID(x) for x in set(ps) if C(x) in pid}
par_nom = collections.defaultdict(set)
for p in plans: par_nom[(p['source'], C(p['nom']))].add(p['id'])
for f in li:
    pr = f['properties']
    ids = pl_lim.get(C(pr['lotissement'])) if pr.get('source') == SRC else par_nom.get((pr.get('source'), C(pr['lotissement'])))
    if ids: pr['z'] = '|' + '|'.join(map(str, sorted(ids))) + '|'
print('limites reliées à un plan', sum(1 for f in li if f['properties'].get('z')), '/', len(li))
ecrit_fc('limites_lotissements.geojson', li)

# ---------- actes par direction ----------
MAP = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'correspondance_plans_acd.json'), encoding='utf8'))
plan_par_cle = collections.defaultdict(set)
for k, v in MAP[SRC].items(): plan_par_cle[v].add(int(k))
uid_plan = dict(zip(lot.uid, lot.plan_source))
stats = collections.defaultdict(collections.Counter)
for r in acd.itertuples():
    cle = s_(r.lotissement_carte)
    if not cle: continue
    st = stats[cle]; st['lignes'] += 1
    if not vide(r.lot_uid):
        for u in str(r.lot_uid).split(' ; '):
            if u.strip() in uid_plan: plan_par_cle[cle].add(ID(uid_plan[u.strip()]))
    s = r.statut_rattachement
    if s == 'confirme': st['rattache'] += 1
    elif s == 'probable': st['incertain'] += 1
    elif s == 'ambigu': st['ambigu'] += 1
    elif 'absent des 77 plans' in s_(r.motif): st['sans_plan'] += 1
    else: st['introuvable'] += 1
dirs = rd('actes_directions.json')
Lx = []
for cle, c in sorted(stats.items(), key=lambda x: -x[1]['lignes']):
    pl = sorted(plan_par_cle.get(cle, set())) if c['sans_plan'] < c['lignes'] else []
    Lx.append(dict(nom=cle, plans=pl, lignes=c['lignes'], rattache=c['rattache'], incertain=c['incertain'],
                   introuvable=c['introuvable'], ambigu=c['ambigu'], sans_plan=c['sans_plan']))
dirs[SRC] = dict(libelle='Direction de Bassam', lotissements=Lx, lots_avec_acd=sum(n_acd.values()),
                 plans=len(ids_b), plans_avec_acd=len(n_acd), numeros_seuls=True)
dirs = {SRC: dirs[SRC], **{k: v for k, v in dirs.items() if k != SRC}}
json.dump(dirs, open(os.path.join(D, 'actes_directions.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=0)

print('lots Direction de Bassam', sum(1 for f in feats_b if not f['properties'].get('e')), 'emprises', sum(1 for f in feats_b if f['properties'].get('e')),
      'autres directions', len(autres))
print('zones gardées (DMISSA/DTC)', len(garde), 'zones Direction de Bassam', len(zones_b), 'retirées', len(zones_old) - len(garde))
print('lots avec ACD', sum(n_acd.values()), 'plans avec ACD', len(n_acd), 'lots en chevauchement', sum(1 for f in feats_b if 'z' in f['properties']))
print('limites Direction de Bassam', len(dl))
