#!/usr/bin/env python3
"""
Compilation nocturne SWGOH.

Sources :
  - Comlink (swgoh-utils), lancé comme service Docker par GitHub Actions :
    classements GAC, meilleures guildes de raid, profils joueurs (mods).
  - swgoh.gg /gac/counters/ (page autorisée aux robots) : défenses GAC les plus vues.

Sorties dans data/ :
  status.json, units.json, mods.json, meta.json, joueurs/<code>.json
"""
import concurrent.futures as cf
import datetime as dt
import json
import os
import re
import statistics
import sys
import time
from collections import Counter, defaultdict

import requests

COMLINK = os.environ.get("COMLINK_URL", "http://localhost:3000").rstrip("/")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
CFG = json.load(open(os.path.join(ROOT, "config.json"), encoding="utf-8"))
SESSION = requests.Session()
WARN = []

# ---------------------------------------------------------------- constantes
SETS = {1: "Santé", 2: "Attaque", 3: "Défense", 4: "Vitesse",
        5: "Chances de coup critique", 6: "Dégâts critiques", 7: "Pouvoir", 8: "Ténacité"}
SET_SIZE = {1: 2, 2: 4, 3: 2, 4: 4, 5: 2, 6: 4, 7: 2, 8: 2}
STATS = {1: "Santé", 5: "Vitesse", 16: "Dégâts critiques %", 17: "Pouvoir %", 18: "Ténacité %",
         28: "Protection", 41: "Attaque", 42: "Défense", 48: "Attaque %", 49: "Défense %",
         52: "Précision %", 53: "Chances de coup critique %", 54: "Évitement des critiques %",
         55: "Santé %", 56: "Protection %"}
PCT = {16, 17, 18, 48, 49, 52, 53, 54, 55, 56}
# valeur maximale approximative d'un jet de secondaire (mod 6 points) : sert à classer les priorités
ROLL = {5: 6.0, 41: 46.0, 48: 0.56, 17: 2.25, 18: 2.25, 53: 2.25, 1: 428.0, 55: 1.13,
        28: 830.0, 56: 2.33, 42: 9.5, 49: 1.7}
GAC_OMI = {9, 15}       # Grand Arena (toutes) + GAC 5v5 seulement
RAID_OMI = {4}          # raids de guilde
RAIDS = {"rancor": "La Fosse", "rancor_challenge": "La Fosse (défi)", "aat": "Destruction du TB-TT",
         "sith_raid": "Triumvirat Sith", "kraytdragon": "Dragon krayt", "speederbike": "Poursuite en speeder",
         "naboo": "Bataille de Naboo", "order66": "Ordre 66", "endor": "Endor"}


def log(msg):
    print(f"[{dt.datetime.now(dt.timezone.utc):%H:%M:%S}] {msg}", flush=True)


def warn(msg):
    WARN.append(msg)
    log("ATTENTION : " + msg)


def post(endpoint, body, timeout=180, tries=4):
    for i in range(tries):
        try:
            r = SESSION.post(f"{COMLINK}/{endpoint}", json=body, timeout=timeout)
            if r.status_code == 200:
                return r.json()
            if r.status_code == 400 and "not found" in r.text:
                return None
            log(f"/{endpoint} HTTP {r.status_code} : {r.text[:200]}")
        except Exception as e:  # noqa
            log(f"/{endpoint} erreur : {e}")
        time.sleep(2 * (i + 1))
    return None


def shape(obj, depth=0):
    """Description courte d'une réponse, pour le journal (aide au dépannage)."""
    if depth > 2:
        return "…"
    if isinstance(obj, dict):
        return "{" + ", ".join(f"{k}: {shape(v, depth + 1)}" for k, v in list(obj.items())[:12]) + "}"
    if isinstance(obj, list):
        return f"[{len(obj)}× {shape(obj[0], depth + 1) if obj else ''}]"
    return type(obj).__name__


