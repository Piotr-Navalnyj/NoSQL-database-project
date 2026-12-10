# Automobilių skelbimų portalas

MongoDB, Redis ir Elasticsearch pagrindu veikiantis automobilių skelbimų portalas.
Sistema susideda iš Express REST API ir React/Vite klientinės aplikacijos.

## Paleidimas demonstracijai

Reikalingas Docker Desktop ir Node.js.

```powershell
docker compose up --build -d
cd frontend
npm ci
npm run dev
```

Atidarykite `http://localhost:5173`. Backend API veikia adresu
`http://localhost:3000`; Swagger/Postman specifikacija yra [docs/openapi.json](./docs/openapi.json).
Vite `/api` užklausas perduoda backend'ui.

Compose paleidžia MongoDB, Redis, Elasticsearch ir backend. `SEED_DEMO_DATA=true`
įkelia demonstracinius vartotojus, skelbimus, pokalbius, skundą ir analitikos įvykius.
Duomenys įkeliami tik jei jų dar nėra, tad backend perkrovimas jų nedubliuoja.

| Rolė | El. paštas | Slaptažodis |
|---|---|---|
| Pirkėjas | `pirkejas@example.test` | `AutoportalasDemo2026!` |
| Privatus pardavėjas | `pardavejas@example.test` | `AutoportalasDemo2026!` |
| Įmonės pardavėjas | `imone@example.test` | `AutoportalasDemo2026!` |
| Administratorius | `admin@example.test` | `AutoportalasDemo2026!` |

Šios paskyros skirtos tik vietinei demonstracijai. Nenaudokite jų produkcinėje aplinkoje.

Sustabdyti servisus:

```powershell
docker compose down
```

Ištrinti duomenis ir iš naujo sukurti demo duomenis:

```powershell
docker compose down -v
docker compose up --build -d
```

## Testai

```powershell
cd backend
npm.cmd test
cd ..\frontend
npm.cmd run build
```

Išsamesnės API dokumentacijos ir vietinio paleidimo pastabų ieškokite [docs/README.md](./docs/README.md).
