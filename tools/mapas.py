"""
The maps of the campaign: the Roll20 export (a zip of page images) → assets/mapas/<pasta>/<nome>.webp, a thumbnail per
scene and src/data/mapas.json (the compendium Mapas, tools/build.mjs). Run it again only to recreate them:

    python -I tools/mapas.py path/to/cef9e8bf-7bfd-4c01-9cd7-2827a05c7ed0.zip

Every scene is listed below by hand (the folder, the name, the background and the loose pieces of the Roll20 page, which
go in as hidden tiles for the GM to place). Grid: detected where the image repeats a square pattern clearly; otherwise 20
squares across the shorter side (adjust in Foundry with Configurar Grade). Illustrations and world maps are gridless.
Needs Pillow and numpy.
"""
import hashlib
import io
import json
import os
import re
import sys
import unicodedata
import zipfile

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets", "mapas")
OUT = os.path.join(ROOT, "src", "data", "mapas.json")
GRID = 100  # px per square in Foundry: the scene is scaled so that one square is GRID wide

INST = "Instituto V.A.R.E.T.A.A."
I_COMUM, I_AULA, I_PROF, I_TREINO = [INST, "Áreas Comuns"], [INST, "Salas de Aula"], [INST, "Salas e Escritórios dos Professores"], [INST, "Treinamento"]
ARENA = ["Arenas e Torneios"]
RADIA = ["Radiata e Florestas de Radia"]
BESNA = ["Besna"]
DESERTO = ["Deserto"]
CIDADE = ["Cidades e Lugares"]
TEMPLO = ["Templos e Santuários"]
NATUREZA = ["Florestas e Covis"]
MUNDO = ["Mapas do Mundo"]
ARTE = ["Ilustrações e Cenas"]

def copia(s):
    return f"Cópia de {s}"

def serie(prefix, a, b, ext="png"):
    return [f"{prefix} - {i:02d}.{ext}" for i in range(a, b + 1)]