def find_dicts(obj, pred):
    out = []
    if isinstance(obj, dict):
        if pred(obj):
            out.append(obj)
        for v in obj.values():
            out += find_dicts(v, pred)
    elif isinstance(obj, list):
        for v in obj:
            out += find_dicts(v, pred)
    return out


def uniq(seq):
    seen, out = set(), []
    for x in seq:
        if x and x not in seen:
            seen.add(x)
            out.append(x)
    return out


def wait_comlink():
    log(f"Attente de Comlink sur {COMLINK}…")
    for _ in range(90):
        try:
            r = SESSION.post(f"{COMLINK}/metadata", json={}, timeout=15)
            if r.status_code == 200:
                return r.json()
        except Exception:
            pass
        time.sleep(4)
    raise SystemExit("Comlink ne répond pas.")


# ---------------------------------------------------------------- données du jeu
def load_game(meta):
    gv = meta["latestGamedataVersion"]
    lv = meta["latestLocalizationBundleVersion"]
    log(f"Données du jeu {gv}")
    gd = post("data", {"payload": {"version": gv, "includePveUnits": False,
                                   "items": str(137438953472 + 4 + 2097152)}, "enums": False}, timeout=900) or {}
    loc = post("localization", {"payload": {"id": f"{lv}:FRE_FR"}, "unzip": True}, timeout=600) or {}
    text = ""
    for v in loc.values():
        if isinstance(v, str) and "|" in v and len(v) > len(text):
            text = v
    names = {}
    for line in text.splitlines():
        if "|" in line and not line.startswith("#"):
            k, v = line.split("|", 1)
            names[k] = re.sub(r"\[[^\]]*\]", "", v).replace("\\n", " ").strip()
    log(f"{len(names)} textes FR, {len(gd.get('units', []))} entrées d'unités, {len(gd.get('skill', []))} compétences")

    units = {}
    for u in gd.get("units", []):
        if u.get("combatType") not in (1, "CHARACTER"):
            continue
        if not (u.get("rarity") == 7 or str(u.get("id", "")).endswith("SEVEN_STAR")):
            continue
        if u.get("obtainable") is False:
            continue
        b = u.get("baseId")
        if not b:
            continue
        thumb = u.get("thumbnailName") or ""
        units[b] = {
            "nom": names.get(u.get("nameKey"), b),
            "img": f"https://game-assets.swgoh.gg/textures/{thumb}.png" if thumb else "",
            "gl": bool(u.get("legend")),
        }
    abil = {a.get("id"): names.get(a.get("nameKey")) for a in gd.get("ability", [])}
    if gd.get("skill"):
        log("Exemple de compétence : " + json.dumps({k: v for k, v in gd["skill"][0].items() if k != "tier"})[:600])
    skills = {}
    for s in gd.get("skill", []):
        tiers = s.get("tier") or []
        omi = next((i for i, t in enumerate(tiers) if t.get("isOmicronTier")), None)
        skills[s.get("id")] = {"mode": s.get("omicronMode") or 0, "omi": omi,
                               "nom": abil.get(s.get("abilityReference")) or names.get(s.get("nameKey"), s.get("id"))}
    return units, skills


# ---------------------------------------------------------------- joueurs
def stat_of(st):
    s = st.get("stat", st) if isinstance(st, dict) else {}
    sid = int(s.get("unitStatId") or 0)
    if s.get("statValueDecimal") is not None:
        v = float(s["statValueDecimal"]) / 1e4
    elif s.get("unscaledDecimalValue") is not None:
        v = float(s["unscaledDecimalValue"]) / 1e8
    else:
        v = 0.0
    if sid in PCT:
        v *= 100
    return sid, round(v, 2)


