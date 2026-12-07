\# Valetudo Pro Card



A high-performance, zero-server-overhead Lovelace custom card for \*\*Valetudo\*\* vacuum and mopping robots in Home Assistant.



\## Features

\- \*\*1:1 Client-Side Vector Map:\*\* Subscribes directly to `<mqtt\_base\_topic>/MapData/map-data` via Home Assistant's WebSocket MQTT bridge and decompresses zlib payloads natively in the browser (`DecompressionStream`).

\- \*\*Mopping \& Carpet Awareness:\*\* Renders No-Mop zones (dynamically highlighted when mop pads are attached), carpet hatching, water tank/mop pad attachment pills, and `OperationModeControlCapability` (`vacuum`, `mop`, `vacuum\_and\_mop`, `vacuum\_then\_mop`).

\- \*\*Zero-Config Auto-Discovery:\*\* Automatically detects the robot's vendor/model, MQTT base topic, dock capabilities (Auto-Empty, Mop Wash, Mop Dry), and consumable sensors from the HA entity registry.

\- \*\*Interactive Room Sequencing \& Zones:\*\* Tap rooms in custom order (`1 → 2 → 3`), set pass iterations (`1x–3x`), draw clean zones, drop Go-To pins, or export the exact `mqtt.publish` YAML snippet for Home Assistant automations.

\- \*\*Consumables \& Maintenance Drawer:\*\* Displays remaining percentages/hours for brushes, filters, sensors, and mop pads with one-tap `RESET` publishing.



\## Installation



\### HACS (Custom Repository)

1\. Open \*\*HACS → Frontend → Custom repositories\*\*.

2\. Add `https://github.com/<your-username>/valetudo-pro-card` with category \*\*Dashboard\*\*.

3\. Install \*\*Valetudo Pro Card\*\* and reload your browser.



\### Local Development

```bash

npm install

npm run build



\## Configuration

Add the card via the Home Assistant UI editor and select your `vacuum.\\\*` entity—click \*\*Apply Suggested Setup\*\* to auto-populate detected features—or paste the YAML below:



\### Minimal Configuration



```yaml

type: custom:valetudo-pro-card

entity: vacuum.valetudo\_dreame\_l10s

```



\### Full Configuration



```yaml

type: custom:valetudo-pro-card

entity: vacuum.valetudo\_dreame\_l10s

mqtt\_base\_topic: valetudo/DreameL10s

title: Living Room Mop \& Vac

map\_options:

&#x20; show\_carpet: true

&#x20; show\_no\_mop\_zones: true

&#x20; show\_obstacles: true

&#x20; show\_path: true

&#x20; rotate: 0 # 0 | 90 | 180 | 270

features:

&#x20; show\_consumables: true

&#x20; show\_attachments: true

&#x20; show\_dock\_actions: true

&#x20; enable\_custom\_room\_order: true

&#x20; enable\_restriction\_editing: true

room\_overrides:

&#x20; - id: "1"

&#x20;   name: Kitchen

&#x20;   icon: mdi:silverware-fork-knife

&#x20; - id: "2"

&#x20;   name: Hallway

&#x20;   icon: mdi:shoe-print

&#x20; - id: "3"

&#x20;   name: Living Room

&#x20;   icon: mdi:sofa

```

