#!/usr/bin/env python3
"""
mail_resoconto.py — "Resoconto Settimanale": una mail la domenica alle 19:00 (ora di Roma) con i numeri della settimana.

Gira con GitHub Actions (.github/workflows/mail-resoconto.yml), gratis, ogni 15 minuti la domenica pomeriggio/sera:
la mail parte al primo giro dalle 19:00 in poi e una sola volta per settimana (stato in users/{uid}/direction/resoconto_mail).

Settimana = da lunedì a domenica (il giorno dell'invio). Passi medi e kcal: da lunedì a sabato, perché la domenica alle 19
non è finita (come "oggi" nel Calendario). Contenuto:
  1 Bucket list: sogni passati a "realizzato" nella settimana
  2 Alimentazione: kcal ingerite (diario) e differenza col TDEE, solo nei giorni con il diario compilato
  3 Allenamento: sessioni da almeno 40 minuti
  4-5 Salute: media ore di sonno, media passi
  6 Spiritualità: meditazioni registrate e minuti
  7 Armonia sociale: compleanni da oggi a 7 giorni dopo (estremi inclusi)
  8 Salute mentale: voci di Diario, Emozioni e Storia
  9 Record: solo i nuovi "migliori di sempre" (la sezione non c'è se non ce ne sono)
  10 Stress: media della settimana con la zona Zepp

Il TDEE è quello dell'app (js/core/bilancio.js, riportato qui sotto in Python): metabolismo (Katch-McArdle con la % di grasso,
altrimenti Mifflin) × attività + passi oltre la soglia del fattore + allenamento al netto del riposo (pesi: max 3 kcal/kg/ora).

Accede a Firebase con l'utente dedicato del sync Zepp (nessuna chiave di amministratore): le regole gli permettono solo di
leggere questi dati. Il repository è pubblico: si stampano SOLO conteggi, mai i dati.
Variabili: FORZA=1 manda subito (prova) senza segnare la settimana come inviata.
"""
import html
import json
import os
import re
import smtplib
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from email.message import EmailMessage
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Rome")
PROJECT = os.environ.get("FIREBASE_PROJECT", "ilgecozen-b2df7")
SYNC_EMAIL = os.environ.get("ZEPP_SYNC_EMAIL", "zepp-sync@ilgecozen-b2df7.firebaseapp.com")
DOCS = f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents"
APP = f"https://{PROJECT}.firebaseapp.com"
ORA_INVIO = 19
MIN_ALLENAMENTO = 40
MESI = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"]
GIORNI = ["lun", "mar", "mer", "gio", "ven", "sab", "dom"]


# ─── Firestore REST ─────────────────────────────────────────────────────
def http(method, url, body=None, token=None):
    req = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise RuntimeError(f"HTTP {e.code} su {method} {urllib.parse.urlsplit(url).path.split('/documents/')[-1]}") from None


def dec(v):
    k = next(iter(v)); x = v[k]
    if k == "nullValue": return None
    if k == "integerValue": return int(x)
    if k == "doubleValue": return float(x)
    if k == "arrayValue": return [dec(i) for i in x.get("values", [])]
    if k == "mapValue": return {a: dec(b) for a, b in x.get("fields", {}).items()}
    return x


def fields(d):
    return {k: dec(v) for k, v in (d or {}).get("fields", {}).items()}


class Fs:
    def __init__(self, token, uid):
        self.t, self.base = token, f"users/{uid}"

    def get(self, path):
        return fields(http("GET", f"{DOCS}/{self.base}/{path}", token=self.t))

    def lista(self, path, missing=False):
        """Tutti i documenti di una raccolta: [(id, dati)]. Con missing=True anche quelli che esistono solo come contenitori."""
        out, tok = [], ""
        while True:
            q = {"pageSize": 300, **({"pageToken": tok} if tok else {}), **({"showMissing": "true"} if missing else {})}
            r = http("GET", f"{DOCS}/{self.base}/{path}?{urllib.parse.urlencode(q)}", token=self.t) or {}
            out += [(d["name"].rsplit("/", 1)[1], fields(d)) for d in r.get("documents", [])]
            tok = r.get("nextPageToken")
            if not tok:
                return out