# (folder, scene name, background, loose pieces, kind) — kind: battle | world | art
SCENES = [
    # Instituto: common areas
    (I_COMUM, "Entrada", "Entrada.jpg", [], "battle"),
    (I_COMUM, "Vestíbulo", "Vestíbulo.jpg", [], "battle"),
    (I_COMUM, "Hall", "Hall.jpg", [], "battle"),
    (I_COMUM, "Hall (2)", "Hall (2).jpg", [], "battle"),
    (I_COMUM, "Corredor das Memórias", "Corredor Memórias.png", [], "battle"),
    (I_COMUM, "Refeitório", "Refeitório.jpg", [], "battle"),
    (I_COMUM, "Sacada do Instituto", "Sacada do Instituto.png", [], "battle"),
    (I_COMUM, "Biblioteca", "Library.jpg", [], "battle"),
    (I_COMUM, "Sala de Reuniões", "Meeting Room.png", [], "battle"),
    (I_COMUM, "Enfermaria 1", "Enfermaria - 01.png", [], "battle"),
    (I_COMUM, "Enfermaria 2", "Enfermaria - 02.png", [], "battle"),
    (I_COMUM, "Quartos", "Quartos.jpg", [], "battle"),  # = Meninas Quartos.jpg
    # Instituto: classrooms
    (I_AULA, "Sala Clássica", "Sala Clássica.jpg", [], "battle"),
    (I_AULA, "Sala Seminário", "Sala Seminário.jpg", [], "battle"),
    (I_AULA, "Sala de Estudos", "Sala de Estudos.jpg", [], "battle"),
    (I_AULA, "Sala Jardineira", "Sala Jardineira.png", [], "battle"),
    (I_AULA, "Sala de Aula Árvore", "Sala de Aula Árvore.png", [], "battle"),
    (I_AULA, "Sala de Aula da Faragonda", "Sala de Aula Faragonda.png", [], "battle"),
    (I_AULA, "Sala de Mesalfos", "Sala Mesalfos.png", [], "battle"),
    (I_AULA, "Laboratório das Hortênsias", "Laboratório das Hortências.png", [], "battle"),
    (I_AULA, "Sala de Aula do Jekill", "Eldoria - Jekill Classroom.png", [], "battle"),
    # Instituto: the teachers' rooms and offices
    (I_PROF, "Sala do Bamvroz", "Bamvros Room.png", [], "battle"),
    (I_PROF, "Dojo do Kanesada", "Dojo - Kanesada.png", [], "battle"),
    (I_PROF, "Dojo do Kanesada (interior)", "Dojo In - Kanesada.png", [], "battle"),
    (I_PROF, "Escritório da Faragonda", "Office Faragonda.png", [], "battle"),
    (I_PROF, "Acervo da Madame Prudaj", "Prudaj Acervo Room.png", [], "battle"),
    (I_PROF, "Sala da Viridea 1", "Sala da Viridea - 01.png", [], "battle"),
    (I_PROF, "Sala da Viridea 2", "Sala da Viridea - 02.png", [], "battle"),
    (I_PROF, "Sala da Viridea 3", "Sala da Viridea - 03.png", [], "battle"),
    (I_PROF, "Sala da Iridessa", "Sala de Iridessa.png", [], "battle"),
    (I_PROF, "Sala do Voltenbrig", "Sala do Voltenbrig.png", [], "battle"),
    (I_PROF, "Templo do Voltenbrig", "Templo Voltenbrig.png", [copia("Templo Voltenbrig.png")], "battle"),
    (I_PROF, "Escritório do Jekill", "Eldoria - Jekill Office.png", [], "battle"),
    (I_PROF, "Escritório", "Escritório.png", [], "battle"),
    (I_PROF, "Escritório sem Dono", "Escritório - Sem dono.png", [], "battle"),
    (I_PROF, "Office", "Office.png", [], "battle"),
    # Instituto: training
    (I_TREINO, "Áreas de Teste", "Áreas de Teste.webp", [], "battle"),
    (I_TREINO, "Floresta de Treinamento", "Floresta de Treimento - 01.webp", ["Floresta de Treimento - 02.webp"], "battle"),
    (I_TREINO, "Portal da Floresta dos Mesalfos", "Portal do Mesalfos Forest.png", [], "battle"),
    # Arenas
    (ARENA, "Arena", "Arena.jpg", [], "battle"),
    (ARENA, "Arena Celestial", "Arena Celestial.png", [], "battle"),
    (ARENA, "Arena dos Elementos", "Arena Elements.jpg", [], "battle"),
    (ARENA, "Arena do Submundo", "Arena do Submundo.webp", [], "battle"),
    (ARENA, "Arena das Quatro Regiões", "Four Regions Arena.png", [], "battle"),
    (ARENA, "Coliseu 1", "Coliseu - 01.jpg", [], "battle"),
    (ARENA, "Coliseu 2", "Coliseu - 02.jpg", [], "battle"),
    (ARENA, "Coliseu 3", "Coliseu - 03.jpg", [], "battle"),
    (ARENA, "Shiranui", "Shiranui.png", [], "battle"),
    (ARENA, "Provação de Shiranui", "Shiranui Trial.png", [], "battle"),
    (ARENA, "Batalha Espacial", "Space Battle.jpg", [], "battle"),
    # Radiata and the forests of Radia
    (RADIA, "Radiata", "Radiata.jpg", [], "battle"),
    (RADIA, "Radiata — Floresta da Ponte", "Radiata Floresta Ponte.jpg", [], "battle"),
    (RADIA, "Teatro Vancoor 1", "Radia - Teatro Vancoor - 01.jpg", [], "battle"),
    (RADIA, "Teatro Vancoor 2", "Radia - Teatro Vancoor - 02.jpg", [], "battle"),
    (RADIA, "Criaturas Misteriosas (estalagem)", "Radia - Criaturas Misteriosas - 01.jpg", ["Radia - Criaturas Misteriosas - 02.jpg"], "battle"),
    (RADIA, "Criaturas Misteriosas — Frente", "Criaturas Misteriosas New - Frente.jpg", [], "battle"),
    (RADIA, "Criaturas Misteriosas — Dia", "Criaturas Misteriosas New - 01.jpg", [], "battle"),
    (RADIA, "Criaturas Misteriosas — Noite", "Criaturas Misteriosas New - 02.jpg", [], "battle"),
    (RADIA, "Lobos Famintos 1", "Radia - Lobos Famintos - 01.jpg", [], "battle"),
    (RADIA, "Lobos Famintos 2", "Radia - Lobos Famintos - 02.jpg", [], "battle"),
    (RADIA, "Floresta de Radia — Rio", "Floresta Radia - River.jpg", [], "battle"),
    (RADIA, "Floresta de Radia — Caravana", "Floresta Radia - Caravana - 01.jpg", serie("Floresta Radia - Caravana", 2, 9), "battle"),
    (RADIA, "Floresta de Radia — Culto", "Floresta Radia - Worship.jpg", [], "battle"),
    # Besna
    (BESNA, "Besna — Cidade 1", "Besna - Cidade - 01.jpg", [], "battle"),
    (BESNA, "Besna — Cidade 2", "Besna - Cidade - 02.jpg", [], "battle"),
    (BESNA, "Besna — Caverna", "Besna - Caverna.jpg", [], "battle"),
    (BESNA, "Besna — Ataque", "Besna - Ataque - 04.jpg",
     ["Besna - Ataque - 03.jpg"] + serie("Besna - Ataque", 1, 2) + serie("Besna - Ataque", 5, 15), "battle"),
    # Desert
    (DESERTO, "Deserto — Campo", "Deserto Campo.jpg", [], "battle"),
    (DESERTO, "Deserto — Colosso Destruído", "Deserto-Colosso Destruido.jpg", [], "battle"),
    (DESERTO, "Deserto — Meio", "Deserto - Meio - 01.jpg",
     ["Deserto - Meio - 02.png"] + [copia(f) for f in serie("Deserto - Meio", 3, 10) + ["Deserto - Meio - 11.webp"] + serie("Deserto - Meio", 12, 29)], "battle"),
    (DESERTO, "Entreposto de Nazim", "Entreposto de Nazim - 01.jpg", serie("Entreposto de Nazim", 2, 9) + ["Entreposto de Nazim - 10.jpg"], "battle"),
    (DESERTO, "Oásis da Ondina", "Oásis da Ondina.png", [], "battle"),
    (DESERTO, "Zar-Quadim", "Zar-Quadim.jpg", [], "battle"),
    (DESERTO, "Covil de Rambadu", "Covil de Rambadu.jpg", [], "battle"),
    (DESERTO, "Ninho do Embaixador", "Ninho do Embaixador.jpg", [], "battle"),
    (DESERTO, "Entrada da Cripta", "Entrada da Cripta.jpg", [], "battle"),
    (DESERTO, "Cripta Real", "Cripta Real.png", [], "battle"),
    # Cities and places
    (CIDADE, "Ducado Grão D'oro de Edelmar", "Ducado Grão D'oro de Edelmar.webp", [], "battle"),
    (CIDADE, "Mansão Khan", "Mansão Khan.webp", [], "battle"),
    (CIDADE, "Mercado Goblin", "Mercado Goblin.jpg", [], "battle"),
    (CIDADE, "Outro Bairro", "Outro Bairro.jpg", [], "battle"),
    (CIDADE, "Ruas (Noite)", "Ruas - Noite - 01.webp", [], "battle"),  # = Ruas - Dia - 01.webp
    (CIDADE, "Ruas (Dia)", "Ruas - Dia - 02.webp", [], "battle"),  # = Ruas - Noite - 02.webp
    (CIDADE, "Lojas", "Lojas.webp", [], "battle"),
    (CIDADE, "Taverna", "Nova página 1.webp", ["Nova página 1 (2).png"], "battle"),
    (CIDADE, "Aeronave Pequena", "Aeronave Pequena.jpg", [], "battle"),
    # Temples
    (TEMPLO, "Templo de Leharim", "Templo de Leharim.jpg", [], "battle"),
    (TEMPLO, "Templo", "Templo.webp", [], "battle"),
    (TEMPLO, "Sala de Aaas", "Aaas Room.png", [], "battle"),
    (TEMPLO, "Elysium 1", "Elysium - 01.jpg", [], "battle"),
    (TEMPLO, "Elysium 2", "Elysium - 02.jpg", [], "battle"),
    (TEMPLO, "Templo Submerso na Selva", "Nova página 1 (3).webp", [], "battle"),
    (TEMPLO, "Ruínas do Jardim", "Nova página 2.png", [], "battle"),
    (TEMPLO, "Sala do Ritual", copia("Nova página 2.webp"), [], "battle"),
    # Forests and lairs
    (NATUREZA, "Floresta Corrompida", "Floresta Corrompida.webp", [], "battle"),
    (NATUREZA, "Floresta de Folhas Vermelhas", "Floresta folhas vermelhas.webp", [], "battle"),
    (NATUREZA, "Ninho de Aranhas", "Ninho de Aranhas.webp", [], "battle"),
    (NATUREZA, "Águas Termais", "Águas Termais.webp", [], "battle"),
    (NATUREZA, "Lagoa de Lótus", "Lotus Lagoon.png", [], "battle"),
    # World maps
    (MUNDO, "Mapa de Atária 3.0", "Mapa Atária 3.0 - 01.jpg", ["Mapa Atária 3.0 - 02.png"], "world"),
    (MUNDO, "Mapa Fabulosas", "Mapa Fabulosas - 01.png", serie("Mapa Fabulosas", 2, 6), "world"),
    # Illustrations (theatre of the mind)
    (ARTE, "Aidora-Chan", "Aidora-Chan.jpg", [], "art"),
    (ARTE, "Trono de Arthur", "Arthur Throne.jpg", [], "art"),
    (ARTE, "Capa 9 (1)", "Capa 9 Edit - 01.png", [], "art"),
    (ARTE, "Capa 9 (2)", "Capa 9 Edit - 02.png", [], "art"),
    (ARTE, "Capa 9 (3)", "Capa 9 Edit - 03.png", [], "art"),
    (ARTE, "Capa GM — TF Season 2", "Capa GM - TF Season 2.webp", [], "art"),
    (ARTE, "Encerramento", "Encerramento.jpg", [], "art"),  # = Exterior.jpg
    (ARTE, "Encerramento Calmo", "Encerramento Calmo.webp", [], "art"),  # = Encerramento Classe - 01, Encerramento Gakuen
    (ARTE, "Encerramento da Classe", "Encerramento Classe - 02.webp", [], "art"),
    (ARTE, "Águas Termais (vista)", copia("Águas Termais.webp"), [], "art"),
    (ARTE, "Tumba de Rumbadur", "Tumba de Rumbadur.jpg", [], "art"),
    (ARTE, "Thalaria — Entrada", "Thalaria - Entrada.jpg", [], "art"),
    (ARTE, "Thalaria — Café", "Thalaria - Café.jpg", [], "art"),
    (ARTE, "Thalaria — Painel", "Thalaria - Panel.jpg", [], "art"),
    (ARTE, "Thalaria — Painel 2", "Thalaria - Panel 2.webp", [], "art"),
    (ARTE, "Thalaria — Miniquários", "Thalaria - Miniquariuns.webp", [], "art"),
    (ARTE, "Thalaria — Baleia", "Thalaria - Whale.png", [], "art"),
    (ARTE, "Vimana — Cidade", "Vimana - City.jpg", [], "art"),
    (ARTE, "Vimana — Caminho", "Vimana - Path.jpg", [], "art"),
    (ARTE, "Vimana — Café", copia("Vimana - City.png"), [], "art"),
]

