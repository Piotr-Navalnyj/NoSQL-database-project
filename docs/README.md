# API dokumentacija

Šio projekto REST API dokumentacija pateikiama OpenAPI 3.0 standartiniu formatu:

- [openapi.json](./openapi.json)

OpenAPI failą galima atidaryti Swagger Editor svetainėje arba importuoti į Postman.

## Veikimo reikalavimai

Reikia palikti veikiančius MongoDB, Redis ir Elasticsearch servisus. Vietiniam paleidimui:

```powershell
docker compose up -d
```

Backend vyksta adresu `http://localhost:3000`, o sveikatos patikrinimas yra:

```text
GET /api/health
```

## Autentifikacija

Registracijos ir prisijungimo atsakyme gaunamas sesijos žetonas. Jį reikėtų siųsti antrašte:

```text
x-session-token: <žetonas>
```

Vartotojo veiksmai yra apsaugoti `requireAuth`, pardavėjo veiksmai – `requireSeller`, o administratoriaus veiksmai – `requireAdmin`.

## Pagrindinės endpoint'ų grupės

| Grupė | Maršrutai |
|---|---|
| Sveikata | `GET /api/health` |
| Autentifikacija | `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me` |
| Skelbimai | `GET/POST /api/listings`, `GET/PATCH/DELETE /api/listings/{id}`, pardavimo ir pratęsimo veiksmai |
| Paieška ir patarimai | filtruojama paieška, panašūs skelbimai, išsaugotos paieškos |
| Pokalbiai ir žinutės | konversacijų kūrimas, žinučių siuntimas ir skaitymas |
| Mėgstamiausi | `GET/POST/DELETE /api/favorites` |
| Atsiliepimai ir skundai | pardavėjų vertinimas, skelbimų skundimas |
| Pranešimai | vartotojo pranešimų sąrašas ir skaitymo būsena |
| Analitika | `GET /api/analytics/overview` ir kitų analitikos filtrų endpoints |
| Administratorius | skundų sąrašas ir sprendimų priėmimas |

Tikslių metodų, užklausų ir atsakymų struktūra pateikiama OpenAPI faile.

## Lokalių testų paleidimas

Backend testai:

```powershell
cd backend
npm.cmd test
```

Frontend gamybinis build'as:

```powershell
cd frontend
npm.cmd run build
```

Testai apima MongoDB JSON schemos struktūrą ir pagrindinių API dokumentacijos maršrutų sutapimą su backend šaltiniu.