# Veo Connector — hostolt remote MCP szerver (Claude connector)

Ezt a kis szervert **egyszer kiteszed egy publikus URL-re**, és utána **bárki**
hozzáadhatja a saját Claude-jához egy linkkel, a **saját RoyalTechno kulcsával**.
Nincs OAuth, nincs adatbázis: a kulcsot mindenki egy **kérés-fejlécben** adja meg,
és a szerver azzal hívja a RoyalTechnót. A videó aszinkron (submit → job id-k,
check → kész URL-ek), így sosem fut a Claude 5 perces időkorlátjába.

## Eszközök (amit a Claude hívhat)
- `submit_videos` — promptok beküldése (videó/kép/hang), azonnal visszaadja a job id-kat
- `check_jobs` — a job id-k állapota + a kész fájlok publikus URL-je
- `account` — egyenleg/limitek (kulcs ellenőrzés)

---

## 1) Deploy (te csinálod, egyszer)

A szervernek publikus **HTTPS** címen kell lennie. Három egyszerű út:

### A) Render.com (ingyenes, ajánlott)
1. Tedd fel ezt a mappát egy GitHub repóba (vagy használd a mellékelt `render.yaml`-t „Blueprint" deployhoz).
2. Render → New → Web Service → válaszd a repót.
   - Build command: `npm install`
   - Start command: `node server.js`
   - Plan: Free
3. Deploy után kapsz egy címet, pl. `https://veo-connector.onrender.com`.
   **Az MCP végpont ekkor:** `https://veo-connector.onrender.com/mcp`

### B) Railway / Fly.io / bármely VPS
- Node 18+ kell. `npm install`, majd `node server.js`. A `PORT` env-et a platform adja.
- Vagy a mellékelt **Dockerfile**-lal: `docker build -t veo-connector . && docker run -p 8787:8787 veo-connector`.
- Tegyél elé HTTPS-t (a legtöbb platform ad; VPS-en pl. Caddy/Nginx + Let's Encrypt).

> Megjegyzés: az ingyenes tarifák „elalszanak" tétlenségkor, az első kérés lassabb lehet — ez nem hiba.

Ellenőrzés böngészőből: a gyökér (`/`) „running"-ot ír, a `/health` `{"ok":true}`-t.

---

## 2) Hogyan köti be a végfelhasználó (ezt add oda nekik)

A Claude appban (claude.ai vagy asztali):
1. **Settings → Connectors → Add custom connector** (Pro/Max: „+" → Add custom connector).
2. **Név:** pl. `Veo` — **URL:** `https://<a-te-szervered>/mcp`
3. **Authentication:** „No sign in" (nincs bejelentkezés), és a **Request headers** résznél adj hozzá egy fejlécet:
   - Név: `Authorization`
   - Érték: `Bearer rt_live_A_SAJAT_KULCSOD`
   (Ez a saját RoyalTechno kulcsa — mindenki a sajátját írja be, a saját kreditjével megy.)
4. **Add**, majd egy beszélgetésben a „+" menüből kapcsold be a connectort.

Használat a Claude-ban (természetes nyelven), pl.:
- „Submit these prompts as veo videos: …" → a Claude meghívja a `submit_videos`-t, visszaadja a job id-kat.
- „Check those jobs" → `check_jobs`, és megkapod a kész videók letöltési URL-jét.
- „Check my Veo balance" → `account`.

A kész videók **publikus URL-ként** jönnek vissza (RoyalTechno CDN) — a felhasználó rákattint és letölti.

---

## Biztonság
- A kulcs soha nem tárolódik a szerveren: minden kérésnél a fejlécből olvassa, és csak a RoyalTechno felé használja.
- Aki ismeri az URL-t, az is csak a **saját** kulcsával tud generálni (a kulcs nélkül az eszközök hibát adnak).
- Ha szeretnéd, tehetsz elé egy saját „belépő" tokent is (külön fejléc), hogy ne bárki használhassa az URL-t — szólj, és hozzáadom.