def num(v):
    try:
        n = float(v)
        return n if n == n and n not in (float("inf"), float("-inf")) else 0.0
    except (TypeError, ValueError):
        return 0.0


def jround(x):
    """Math.round di JavaScript (0,5 verso l'alto)."""
    return int((x + 0.5) // 1)


# ─── TDEE: stessa regola di js/core/bilancio.js ─────────────────────────
def eta_da(nascita, oggi):
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", nascita or "")
    if not m:
        return 0
    anni = (oggi - date(int(m[1]), int(m[2]), int(m[3]))).days / 365.2425
    return anni if 0 < anni < 130 else 0


def calc_tdee(f, oggi):
    peso, alt = num(f.get("peso")), num(f.get("altezza"))
    eta = eta_da(f.get("nascita"), oggi) if f.get("nascita") else num(f.get("eta"))
    bf, lavoro = num(f.get("bf")), num(f.get("lavoro")) or 1.2
    if not peso or not alt or not eta:
        return 0
    bmr = 370 + 21.6 * peso * (1 - bf / 100) if bf > 0 else \
        (10 * peso + 6.25 * alt - 5 * eta - 161 if f.get("sesso") == "F" else 10 * peso + 6.25 * alt - 5 * eta + 5)
    return jround(bmr * lavoro)


def scale_history(bil):
    ks = sorted(k for k in (bil or {}) if num((bil[k] or {}).get("peso")) > 0)
    out = []
    for k in ks:
        da = (date.fromisoformat(k) - timedelta(days=6)).isoformat()
        g = [num(bil[x].get("grasso")) for x in ks if da <= x <= k and num(bil[x].get("grasso")) > 0]
        out.append({"date": k, "peso": num(bil[k]["peso"]), "bf": round(sum(g) / len(g) * 10) / 10 if g else ""})
    return out


def profile_on(p, key):
    bil = scale_history(p.get("bilancia"))
    con = {x["date"] for x in bil}
    h = sorted([x for x in (p.get("history") or []) if x.get("date") not in con] + bil, key=lambda x: x.get("date") or "")
    h = [x for x in h if x.get("date") and num(x.get("peso"))]
    if not h:
        return p
    m = h[0]
    for x in h:
        if x["date"] <= key:
            m = x
    bf = m.get("bf", "")
    if not num(bf) > 0:   # dopo una plicometria la % resta valida anche per i pesi segnati dopo (come profileOn in js/core/bilancio.js)
        prima = [x for x in h if x["date"] <= key]
        if any(x.get("plico") for x in prima):
            bf = next((x["bf"] for x in reversed(prima) if num(x.get("bf")) > 0), "")
    return {**p, "peso": m["peso"], "bf": bf}


def steps_base(lavoro):
    l = num(lavoro) or 1.2
    return 4000 if l <= 1.2 else 6000 if l <= 1.375 else 8000 if l <= 1.55 else 10000


def net_workout(kcal, minuti, base, peso, forza):
    net = max(0, jround(kcal - base / 1440 * minuti))
    return min(net, jround(3 * peso * minuti / 60)) if forza and peso else net


def is_forza(r):
    o = str(r.get("orologio") or "").lower()
    return not o or bool(re.search(r"pesi|forza|strength|weight", o))


def tdee_giorno(profile, key, passi, sessioni, oggi):
    f = profile_on(profile, key)
    base = calc_tdee(f, oggi)
    if not base:
        return None
    peso = num(f.get("peso"))
    kp = max(0, jround((num(passi if passi is not None else f.get("passi")) - steps_base(f.get("lavoro"))) * 0.0005 * peso))
    kw = sum(net_workout(num(s.get("kcal")), num(s.get("durata")), base, peso, is_forza(s)) for s in sessioni)
    return base + kp + kw


# ─── Formati ────────────────────────────────────────────────────────────
def it(n):
    return f"{jround(n):,}".replace(",", ".")


def hm(minuti):
    m = jround(minuti)
    return f"{m // 60} h {m % 60:02d} min"


def hmc(minuti):
    m = jround(minuti)
    return f"{m // 60}:{m % 60:02d}"


def blocco(icona, titolo, grande="", sotto="", righe=()):
    """Un blocco della mail: icona, titolo, numero grande, riga sotto, righe (etichetta, valore[, nota])."""
    return {"icona": icona, "titolo": titolo, "grande": str(grande), "sotto": sotto, "righe": list(righe)}


def giorno(d):
    return f"{GIORNI[d.weekday()]} {d.day} {MESI[d.month - 1]}"


def data_italiana(testo):
    """"15 maggio 2025" (doneDate della Bucket list) → date, oppure None."""
    m = re.search(r"(\d{1,2})\s+([a-zà]+)\s+(\d{4})", (testo or "").lower())
    if m and m[2] in MESI:
        try:
            return date(int(m[3]), MESI.index(m[2]) + 1, int(m[1]))
        except ValueError:
            return None
    return None


def zona_stress(v):
    return "rilassato" if v <= 25 else "normale" if v <= 50 else "medio" if v <= 79 else "alto"


def volume(r):
    tot = 0.0
    for e in r.get("es") or []:
        for s in e.get("s") or []:
            if isinstance(s, dict):
                s = [s.get("r", 0), s.get("k", 0), s.get("e", 0), s.get("c", 0), s.get("f", 0)]
            if len(s) > 4 and s[4]:
                continue
            tot += num(s[0] if s else 0) * num(s[1] if len(s) > 1 else 0)
    return tot


def chiavi_emozioni():
    """Nomi delle raccolte emozioni_entries/{emozione}/log: le emozioni della ruota (js/pages/mentale/data.js), come emoSafe di store.js.
    (L'elenco dei documenti "contenitore" non si può leggere con le regole, quindi si parte dalla ruota.)"""
    radice = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    out = subprocess.run(["node", "-e", "import('./js/pages/mentale/data.js').then(m => console.log(JSON.stringify(Object.keys(m.EMOTIONS))))"],
                         cwd=radice, capture_output=True, text=True, timeout=30, check=True).stdout
    return sorted({re.sub(r"[^a-zA-Z0-9_\u00C0-\u024F]", "_", k) for k in json.loads(out)})


def ts_giorno(ts):
    return datetime.fromtimestamp(num(ts) / 1000, TZ).date() if num(ts) > 0 else None


# ─── Il resoconto ───────────────────────────────────────────────────────
def resoconto(fs, oggi):
    lun = oggi - timedelta(days=oggi.weekday())
    sett = [lun + timedelta(days=i) for i in range(7)]
    keys = [d.isoformat() for d in sett if d <= oggi]
    fatti = [k for k in keys if k < oggi.isoformat()]       # giorni conclusi (lun–sab)
    k0 = keys[0]
    sez, conteggi = [], {}

    # dati comuni
    sg = fs.get("direction/salute_giorni")
    man = fs.get("direction/salute_manuale").get("days") or {}
    salute = dict(sg.get("days") or {})
    for k, m in man.items():                                  # come core/salute-merge.js: il valore a mano solo se manca quello dell'orologio
        w = dict(salute.get(k) or {})
        for c in ("sonnoMin", "passi", "bpmRiposo", "respiro", "stressMedio"):
            if (m or {}).get(c) is not None and not w.get(c):
                w[c] = m[c]
        salute[k] = w
    registro = [r for _, r in fs.lista("allenamenti_registro") if r.get("data")]
    medit = [r for _, r in fs.lista("meditation_sessions")]

    # 1 Bucket list
    sogni = [s for _, s in fs.lista("bucket_list") if s.get("done") and (d := data_italiana(s.get("doneDate"))) and lun <= d <= oggi]
    conteggi["sogni"] = len(sogni)
    sez.append(blocco("🌠", "Bucket list", len(sogni), "sogno realizzato" if len(sogni) == 1 else "sogni realizzati",
                      righe=[("✓ " + (s.get("title") or "Senza titolo"), "") for s in sogni]))

    # 2 Alimentazione
    mp = fs.get("macros/profiles")
    form = mp.get("tdeeForm") or {}
    if not num(form.get("peso")):
        prof = mp.get("profiles") or []
        i = mp.get("activeIdx")
        form = (prof[i].get("tdee") if isinstance(i, int) and 0 <= i < len(prof) else None) or {}
    profilo = fs.get("direction/profilo")
    profile = {**form, **{k: profilo[k] for k in ("sesso", "nascita", "nazione", "altezza", "lavoro") if profilo.get(k) not in (None, "")},
               "bilancia": sg.get("bilancia") or {}}
    ingerite, tdee, n_dia = 0, 0, 0
    for k in fatti:
        meals = fs.get(f"food_diary/{k}").get("meals") or []
        if not meals:
            continue
        kc = sum(num(m.get("kcal")) for m in meals)
        ses = [r for r in registro if r.get("data") == k]
        t = tdee_giorno(profile, k, (salute.get(k) or {}).get("passi"), ses, oggi)
        n_dia += 1
        ingerite += kc
        tdee = None if t is None or tdee is None else tdee + t
    conteggi["giorni_diario"] = n_dia
    giorni_dia = ("Giorni di diario", f"{n_dia} su {len(fatti)} (lun–sab)")
    if not n_dia:
        sez.append(blocco("🥗", "Alimentazione", "—", "nessun giorno di diario compilato da lunedì a sabato"))
    elif tdee is None:
        sez.append(blocco("🥗", "Alimentazione", it(ingerite), "kcal ingerite",
                          righe=[giorni_dia, ("TDEE", "non calcolabile: profilo incompleto")]))
    else:
        diff = ingerite - tdee
        sez.append(blocco("🥗", "Alimentazione", ("−" if diff < 0 else "+") + it(abs(diff)), "kcal di " + ("deficit" if diff < 0 else "surplus") + " rispetto al TDEE",
                          righe=[("Kcal ingerite", it(ingerite)), ("TDEE degli stessi giorni", it(tdee)),
                                 ("Media al giorno", ("−" if diff < 0 else "+") + it(abs(diff) / n_dia) + " kcal"), giorni_dia]))

    # 3 Allenamento
    allen = [r for r in registro if k0 <= r["data"] <= keys[-1] and num(r.get("durata")) >= MIN_ALLENAMENTO]
    conteggi["allenamenti"] = len(allen)
    sez.append(blocco("🏋️", "Allenamento", len(allen), f"{'allenamento' if len(allen) == 1 else 'allenamenti'} · {it(sum(num(r.get('durata')) for r in allen))} minuti"))

    # 4-5 Salute
    sonno = [num(salute[k].get("sonnoMin")) for k in keys if num((salute.get(k) or {}).get("sonnoMin")) > 0]
    passi = [num(salute[k].get("passi")) for k in fatti if num((salute.get(k) or {}).get("passi")) > 0]
    sez.append(blocco("😴", "Sonno", hmc(sum(sonno) / len(sonno)) + " h" if sonno else "—",
                      f"media a notte · {len(sonno)} {'notte' if len(sonno) == 1 else 'notti'}" if sonno else "nessun dato del sonno"))
    sez.append(blocco("👟", "Passi", it(sum(passi) / len(passi)) if passi else "—",
                      f"passi al giorno in media · {len(passi)} giorni (lun–sab)" if passi else "nessun dato dei passi"))

    # 6 Spiritualità
    med = [r for r in medit if (d := ts_giorno(r.get("ts"))) and lun <= d <= oggi]
    conteggi["meditazioni"] = len(med)
    sez.append(blocco("🧘", "Spiritualità", len(med), f"{'meditazione' if len(med) == 1 else 'meditazioni'} · {it(sum(num(r.get('totalMins')) for r in med))} minuti"))

    # 7 Armonia sociale
    fine = oggi + timedelta(days=7)
    comp = []
    for _, c in fs.lista("crm_contacts"):
        m = re.search(r"(\d{4}|-)-?(\d{2})-(\d{2})$", str(c.get("compleanno") or c.get("birthday") or "").strip())
        if not m:
            continue
        for anno in (oggi.year, oggi.year + 1):
            try:
                d = date(anno, int(m[2]), int(m[3]))
            except ValueError:
                continue
            if oggi <= d <= fine:
                nome = f"{c.get('nome') or ''} {c.get('cognome') or ''}".strip() or "Senza nome"
                nato = int(m[1]) if m[1].isdigit() else 0
                comp.append((d, nome, f"{anno - nato} anni" if 1900 < nato < anno else ""))
    comp.sort(key=lambda x: x[0])
    conteggi["compleanni"] = len(comp)
    sez.append(blocco("🎂", "Armonia sociale", sotto="" if comp else "nessun compleanno nei prossimi 7 giorni",
                      righe=[(n, giorno(d) + (f" · {a}" if a else "")) for d, n, a in comp]))

    # 8 Salute mentale
    dia = sum(1 for _, r in fs.lista("mental_diary") if k0 <= str(r.get("data") or "") <= keys[-1])
    emo = 0
    for eid in chiavi_emozioni():
        emo += sum(1 for _, r in fs.lista(f"emozioni_entries/{eid}/log") if (d := ts_giorno(r.get("ts"))) and lun <= d <= oggi)
    sto = sum(1 for s in (fs.get("salute_mentale/storia").get("sections") or [])
              for e in (s.get("entries") or []) if (d := ts_giorno(e.get("ts"))) and lun <= d <= oggi)
    conteggi["mentale"] = dia + emo + sto
    sez.append(blocco("💭", "Salute mentale", dia + emo + sto, "voce" if dia + emo + sto == 1 else "voci",
                      righe=[("Diario", str(dia)), ("Emozioni", str(emo)), ("Storia", str(sto))]))

    # 9 Record (solo nuovi migliori di sempre)
    storici = fs.get("direction/record_storici").get("voci") or {}

    def top_storico(tipo, f=1):
        v = [num(x.get("v")) * f for x in storici.values() if (x or {}).get("tipo") == tipo]
        return max(v) if v else 0

    giorni = [(k, v or {}) for k, v in salute.items()]
    log = [r for r in registro if num(r.get("durata")) >= MIN_ALLENAMENTO]
    medl = [(ts_giorno(r.get("ts")), num(r.get("totalMins"))) for r in medit]
    rec = []

    def record(nome, voci, fmt, basso=False, storico=0):
        """voci: [(giorno 'AAAA-MM-GG', valore)]; record se il migliore della settimana batte tutto il prima (e il record storico)."""
        voci = [(k, v) for k, v in voci if k and v > 0]
        dentro = [v for k, v in voci if k0 <= k <= keys[-1]]
        prima = [v for k, v in voci if k < k0]
        if not dentro or not prima:
            return
        b, p = (min(dentro), min(prima)) if basso else (max(dentro), max(prima))
        if (b < p) if basso else (b > p and b > storico):
            rec.append((nome, fmt(b), "prima " + fmt(p if basso else max(p, storico))))

    record("Giorno con più passi", [(k, num(v.get("passi"))) for k, v in giorni if k < oggi.isoformat()], lambda x: f"{it(x)} passi", storico=top_storico("passi"))
    record("Notte più lunga", [(k, num(v.get("sonnoMin"))) for k, v in giorni], hm, storico=top_storico("sonno", 60))
    record("Miglior punteggio del sonno", [(k, num(v.get("sonnoPunteggio"))) for k, v in giorni], lambda x: f"{it(x)}/100")
    record("Frequenza a riposo più bassa", [(k, num(v.get("bpmRiposo"))) for k, v in giorni], lambda x: f"{it(x)} bpm", basso=True)
    record("Frequenza massima", [(k, num(v.get("bpmMax"))) for k, v in giorni], lambda x: f"{it(x)} bpm")
    record("Allenamento più lungo", [(r["data"], num(r.get("durata"))) for r in log], lambda x: f"{it(x)} min", storico=top_storico("allenamento"))
    record("Allenamento con più kcal", [(r["data"], num(r.get("kcal"))) for r in log], lambda x: f"{it(x)} kcal")
    record("Più kg sollevati in una seduta", [(r["data"], volume(r)) for r in log], lambda x: f"{it(x)} kg")
    record("Meditazione più lunga", [(d.isoformat(), m) for d, m in medl if d], lambda x: f"{it(x)} min", storico=top_storico("meditazione"))
    conteggi["record"] = len(rec)
    if rec:
        sez.append(blocco("🏆", "Record della settimana", righe=rec))

    # 10 Stress
    st = [num(salute[k].get("stressMedio")) for k in keys if num((salute.get(k) or {}).get("stressMedio")) > 0]
    sm = jround(sum(st) / len(st)) if st else 0
    sez.append(blocco("🌿", "Stress", sm if st else "—", f"{zona_stress(sm)} · media della settimana" if st else "nessun dato dello stress"))

    return sez, conteggi, lun


def componi(sez, lun, oggi):
    FEEDBACK_URL = f"{APP}/weekly.html?w={(lun + timedelta(days=6)).isoformat()}"   # Weekly Check-in della stessa settimana
    titolo = f"{lun.day} {MESI[lun.month - 1]} – {oggi.day} {MESI[oggi.month - 1]} {oggi.year}"
    testo = ["RESOCONTO SETTIMANALE", titolo, ""]
    for b in sez:
        testo.append(b["titolo"].upper())
        if b["grande"]: testo.append(f"{b['grande']} {b['sotto']}".strip())
        elif b["sotto"]: testo.append(b["sotto"])
        testo += [" · ".join(x for x in r if x) for r in b["righe"]] + [""]
    testo += ["Com'è andata la settimana? Fai il check-in:", FEEDBACK_URL, "", f"Il Geco Zen · {APP}"]

    e = html.escape
    SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
    SERIF = "Georgia,'Times New Roman',serif"
    INK, MUTED, ACC, LINE = "#1c2a22", "#6e7f75", "#2f6f55", "#e7eee9"

    def riga(r):
        nota = f'<div style="font:12px/1.4 {SANS};color:{MUTED}">{e(r[2])}</div>' if len(r) > 2 and r[2] else ""
        return (f'<tr><td style="padding:8px 0;border-top:1px solid {LINE};font:15px/1.4 {SANS};color:{INK}">{e(r[0])}{nota}</td>'
                f'<td align="right" style="padding:8px 0;border-top:1px solid {LINE};font:600 15px/1.4 {SANS};color:{INK};white-space:nowrap">{e(r[1])}</td></tr>')

    def card(b):
        grande = (f'<div style="font:700 34px/1.1 {SANS};color:{INK};letter-spacing:-.5px;margin:10px 0 2px">{e(b["grande"])}</div>'
                  if b["grande"] else "")
        sotto = f'<div style="font:14px/1.4 {SANS};color:{MUTED}">{e(b["sotto"])}</div>' if b["sotto"] else ""
        righe = (f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px">{"".join(riga(r) for r in b["righe"])}</table>'
                 if b["righe"] else "")
        return (f'<tr><td style="padding:0 0 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
                f'style="background:#ffffff;border-radius:18px;border:1px solid {LINE}"><tr><td style="padding:18px 20px">'
                f'<table role="presentation" cellpadding="0" cellspacing="0"><tr>'
                f'<td style="width:40px;height:40px;border-radius:12px;background:linear-gradient(135deg,#e3f1e8,#e6eef8);text-align:center;font-size:22px;line-height:40px">{b["icona"]}</td>'
                f'<td style="padding-left:12px;font:700 12px/1 {SANS};letter-spacing:1.4px;text-transform:uppercase;color:{ACC}">{e(b["titolo"])}</td></tr></table>'
                f'{grande}{sotto}{righe}</td></tr></table></td></tr>')

    corpo = (f'<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f1f5f2">'
             f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f2"><tr><td align="center" style="padding:24px 12px">'
             f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">'
             f'<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
             f'style="border-radius:22px;background:#2f6f55;background-image:linear-gradient(135deg,#2f6f55 0%,#3f7f8f 60%,#6a8fb8 100%)">'
             f'<tr><td style="padding:30px 24px 28px">'
             f'<div style="font:700 12px/1 {SANS};letter-spacing:2px;text-transform:uppercase;color:#d6ebe0">🦎 Il Geco Zen</div>'
             f'<div style="font:700 30px/1.15 {SERIF};color:#ffffff;margin:14px 0 6px">Resoconto Settimanale</div>'
             f'<div style="font:15px/1.4 {SANS};color:#e4f0ea">{e(titolo)}</div></td></tr></table></td></tr>'
             f'{"".join(card(b) for b in sez)}'
             f'<tr><td style="padding:8px 0 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{INK};border-radius:18px">'
             f'<tr><td align="center" style="padding:22px 20px">'
             f'<div style="font:700 19px/1.3 {SERIF};color:#ffffff;margin:0 0 6px">Com\'è andata la settimana?</div>'
             f'<div style="font:14px/1.4 {SANS};color:#c9d6ce;margin:0 0 16px">Cinque minuti per fermarti e fare il punto.</div>'
             f'<a href="{e(FEEDBACK_URL)}" style="display:inline-block;background:#ffffff;color:{INK};text-decoration:none;font:700 15px/1 {SANS};'
             f'padding:14px 26px;border-radius:999px">Fai il check-in →</a></td></tr></table></td></tr>'
             f'<tr><td align="center" style="padding:18px 0 0;font:12px/1.5 {SANS};color:{MUTED}">'
             f'<a href="{APP}" style="color:{MUTED};text-decoration:underline">Apri Il Geco Zen</a></td></tr>'
             f'</table></td></tr></table></body></html>')
    return "\n".join(testo), corpo


def main():
    uid = os.environ["FIREBASE_UID"]
    forza = os.environ.get("FORZA") == "1"
    cfg = http("GET", f"{APP}/__/firebase/init.json")
    token = http("POST", f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={cfg['apiKey']}",
                 {"email": SYNC_EMAIL, "password": os.environ["ZEPP_SYNC_PASSWORD"], "returnSecureToken": True})["idToken"]
    fs = Fs(token, uid)
    now = datetime.now(TZ)
    oggi = now.date()
    if not forza:
        if oggi.weekday() != 6 or now.hour < ORA_INVIO:
            print(f"Non è domenica dopo le {ORA_INVIO}: niente da fare", flush=True)
            return
        if fs.get("direction/resoconto_mail").get("ultima") == oggi.isoformat():
            print("Resoconto di questa settimana già inviato", flush=True)
            return

    sez, conteggi, lun = resoconto(fs, oggi)
    print("Conteggi: " + ", ".join(f"{k} {v}" for k, v in conteggi.items()), flush=True)

    box = fs.get("direction/mail_gmail")
    user, pw = (box.get("user") or "").strip(), (box.get("pass") or "").replace(" ", "")
    if not user or not pw:
        raise SystemExit("Casella Gmail non impostata nell'app (Personal brand → ⋯ → Mail)")
    dest = (fs.get("direction/profilo").get("email") or "").strip() or user
    testo, corpo = componi(sez, lun, oggi)
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = f"Il Geco Zen <{user}>", dest, "Resoconto Settimanale"
    msg.set_content(testo)
    msg.add_alternative(corpo, subtype="html")
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30) as s:
        s.login(user, pw)
        s.send_message(msg)
    print("Mail inviata" + (" (prova)" if forza else ""), flush=True)
    if not forza:
        http("PATCH", f"{DOCS}/users/{uid}/direction/resoconto_mail?updateMask.fieldPaths=ultima",
             {"fields": {"ultima": {"stringValue": oggi.isoformat()}}}, token)


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as e:
        # 403 = regole di Firestore non ancora pubblicate: niente run rossi finché non lo sono
        if "HTTP 403" in str(e):
            print("Permessi non ancora attivi (regole Firestore da pubblicare): salto ·", str(e).replace(os.environ.get("FIREBASE_UID", "-"), "{uid}"), flush=True)
        else:
            raise