# Images of the zip that stay out on purpose: copies of another image byte for byte
SAME_AS = {
    "Meninas Quartos.jpg": "Quartos.jpg", "Exterior.jpg": "Encerramento.jpg", "Encerramento Classe - 01.webp": "Encerramento Calmo.webp",
    "Encerramento Gakuen.webp": "Encerramento Calmo.webp", "Ruas - Dia - 01.webp": "Ruas - Noite - 01.webp", "Ruas - Noite - 02.webp": "Ruas - Dia - 02.webp",
    "Besna - Cidade - 01.jpg": "Besna - Ataque - 04.jpg", "Besna - Cidade - 02.jpg": "Besna - Ataque - 03.jpg",
    copia("Deserto - Meio - 01.jpg"): "Deserto - Meio - 01.jpg", copia("Deserto - Meio - 02.png"): "Deserto - Meio - 02.png",
    copia("Deserto - Meio (2) - 01.jpg"): "Deserto - Meio - 01.jpg", copia("Deserto - Meio (2) - 02.png"): "Deserto - Meio - 02.png",
}


def slug(s):
    s = unicodedata.normalize("NFD", s)
    s = "".join(c for c in s if unicodedata.category(c) != "Mn").lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def fixed_name(info):
    n = info.filename
    if not info.flag_bits & 0x800:
        try:
            n = n.encode("cp437").decode("utf-8")
        except UnicodeError:
            pass
    return n