def parse_player(p, skills):
    """Profil Comlink -> forme compacte."""
    roster = p.get("rosterUnit") or []
    raws = [int(str(m.get("definitionId", "000"))[2]) for u in roster for m in (u.get("equippedStatMod") or [])
            if len(str(m.get("definitionId", ""))) >= 3]
    offset = 1 if 0 in raws else 0
    units = {}
    for u in roster:
        base = str(u.get("definitionId", "")).split(":")[0]
        mods = []
        for m in u.get("equippedStatMod") or []:
            d = str(m.get("definitionId", ""))
            if len(d) < 3:
                continue
            sec = []
            for s in m.get("secondaryStat") or []:
                sid, v = stat_of(s)
                sec.append([sid, v, int(s.get("statRolls") or 1)])
            mods.append({"slot": int(d[2]) + offset, "set": int(d[0]), "pips": int(d[1]),
                         "lvl": int(m.get("level") or 0), "tier": int(m.get("tier") or 0),
                         "pri": list(stat_of(m.get("primaryStat") or {})), "sec": sec})
        omis = []
        for sk in u.get("skill") or []:
            info = skills.get(sk.get("id"))
            if info and info["omi"] is not None and int(sk.get("tier") or 0) >= info["omi"]:
                omis.append(sk.get("id"))
        relic = int((u.get("relic") or {}).get("currentTier") or 0)
        units[base] = {"etoiles": int(u.get("currentRarity") or 0), "gear": int(u.get("currentTier") or 0),
                       "relic": max(0, relic - 2), "niveau": int(u.get("currentLevel") or 0),
                       "mods": sorted(mods, key=lambda x: x["slot"]), "omicrons": omis}
    rating = 0
    for r in find_dicts(p.get("playerRating") or {}, lambda d: "skillRating" in d):
        rating = int(r.get("skillRating") or 0)
    league = ""
    for r in find_dicts(p.get("playerRating") or {}, lambda d: "leagueId" in d):
        league = str(r.get("leagueId"))
    arena = []
    for prof in p.get("pvpProfile") or []:
        if prof.get("tab") not in (1, "SQUAD", None):
            continue
        cells = find_dicts(prof, lambda d: "unitDefId" in d)
        if not cells:
            continue
        lead = next((c for c in cells if c.get("squadUnitType") in (2, "UNITTYPELEADER")), None) \
            or min(cells, key=lambda c: c.get("cellIndex", 0))
        arena = [str(lead["unitDefId"]).split(":")[0]] + sorted(
            str(c["unitDefId"]).split(":")[0] for c in cells if c is not lead)
        break
    return {"nom": p.get("name"), "code": str(p.get("allyCode") or ""), "id": p.get("playerId"),
            "guilde": p.get("guildName") or "", "guildeId": p.get("guildId") or "",
            "skill": rating, "ligue": league, "arene": arena, "unites": units}


def fetch_players(ids, skills, key="playerId"):
    out = {}

    def one(pid):
        r = post("player", {"payload": {key: pid}, "enums": False}, timeout=60, tries=3)
        return pid, (parse_player(r, skills) if r and r.get("rosterUnit") is not None else None)

    with cf.ThreadPoolExecutor(CFG.get("threads", 8)) as ex:
        for i, (pid, prof) in enumerate(ex.map(one, ids), 1):
            if prof:
                out[pid] = prof
            if i % 100 == 0:
                log(f"  {i}/{len(ids)} profils")
    return out


def player_ids_in(resp):
    # entrées joueur : elles ont un niveau ou une cote ; les guildes imbriquées n'en ont pas
    found = find_dicts(resp, lambda d: ("playerId" in d or "id" in d) and ("name" in d or "playerName" in d)
                       and ("level" in d or "playerRating" in d or "pvpStatus" in d))
    return uniq(str(d.get("playerId") or d.get("id")) for d in found)


# ---------------------------------------------------------------- pools
def pool_gac(skills):
    target = CFG.get("taille_pool_gac", 500)
    ids = []
    for div in (25, 20, 15, 10, 5):
        r = post("getLeaderboard", {"payload": {"leaderboardType": 6, "league": 100, "division": div}, "enums": False})
        if div == 25:
            log("Forme du classement Kyber : " + shape(r))
            ent = find_dicts(r, lambda d: "name" in d)
            if ent:
                log("Exemple d'entrée : " + json.dumps(ent[0])[:600])
        ids += player_ids_in(r)
    ids = uniq(ids)
    log(f"Classement Kyber officiel : {len(ids)} joueurs")
    profiles = fetch_players(ids, skills)

    if len(profiles) < target:
        extra = kyber_bracket_players(set(ids))
        if extra:
            more = fetch_players(extra, skills)
            ranked = sorted(more.values(), key=lambda p: -p["skill"])
            for p in ranked[: target - len(profiles)]:
                profiles[p["id"] or p["code"]] = p
    log(f"Pool GAC : {len(profiles)} joueurs")
    return list(profiles.values())[:target]


