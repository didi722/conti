# Conti di casa

Una piccola app per due persone che dividono le spese di casa. Si inseriscono le spese, l'app calcola chi deve quanto all'altro, un pulsante dice che è stato saldato.

Costa zero e non ha niente da installare né da costruire: sono file statici (`index.html`, `styles.css`, `logic.js`, `store.js`, `app.js`) e un piccolo database gratuito su Firebase dove stanno i conti.

## Mettila online (una volta sola, 10 minuti, solo uno di voi due)

### 1. La pagina, su GitHub Pages

Nel repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, scegli il ramo (quello predefinito del repo) e la cartella `/ (root)`, poi **Save**. Dopo un minuto la pagina è su `https://<tuo-utente>.github.io/conti/`.

### 2. Il database, su Firebase (piano gratuito, senza carta)

1. Vai su [console.firebase.google.com](https://console.firebase.google.com), **Crea un progetto** (Google Analytics puoi spegnerlo).
2. **Build → Realtime Database → Crea database**. Sede in Europa, avvio in **modalità bloccata**.
3. Scheda **Regole**: sostituisci tutto con questo e premi **Pubblica**.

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

4. Scheda **Dati**: copia l'indirizzo in alto (comincia con `https://`).

### 3. Il primo avvio

Apri la pagina, incolla l'indirizzo del database, scegli il tuo nome. L'app crea la vostra "casa" e ti dà un **link d'invito**: mandalo all'altra persona, lo apre, scrive il suo nome e siete dentro.

Per averla sulla schermata Home: dal browser, **Aggiungi a Home**. Fallo aprendo il link d'invito, così il collegamento viene salvato anche nell'icona (su iPhone la Home ha una memoria separata da Safari: se l'icona chiede di configurare, usa "Mi hanno mandato un invito" e incolla il link).

## Come funziona

- Ogni telefono ricorda chi è (non ci sono account, solo il link). Se cambi telefono o cancelli i dati, aprendo il link ti chiede "Chi sei?" e scegli il tuo nome.
- Le modifiche arrivano all'altro telefono in diretta.
- "Segna come saldato" è una **singola scrittura**: le spese passano nello storico tutte insieme o per niente. Se lo toccate in due nello stesso momento, il risultato è uno solo.
- Lo storico conserva le spese di ogni saldo; l'ultimo saldo si può riaprire.
- Se sei offline vedi l'ultima copia salvata sul telefono.

## Sicurezza, in breve

Non c'è login: **chi ha il link d'invito vede e modifica i conti**. Il codice della casa è casuale (24 caratteri, circa 124 bit) e le regole impediscono di elencare le case, quindi nessuno può indovinarlo né scoprirlo dal database. Trattalo come una password: non pubblicarlo. Se finisce in mani sbagliate, collega un altro database dalla schermata iniziale e ricomincia (i vecchi dati restano nel tuo Firebase, li puoi cancellare dalla console).

L'app accetta solo indirizzi Firebase (`*.firebasedatabase.app`, `*.firebaseio.com`): un link d'invito manomesso non può mandare i tuoi dati altrove.

Il piano gratuito Firebase (Spark) non ha carta di credito collegata, quindi non può addebitarti niente. Per due persone i limiti sono lontanissimi.

## Sviluppo

```bash
node logic.test.js
```

prova importi, divisione, saldo, albero dei dati e inviti. Per provare l'app in locale basta servire la cartella con un qualunque server statico (`python3 -m http.server`).

## Dati

Sotto `houses/<casa>` nel database:

| Percorso | Contenuto |
| --- | --- |
| `people/<id>` | `name`, `joinedAt`: una voce per persona, massimo due |
| `open/<id>` | spese da saldare: `title`, `amount` (centesimi), `paidBy`, `split` (`half` o `full`), `date`, `createdAt`, `createdBy` |
| `settlements/<id>` | saldi chiusi: `at`, `by`, `amount`, `from`, `to`, `count` e `items` (le spese di quel saldo) |