# ------------------------------------------------------------------------------------------------ grid
def _autocorr(a):
    out = []
    for axis in (0, 1):
        prof = np.abs(np.diff(a, axis=1 - axis)).mean(axis=axis)
        prof = prof - np.convolve(prof, np.ones(31) / 31, mode="same")
        n = len(prof)
        f = np.fft.rfft(prof, 2 * n)
        ac = np.fft.irfft(f * np.conj(f))[:n]
        out.append(ac / (ac[0] + 1e-9))
    return out


def _score(acs, p):
    sc = 0.0
    for ac in acs:
        xs = np.arange(len(ac))
        for k in (1, 2, 3, 4):
            if k * p + 1 < len(ac):
                sc += np.interp(k * p, xs, ac) - np.interp(k * p - p / 2, xs, ac)
    return sc


def _period(acs, W, H, lo, hi):
    """The best period in [lo, hi], preferring one that fits a whole number of squares in both sides."""
    free = max(((p, _score(acs, p)) for p in np.arange(lo, hi, 0.5)), key=lambda t: t[1])
    cands = []
    for n in range(6, int(W / lo) + 1):
        p = W / n
        if lo <= p <= hi:
            fr = (H / p) % 1
            if min(fr, 1 - fr) <= 0.08:
                cands.append((p, _score(acs, p)))
    best = max(cands, key=lambda t: t[1]) if cands else free
    return free if best[1] < 0.6 * free[1] else best