def kyber_bracket_players(exclude):
    ev = post("getEvents", {"enums": False}) or {}
    now = time.time() * 1000
    inst_id = None
    for e in find_dicts(ev, lambda d: d.get("type") in (10, "TERRITORY_TOURNAMENT") and "instance" in d):
        for ins in e.get("instance") or []:
            if float(ins.get("startTime") or 0) <= now <= float(ins.get("endTime") or 0):
                inst_id = f"{e.get('id')}:{ins.get('id')}"
    if not inst_id:
        log("Pas de GAC en cours : pas de brackets Kyber supplémentaires.")
        return []
    log(f"GAC en cours ({inst_id}) : lecture des brackets Kyber")
    ids, empty = [], 0
    for n in range(CFG.get("brackets_kyber_max", 90)):
        r = post("getLeaderboard", {"payload": {"leaderboardType": 4, "eventInstanceId": inst_id,
                                                "groupId": f"{inst_id}:KYBER:{n}"}, "enums": False}, tries=2)
        got = [i for i in player_ids_in(r) if i not in exclude]
        empty = 0 if got else empty + 1
        if empty >= 5:
            break
        ids += got
    return uniq(ids)


def pool_raids(skills):
    target = CFG.get("taille_pool_raids", 500)
    guilds = []
    for offset in (0, 1):
        r = post("getGuildLeaderboard", {"payload": {"leaderboardId": [{"leaderboardType": 0, "monthOffset": offset}],
                                                     "count": 40}, "enums": False})
        log("Forme du classement des guildes : " + shape(r))
        guilds = uniq(str(d.get("id")) for d in find_dicts(r, lambda d: "id" in d and "name" in d))
        if len(guilds) >= 10:
            break
    log(f"{len(guilds)} meilleures guildes de raid")
    ids, raid_ids, gnames = [], Counter(), []
    for gid in guilds:
        if len(ids) >= target:
            break
        r = post("guild", {"payload": {"guildId": gid, "includeRecentGuildActivityInfo": True}, "enums": False}) or {}
        g = r.get("guild", r)
        gnames.append((g.get("profile") or {}).get("name") or gid)
        ids += [m.get("playerId") for m in g.get("member") or [] if m.get("playerId")]
        for rr in g.get("recentRaidResult") or []:
            if rr.get("raidId"):
                raid_ids[str(rr["raidId"])] += 1
    ids = uniq(ids)[:target]
    profiles = fetch_players(ids, skills)
    log(f"Pool raids : {len(profiles)} joueurs")
    return list(profiles.values()), raid_ids, gnames


