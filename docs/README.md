# API ir vietinis paleidimas

REST API aprašyta OpenAPI 3.0 specifikacijoje: [openapi.json](./openapi.json).
Ją galima atidaryti Swagger Editor arba importuoti į Postman.

## Paleidimas demonstracijai

Reikalingas Docker Desktop ir Node.js. Iš repozitorijos šakninio katalogo:

```powershell
docker compose up --build -d
cd frontend
npm ci
npm run dev
```

Atidarykite `http://localhost:5173`. Vite `/api` užklausas perduoda API adresu
`http://localhost:3000`. Compose paleidžia backend, MongoDB, Redis ir Elasticsearch.

Compose nustato `SEED_DEMO_DATA=true`; backend paleidimo metu idempotentiškai
paruošia testinius duomenis ir Elasticsearch paieškos indeksą.

| Rolė | El. paštas | Slaptažodis |
|---|---|---|
| Pirkėjas | `pirkejas@example.test` | `AutoportalasDemo2026!` |
| Privatus pardavėjas | `pardavejas@example.test` | `AutoportalasDemo2026!` |
| Įmonės pardavėjas | `imone@example.test` | `AutoportalasDemo2026!` |
| Administratorius | `admin@example.test` | `AutoportalasDemo2026!` |

Tai tik vietinės demonstracijos paskyros. Jų nenaudokite produkcinėje aplinkoje.
Naujos registracijos metu administratorius nepriskiriamas; administratoriaus rolė
skirta tik iš anksto sukurtai demo paskyrai.

Sveikatos patikrinimas: `GET http://localhost:3000/api/health`.
Autentifikuotiems API veiksmams siųskite antraštę
`x-session-token: <žetonas>`. Registracijos ir prisijungimo atsakyme pateikiami
`token` ir vartotojo objektas.

## Sustabdymas ir duomenų atkūrimas

```powershell
docker compose down
```

Norėdami ištrinti MongoDB, Redis ir Elasticsearch duomenų tomus ir iš naujo
įkelti demo duomenis:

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
