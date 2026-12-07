# Couverture des actes (ACD) sur l'assemblage de CHAQUE direction (Direction MULCV, DTC, DMISSA).
# Ajoute aux lots de data/bassam/lots.geojson : ac (nb d'ACD), ak (classe), ar (n° des lignes du registre),
# et écrit data/bassam/actes_registre.json (une ligne par lot cité dans un ACD) et actes_directions.json (chiffres).
# Usage : python actes_par_direction.py <Excel ACD> <dossier data/bassam> [--noms] [--numeros]
# Les contacts ne sont jamais publiés. Aucune superficie n'est calculée.
import sys, os, json, re, unicodedata, collections, openpyxl
XLSX, D = sys.argv[1], sys.argv[2]
NOMS, NUMS = '--noms' in sys.argv, '--numeros' in sys.argv
MAP = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'correspondance_plans_acd.json'), encoding='utf8'))
def C(s): return re.sub(r'[^A-Z0-9]', '', unicodedata.normalize('NFKD', str(s or '').upper()).encode('ascii', 'ignore').decode())
def LN(s): s = C(s).replace('BIS', '#').replace('BI', '#').replace('#', 'BIS'); return s.lstrip('0') or s
def IN(s): return C(re.sub(r'\(.*?\)', '', str(s or ''))).lstrip('0')
s_ = lambda v: str(v).strip() if v is not None and str(v).strip() not in ('', 'None') else ''
an = lambda d: (re.search(r'(\d{4})', s_(d)) or [None, ''])[1]

ws = openpyxl.load_workbook(XLSX, read_only=True)['SAISIE_ACD']
it = ws.iter_rows(values_only=True); H = next(it)
rows = [dict(zip(H, r)) for r in it if any(v is not None for v in r)]
# registre public : lotissement, îlot (ACD), lot, [nom], [n° ACD], [TF], année
reg = []
for r in rows:
    e = [s_(r['Lotissement (carte)']) or s_(r['Lotissement (saisi)']), s_(r['Îlot (saisi)']), s_(r['Lot']),
         s_(r['Propriétaire (nom et prénoms)']) if NOMS else '', s_(r['N° arrêté ACD']) if NUMS else '',
         s_(r['N° TF']) if NUMS else '', an(r['Date arrêté ACD'])]
    reg.append(e)

lots = json.load(open(os.path.join(D, 'lots.geojson'), encoding='utf8'))
plans = {p['id']: p for p in json.load(open(os.path.join(D, 'plans.json'), encoding='utf8'))}
DIRS = {'MULCV SECTEUR': 'Direction MULCV', 'DMISSA': 'DMISSA', 'DTC': 'DTC'}
plan_cle = {int(k): (src, v) for src, m in MAP.items() if not src.startswith('_') for k, v in m.items()}
idx = collections.defaultdict(list)   # (direction, clé, lot) -> features
for f in lots['features']:
    pr = f['properties']
    for k in ('ac', 'ak', 'ar'): pr.pop(k, None)
    pc = plan_cle.get(pr['p'])
    if pc and pr.get('l'): idx[(pc[0], pc[1], LN(pr['l']))].append(f)
plans_dir = collections.defaultdict(set)
for pid, (src, cle) in plan_cle.items(): plans_dir[(src, cle)].add(pid)

stats = {src: collections.defaultdict(collections.Counter) for src in DIRS}
hits = collections.defaultdict(list)   # id(feature) -> [(ligne, incertain)]
F = {}
for n, r in enumerate(rows):
    cle, lo, il = s_(r['Lotissement (carte)']), LN(r['Lot']), IN(r['Îlot (saisi)'])
    if not cle: continue
    for src in DIRS:
        st = stats[src][cle]; st['lignes'] += 1
        if not plans_dir.get((src, cle)): st['sans_plan'] += 1; continue
        if not lo: st['introuvable'] += 1; continue
        cand = idx.get((src, cle, lo), [])
        if not cand: st['introuvable'] += 1; continue
        ok = [f for f in cand if IN(f['properties'].get('i')) == il] if il else []
        if ok: sel, inc = ok, False
        elif len({IN(f['properties'].get('i')) for f in cand}) == 1: sel, inc = cand, True
        else: st['ambigu'] += 1; continue
        st['incertain' if inc else 'rattache'] += 1
        for f in sel: hits[id(f)].append((n, inc)); F[id(f)] = f

for k, lst in hits.items():
    f = F[k]; pr = f['properties']; lignes = sorted({n for n, _ in lst})
    noms = {C(rows[n]['Propriétaire (nom et prénoms)']) for n in lignes} - {''}
    pr['ac'] = len(lignes); pr['ar'] = '|'.join(map(str, lignes))
    pr['ak'] = 3 if any(i for _, i in lst) else 0 if len(lignes) == 1 else 2 if len(noms) > 1 else 1

with open(os.path.join(D, 'lots.geojson'), 'w', encoding='utf8') as o:
    o.write('{"type":"FeatureCollection","features":[\n')
    o.write(',\n'.join(json.dumps(f, ensure_ascii=False, separators=(',', ':')) for f in lots['features']))
    o.write('\n]}\n')
json.dump(reg, open(os.path.join(D, 'actes_registre.json'), 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
out = {}
for src, lab in DIRS.items():
    L = []
    for cle, c in sorted(stats[src].items(), key=lambda x: -x[1]['lignes']):
        pl = sorted(plans_dir.get((src, cle), []))
        L.append(dict(nom=cle, plans=pl, lignes=c['lignes'], rattache=c['rattache'], incertain=c['incertain'],
                      introuvable=c['introuvable'], ambigu=c['ambigu'], sans_plan=c['sans_plan']))
    lots_acd = sum(1 for k in hits if plans[F[k]['properties']['p']]['source'] == src)
    out[src] = dict(libelle=lab, lotissements=L, lots_avec_acd=lots_acd,
                    plans=sum(1 for p in plans.values() if p['source'] == src),
                    plans_avec_acd=len({pid for (s, _), ps in plans_dir.items() if s == src for pid in ps}))
json.dump(out, open(os.path.join(D, 'actes_directions.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=0)
for src, o in out.items():
    t = collections.Counter()
    for x in o['lotissements']:
        for k in ('lignes', 'rattache', 'incertain', 'introuvable', 'ambigu', 'sans_plan'): t[k] += x[k]
    print(o['libelle'], 'plans', o['plans'], 'plans avec ACD', o['plans_avec_acd'], 'lotissements avec plan', sum(1 for x in o['lotissements'] if x['plans']), 'lots avec ACD', o['lots_avec_acd'], dict(t))