# ---------------------------------------------------------------- statistiques
def combo_of(mods):
    cnt = Counter(m["set"] for m in mods)
    full = []
    for s, c in cnt.items():
        full += [s] * (c // SET_SIZE[s])
    full.sort(key=lambda s: (-SET_SIZE[s], s))
    return "-".join(map(str, full)) if full else "0"


def mod_speed(mods):
    return sum(v for m in mods for sid, v, _ in m["sec"] if sid == 5) + \
        sum(m["pri"][1] for m in mods if m["pri"][0] == 5)


def sec_totals(mods):
    t = defaultdict(float)
    for m in mods:
        for sid, v, _ in m["sec"]:
            t[sid] += v
    return t


def aggregate(players, units):
    acc = defaultdict(lambda: {"n": 0, "combos": Counter(), "prim": defaultdict(Counter),
                               "sec": defaultdict(list), "speed": [], "pips6": 0, "nmods": 0})
    for p in players:
        for base, u in p["unites"].items():
            if base not in units or len(u["mods"]) != 6:
                continue
            a = acc[base]
            a["n"] += 1
            a["combos"][combo_of(u["mods"])] += 1
            for m in u["mods"]:
                a["prim"][m["slot"]][m["pri"][0]] += 1
                a["nmods"] += 1
                a["pips6"] += m["pips"] >= 6
            t = sec_totals(u["mods"])
            for sid in ROLL:
                a["sec"][sid].append(t.get(sid, 0.0))
            a["speed"].append(mod_speed(u["mods"]))
    out = {}
    for base, a in acc.items():
        n = a["n"]
        if n < 5:
            continue
        sec = []
        for sid, vals in a["sec"].items():
            avg = sum(vals) / n
            sec.append({"stat": sid, "moy": round(avg, 2), "med": round(statistics.median(vals), 2),
                        "jets": round(avg / ROLL[sid], 2)})
        sec.sort(key=lambda x: -x["jets"])
        out[base] = {
            "n": n,
            "sets": [{"combo": c, "pct": round(100 * k / n)} for c, k in a["combos"].most_common(5)],
            "prim": {str(sl): [{"stat": s, "pct": round(100 * k / n)} for s, k in c.most_common(4)]
                     for sl, c in sorted(a["prim"].items())},
            "sec": sec[:8],
            "vitesse": {"med": round(statistics.median(a["speed"])), "p75": round(sorted(a["speed"])[int(.75 * (n - 1))]),
                        "p25": round(sorted(a["speed"])[int(.25 * (n - 1))])},
            "pct6": round(100 * a["pips6"] / max(1, a["nmods"])),
        }
    return out


def meta_of(players, units, skills, omi_modes):
    n = max(1, len(players))
    own, r7, relics, omi, teams, leads = Counter(), Counter(), defaultdict(list), Counter(), Counter(), Counter()
    for p in players:
        for base, u in p["unites"].items():
            if base not in units or u["etoiles"] < 7:
                continue
            own[base] += 1
            r7[base] += u["relic"] >= 7
            relics[base].append(u["relic"])
            for sk in u["omicrons"]:
                if skills.get(sk, {}).get("mode") in omi_modes:
                    omi[(base, sk)] += 1
        if p.get("arene"):
            teams["|".join(p["arene"])] += 1
            leads[p["arene"][0]] += 1
    invest = sorted(own, key=lambda b: (-r7[b], -own[b]))[:40]
    return {
        "joueurs": len(players),
        "investis": [{"unite": b, "possede": round(100 * own[b] / n), "r7": round(100 * r7[b] / n),
                      "relicMoy": round(sum(relics[b]) / len(relics[b]), 1)} for b in invest],
        "gl": sorted([{"unite": b, "possede": round(100 * own[b] / n)} for b in own if units[b]["gl"]],
                     key=lambda x: -x["possede"]),
        "omicrons": [{"unite": b, "competence": skills.get(s, {}).get("nom", s), "pct": round(100 * k / n)}
                     for (b, s), k in omi.most_common(25)],
        "equipesArene": [{"equipe": t.split("|"), "pct": round(100 * k / n, 1)} for t, k in teams.most_common(15)],
        "chefsArene": [{"unite": b, "pct": round(100 * k / n, 1)} for b, k in leads.most_common(10)],
    }


def gac_counters_swgohgg():
    """Défenses GAC 5v5 les plus vues sur swgoh.gg (page autorisée par robots.txt). Facultatif."""
    try:
        from bs4 import BeautifulSoup
        r = requests.get("https://swgoh.gg/gac/counters/", timeout=40, headers={
            "User-Agent": "Mozilla/5.0 (compatible; swgoh-mods personal app; nightly, 1 req/day)",
            "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8"})
        if r.status_code != 200:
            warn(f"Défenses GAC de swgoh.gg non lues cette nuit (HTTP {r.status_code}).")
            return None
        soup = BeautifulSoup(r.text, "html.parser")
        title = ""
        m = re.search(r"Season\s+\d+\s*·\s*5v5", soup.get_text(" "))
        if m:
            title = m.group(0).replace("Season", "Saison")
        rows = []
        for tr in soup.find_all("tr"):
            cells = [c.get_text(" ", strip=True) for c in tr.find_all(["td", "th"])]
            cells = [c for c in cells if c]
            win = next((c for c in reversed(cells) if re.fullmatch(r"\d{1,3}\s?%", c)), None)
            seen = next((c for c in cells if re.fullmatch(r"[\d.,]+\s?[KkM]?", c) and not re.fullmatch(r"\d{1,2}", c)), None)
            name = next((c for c in cells if re.search(r"[A-Za-z]{3}", c) and "%" not in c), None)
            if win and seen and name:
                rows.append({"chef": re.sub(r"^\d+\s*", "", name), "vus": seen, "victoires": win})
        return {"titre": title, "defenses": rows[:25]} if rows else None
    except Exception as e:  # noqa
        log(f"swgoh.gg non lu : {e}")
        warn("Défenses GAC de swgoh.gg non lues cette nuit (le reste est à jour).")
        return None


# ---------------------------------------------------------------- principal
def dump(name, obj):
    path = os.path.join(DATA, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def main():
    t0 = time.time()
    meta = wait_comlink()
    units, skills = load_game(meta)
    if not units:
        raise SystemExit("Données du jeu vides.")
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes")

    # profils personnels
    perso = []
    for code in CFG.get("joueurs", []):
        r = post("player", {"payload": {"allyCode": str(code)}, "enums": False}, timeout=60)
        if not r:
            warn(f"Profil {code} introuvable.")
            continue
        p = parse_player(r, skills)
        p["code"] = str(code)
        p["genere"] = now
        dump(f"joueurs/{code}.json", p)
        perso.append({"code": str(code), "nom": p["nom"], "guilde": p["guilde"]})
        log(f"Profil {code} : {p['nom']} ({len(p['unites'])} unités)")
        log("pvpProfile : " + json.dumps(r.get("pvpProfile"))[:700])
        # contrôle : le carré doit toujours avoir Attaque % en principale
        sq = [m["pri"][0] for u in p["unites"].values() for m in u["mods"] if m["slot"] == 1]
        if sq and Counter(sq).most_common(1)[0][0] != 48:
            warn("Emplacements de mods inattendus (carré ≠ Attaque %) : vérifier le décodage.")

    if os.environ.get("DIAG"):
        pool_gac_sample = post("getLeaderboard", {"payload": {"leaderboardType": 6, "league": 100, "division": 25}, "enums": False})
        ent = find_dicts(pool_gac_sample, lambda d: "name" in d)
        log("DIAG entrée classement : " + json.dumps(ent[:2])[:1200])
        raise SystemExit(0)
    gac = pool_gac(skills)
    raids, raid_ids, gnames = pool_raids(skills)

    dump("units.json", units)
    dump("mods.json", {"genere": now, "pools": {
        "gac": {"joueurs": len(gac), "unites": aggregate(gac, units)},
        "raids": {"joueurs": len(raids), "unites": aggregate(raids, units)}}})
    meta_gac = meta_of(gac, units, skills, GAC_OMI)
    meta_gac["swgohgg"] = gac_counters_swgohgg()
    meta_raids = meta_of(raids, units, skills, RAID_OMI)
    meta_raids["raidsJoues"] = [{"raid": RAIDS.get(k.lower(), k), "guildes": v} for k, v in raid_ids.most_common()]
    meta_raids["guildes"] = gnames
    dump("meta.json", {"genere": now, "gac": meta_gac, "raids": meta_raids})

    ok = len(gac) > 50 and len(raids) > 50
    if not ok:
        warn("Pools trop petits : résultat peu fiable.")
    dump("status.json", {"genere": now, "ok": ok, "joueurs": perso, "pools": {"gac": len(gac), "raids": len(raids)},
                         "duree_min": round((time.time() - t0) / 60, 1), "alertes": WARN})
    log(f"Terminé en {(time.time() - t0) / 60:.1f} min")
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