def grid_px(im):
    """Pixels per square of a battle map: the period of its edges, kept to a whole number of squares."""
    w, h = im.size
    s = max(1.0, max(w, h) / 3000)
    g = im.convert("L")
    if s > 1:
        g = g.resize((round(w / s), round(h / s)))
    a = np.asarray(g, dtype=np.float32)
    W, H = g.size
    short = min(W, H)
    acs = _autocorr(a)
    # 12 to 40 squares across the shorter side; a fine grid drawn on the map (40 to 90) only when its lines stand out
    # much more than the coarse pattern (a coarse pattern is often a floor tile, a fine one a brick)
    coarse = _period(acs, W, H, max(8, short / 40), min(400, short / 12))
    fine = _period(acs, W, H, max(8, short / 90), short / 40)
    if fine[1] >= 2.0 and fine[1] >= 1.3 * coarse[1]:
        return fine[0] * s, True
    if coarse[1] >= 1.2:
        return coarse[0] * s, True
    return min(w, h) / 20, False


# ------------------------------------------------------------------------------------------------ build
def main(zpath):
    z = zipfile.ZipFile(zpath)
    files = {fixed_name(i): i for i in z.infolist()}
    used = set()
    scenes = []
    written = {}

    def save(name, folder):
        """The image as webp under assets/mapas/<folder>/ (one file per distinct content); returns its path and size."""
        data = z.read(files[name])
        md5 = hashlib.md5(data).hexdigest()
        if md5 in written:
            return written[md5]
        rel = f"assets/mapas/{folder}/{slug(os.path.splitext(name)[0])}.webp"
        dest = os.path.join(ROOT, rel)
        if os.path.exists(dest) and os.environ.get("MAPAS_REUSE"):
            im = Image.open(dest)
            im.load()
        else:
            im = Image.open(io.BytesIO(data))
            im.load()
            alpha = im.mode in ("RGBA", "LA", "P") and (im.mode != "P" or "transparency" in im.info)
            im = im.convert("RGBA" if alpha else "RGB")
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            im.save(dest, "WEBP", quality=86, method=6)
        written[md5] = (rel, im.size, im)
        return written[md5]

    for pasta, nome, main_file, extras, kind in SCENES:
        for f in [main_file, *extras]:
            if f not in files:
                raise SystemExit(f"! não está no zip: {f}")
            used.add(f)
        folder = slug(pasta[0])
        rel, (w, h), im = save(main_file, folder)
        if kind == "battle":
            px, detected = grid_px(im)
        else:
            px, detected = min(w, h) / 20, False
        k = GRID / px
        width, height = round(w * k), round(h * k)
        # The loose pieces: hidden tiles in a row along the top of the map, at the map's own scale
        tiles, x, y, row = [], 0, 0, 0
        for f in extras:
            trel, (tw, th), _ = save(f, folder)
            tw2, th2 = max(20, round(tw * k)), max(20, round(th * k))
            if x and x + tw2 > width:
                x, y, row = 0, y + row, 0
            tiles.append({"img": trel, "x": x, "y": y, "width": tw2, "height": th2})
            x, row = x + tw2, max(row, th2)
        thumb = f"assets/mapas/thumbs/{slug(nome)}.webp"
        t = im.convert("RGB")
        t.thumbnail((400, 400))
        os.makedirs(os.path.join(ASSETS, "thumbs"), exist_ok=True)
        t.save(os.path.join(ROOT, thumb), "WEBP", quality=75)
        scenes.append({
            "name": nome, "pasta": pasta, "img": rel, "thumb": thumb, "width": width, "height": height,
            "grid": {"type": 0 if kind != "battle" else 1, "size": GRID, "estimada": not detected and kind == "battle"},
            "origem": main_file, "tiles": tiles
        })
        print(f"{'+' if detected else ('~' if kind == 'battle' else ' ')} {nome:<42} {w}x{h} → {width // GRID}x{height // GRID} quadrados, {len(tiles)} peças")

    left = sorted(set(files) - used - set(SAME_AS))
    if left:
        raise SystemExit(f"! imagens do zip fora de toda cena: {left}")
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(scenes, f, ensure_ascii=False, indent=1)
        f.write("\n")
    total = sum(os.path.getsize(os.path.join(dp, n)) for dp, _, ns in os.walk(ASSETS) for n in ns)
    print(f"{len(scenes)} cenas → {os.path.relpath(OUT, ROOT)}; assets/mapas: {total / 2**20:.1f} MiB")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1])
