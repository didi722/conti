# Conti di casa

Spese di casa divise in due. Sito statico + Realtime Database di Firebase (piano gratuito, nessuna carta).

## Installazione

Una volta sola, da una persona.

**Pagina.** Settings → Pages → Deploy from a branch → ramo predefinito, cartella `/ (root)` → Save. L'indirizzo è `https://<utente>.github.io/conti/`.

**Database.** Su [console.firebase.google.com](https://console.firebase.google.com): crea un progetto, poi Build → Realtime Database → Crea database (sede in Europa, modalità bloccata). Nella scheda Regole incolla e pubblica:

```json
{
  "rules": {
    "houses": {
      "$house": {
        ".read": "$house.length >= 20",
        ".write": "$house.length >= 20"
      }
    }
  }
}
```

**Primo avvio.** Apri la pagina, incolla l'indirizzo del database (scheda Dati), scegli il nome. L'app genera il link d'invito per l'altra persona.

Per l'icona sulla Home, aggiungila aprendo il link d'invito. Su iPhone l'icona ha una memoria separata da Safari: se chiede di configurare, usa "Mi hanno mandato un invito" e incolla il link.

## Accesso

Non c'è login: chi ha il link vede e modifica i conti. Il codice della casa è casuale (24 caratteri) e le regole impediscono di elencare le case. Se il link esce, collega un altro database dalla schermata iniziale.

L'app accetta solo indirizzi `*.firebasedatabase.app` e `*.firebaseio.com`.

## Dati

Sotto `houses/<casa>`:

| Percorso | Contenuto |
| --- | --- |
| `people/<id>` | `name`, `joinedAt` (massimo due) |
| `open/<id>` | `title`, `amount` (centesimi), `paidBy`, `split` (`half`/`full`), `date`, `createdAt`, `createdBy` |
| `settlements/<id>` | `at`, `by`, `amount`, `from`, `to`, `count`, `items` (le spese del saldo) |

Il saldo è una sola PATCH su più percorsi: le spese passano da `open` a `settlements` tutte insieme.

## Test

```bash
node logic.test.js
```
