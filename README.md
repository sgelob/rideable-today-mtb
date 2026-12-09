# Rideable today?

Mud index for mountain bike trails in Piedmont. Turin Hills (Superga, Rivodora, Cordova, Pino, Maddalena, Moncalieri) is the default. A selector at the top switches to other areas: Langhe and Roero, Monferrato, Serra d'Ivrea, lower Val di Susa, Oasi Zegna, Mottarone and Lake Orta, Via Lattea, Limone Piemonte, and Domobianca and Ossola. The chosen area is remembered, and can be linked with `#loc=<id>` (for example `index.html#loc=langhe`).

A single static page (`index.html`). It reads the last 14 days and the next 3 days of weather from [Open-Meteo](https://open-meteo.com/) in the browser and scores each area's trail zones from 0 (dry) to 100 (saturated). Snow deeper than 3 cm marks a zone as snow covered.

The drying speeds, slope aspects and thresholds are first guesses and have not been calibrated against real rides. The areas outside Turin Hills have only two or three broad zones each, set from soil type and exposure.
