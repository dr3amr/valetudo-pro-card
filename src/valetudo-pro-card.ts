import { LitElement, html, css, PropertyValues } from 'lit';
import { customElement, property, state, query } from 'lit/decorators.js';
import { decodeValetudoMapPayload } from './map-decoder';
import { ValetudoMapRenderer } from './map-renderer';
import { discoverRobotFromHass } from './mqtt-discovery';
import {
  DiscoveredRobotProfile,
  ValetudoMapData,
  ValetudoProCardConfig,
  ZoneRect,
} from './types';
import './valetudo-pro-card-editor';

type InteractionMode = 'rooms' | 'zone' | 'goto';

@customElement('valetudo-pro-card')
export class ValetudoProCard extends LitElement {
  @property({ attribute: false }) public hass: any;
  @state() private _config!: ValetudoProCardConfig;
  @state() private _profile: DiscoveredRobotProfile | null = null;
  @state() private _mapData: ValetudoMapData | null = null;

  @state() private _interactionMode: InteractionMode = 'rooms';
  @state() private _selectedSegments: string[] = [];
  @state() private _iterations = 1;
  @state() private _customOrder = true;
  @state() private _activeZone: ZoneRect | null = null;
  @state() private _goToPin: { x: number; y: number } | null = null;
  @state() private _consumablesOpen = false;
  @state() private _toastMessage = '';

  @query('#map-canvas') private _canvas!: HTMLCanvasElement;

  private _renderer = new ValetudoMapRenderer();
  private _mqttUnsubscribe: (() => Promise<void>) | null = null;
  private _subscribedTopic = '';
  private _isDraggingZone = false;

  public static async getConfigElement() {
    return document.createElement('valetudo-pro-card-editor');
  }

  public static getStubConfig(hass: any): Partial<ValetudoProCardConfig> {
    const firstVacuum = Object.keys(hass?.states || {}).find((eid) =>
      eid.startsWith('vacuum.')
    );
    return {
      entity: firstVacuum || 'vacuum.valetudo_robot',
      features: {
        show_consumables: true,
        show_attachments: true,
        show_dock_actions: true,
        enable_custom_room_order: true,
      },
    };
  }

  public setConfig(config: ValetudoProCardConfig): void {
    if (!config.entity) {
      throw new Error('Please define a Valetudo vacuum entity.');
    }
    this._config = {
      map_options: {
        show_carpet: true,
        show_no_mop_zones: true,
        show_obstacles: true,
        show_path: true,
        rotate: 0,
      },
      features: {
        show_consumables: true,
        show_attachments: true,
        show_dock_actions: true,
        enable_custom_room_order: true,
      },
      ...config,
    };
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._mqttUnsubscribe) {
      this._mqttUnsubscribe();
      this._mqttUnsubscribe = null;
    }
  }

  protected updated(changedProps: PropertyValues): void {
    super.updated(changedProps);

    if (changedProps.has('hass') && this.hass && this._config?.entity) {
      this._profile = discoverRobotFromHass(
        this.hass,
        this._config.entity,
        this._config.mqtt_base_topic
      );
      this._ensureMqttMapSubscription();
    }

    if (this._canvas && this._mapData) {
      this._renderCanvas();
    }
  }

  private async _ensureMqttMapSubscription() {
    if (!this.hass?.connection || !this._profile) return;
    const mapTopic = `${this._profile.mqttBaseTopic}/MapData/map-data`;
    if (this._subscribedTopic === mapTopic) return;

    if (this._mqttUnsubscribe) {
      await this._mqttUnsubscribe();
      this._mqttUnsubscribe = null;
    }

    this._subscribedTopic = mapTopic;
    try {
      this._mqttUnsubscribe = await this.hass.connection.subscribeMessage(
        async (msg: { payload: unknown }) => {
          const decoded = await decodeValetudoMapPayload(msg.payload);
          if (decoded) {
            this._mapData = decoded;
            this._renderCanvas();
          }
        },
        {
          type: 'mqtt/subscribe',
          topic: mapTopic,
        }
      );
    } catch (err) {
      console.warn('[valetudo-pro-card] MQTT subscribe error:', err);
    }
  }

  private _renderCanvas() {
    if (!this._canvas || !this._mapData) return;
    const mopAttached = Boolean(
      this._profile?.attachments.find((a) => a.type === 'mop')?.attached
    );

    this._renderer.render(this._canvas, this._mapData, {
      selectedSegments: this._selectedSegments,
      customOrder: this._customOrder,
      showCarpet: this._config.map_options?.show_carpet !== false,
      showNoMopZones: this._config.map_options?.show_no_mop_zones !== false,
      showObstacles: this._config.map_options?.show_obstacles !== false,
      showPath: this._config.map_options?.show_path !== false,
      mopAttached,
      roomOverrides: this._config.room_overrides || [],
      activeZone: this._activeZone,
      goToPin: this._goToPin,
      draftRestriction: null,
    });
  }

  /* -------------------- Canvas Pointer Interactions -------------------- */

  private _onCanvasPointerDown(ev: PointerEvent) {
    if (!this._canvas) return;
    const rect = this._canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;

    if (this._interactionMode === 'rooms') {
      const segId = this._renderer.hitTestRoom(x, y);
      if (segId) {
        if (this._selectedSegments.includes(segId)) {
          this._selectedSegments = this._selectedSegments.filter((id) => id !== segId);
        } else {
          this._selectedSegments = [...this._selectedSegments, segId];
        }
        this._renderCanvas();
      }
    } else if (this._interactionMode === 'zone') {
      this._isDraggingZone = true;
      this._activeZone = { x1: x, y1: y, x2: x, y2: y };
      this._renderCanvas();
    } else if (this._interactionMode === 'goto') {
      this._goToPin = { x, y };
      this._renderCanvas();
    }
  }

  private _onCanvasPointerMove(ev: PointerEvent) {
    if (!this._isDraggingZone || !this._activeZone || !this._canvas) return;
    const rect = this._canvas.getBoundingClientRect();
    this._activeZone = {
      ...this._activeZone,
      x2: ev.clientX - rect.left,
      y2: ev.clientY - rect.top,
    };
    this._renderCanvas();
  }

  private _onCanvasPointerUp() {
    this._isDraggingZone = false;
  }

  /* -------------------- Valetudo MQTT Actions -------------------- */

  private async _publishMqtt(subtopic: string, payload: unknown) {
    if (!this.hass || !this._profile) return;
    const topic = `${this._profile.mqttBaseTopic}/${subtopic}`;
    const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
    await this.hass.callService('mqtt', 'publish', {
      topic,
      payload: serialized,
    });
  }

  private async _startAction() {
    if (this._interactionMode === 'rooms' && this._selectedSegments.length > 0) {
      await this._publishMqtt('MapSegmentationCapability/clean/set', {
        action: 'start_segment_action',
        segment_ids: this._selectedSegments,
        iterations: this._iterations,
        customOrder: this._customOrder,
      });
      this._showToast(`Cleaning ${this._selectedSegments.length} room(s) (${this._iterations}x)`);
      this._selectedSegments = [];
      this._renderCanvas();
    } else if (this._interactionMode === 'zone' && this._activeZone && this._mapData) {
      const p1 = this._renderer.screenToValetudoCoords(
        Math.min(this._activeZone.x1, this._activeZone.x2),
        Math.min(this._activeZone.y1, this._activeZone.y2),
        this._mapData.pixelSize
      );
      const p2 = this._renderer.screenToValetudoCoords(
        Math.max(this._activeZone.x1, this._activeZone.x2),
        Math.max(this._activeZone.y1, this._activeZone.y2),
        this._mapData.pixelSize
      );
      await this._publishMqtt('ZoneCleaningCapability/start/set', {
        action: 'clean',
        zones: [{ points: { pA: { x: p1[0], y: p1[1] }, pC: { x: p2[0], y: p2[1] } } }],
        iterations: this._iterations,
      });
      this._showToast(`Started zone clean (${this._iterations}x)`);
      this._activeZone = null;
      this._renderCanvas();
    } else if (this._interactionMode === 'goto' && this._goToPin && this._mapData) {
      const coords = this._renderer.screenToValetudoCoords(
        this._goToPin.x,
        this._goToPin.y,
        this._mapData.pixelSize
      );
      await this._publishMqtt('GoToLocationCapability/go/set', {
        action: 'goto',
        coordinates: { x: coords[0], y: coords[1] },
      });
      this._showToast('Sent robot to target pin');
      this._goToPin = null;
      this._renderCanvas();
    } else {
      // Default full clean
      await this.hass.callService('vacuum', 'start', {
        entity_id: this._config.entity,
      });
    }
  }

  private async _copyAutomationYaml() {
    if (!this._profile) return;
    let topic = `${this._profile.mqttBaseTopic}/MapSegmentationCapability/clean/set`;
    let payload: any = {
      action: 'start_segment_action',
      segment_ids: this._selectedSegments,
      iterations: this._iterations,
      customOrder: this._customOrder,
    };

    if (this._interactionMode === 'zone' && this._activeZone && this._mapData) {
      const p1 = this._renderer.screenToValetudoCoords(
        Math.min(this._activeZone.x1, this._activeZone.x2),
        Math.min(this._activeZone.y1, this._activeZone.y2),
        this._mapData.pixelSize
      );
      const p2 = this._renderer.screenToValetudoCoords(
        Math.max(this._activeZone.x1, this._activeZone.x2),
        Math.max(this._activeZone.y1, this._activeZone.y2),
        this._mapData.pixelSize
      );
      topic = `${this._profile.mqttBaseTopic}/ZoneCleaningCapability/start/set`;
      payload = {
        action: 'clean',
        zones: [{ points: { pA: { x: p1[0], y: p1[1] }, pC: { x: p2[0], y: p2[1] } } }],
        iterations: this._iterations,
      };
    }

    const snippet = `service: mqtt.publish\ndata:\n  topic: "${topic}"\n  payload: '${JSON.stringify(payload)}'`;
    await navigator.clipboard.writeText(snippet);
    this._showToast('Copied HA service YAML to clipboard');
  }

  private async _resetConsumable(resetTopic?: string, name?: string) {
    if (!resetTopic || !this.hass) return;
    if (!confirm(`Reset ${name || 'consumable'} counter to 100%?`)) return;
    await this.hass.callService('mqtt', 'publish', {
      topic: resetTopic,
      payload: 'RESET',
    });
    this._showToast(`Reset ${name}`);
  }

  private _selectChanged(entityId: string | undefined, value: string) {
    if (!entityId || !this.hass) return;
    this.hass.callService('select', 'select_option', {
      entity_id: entityId,
      option: value,
    });
  }

  private _pressButton(entityId?: string) {
    if (!entityId || !this.hass) return;
    this.hass.callService('button', 'press', { entity_id: entityId });
  }

  private _showToast(msg: string) {
    this._toastMessage = msg;
    setTimeout(() => {
      this._toastMessage = '';
    }, 3000);
  }

  /* -------------------- Render Template -------------------- */

  protected render() {
    if (!this.hass || !this._config) return html``;

    const vacState = this.hass.states[this._config.entity];
    if (!vacState) {
      return html`<ha-card><div class="error">Entity not found: ${this._config.entity}</div></ha-card>`;
    }

    const title = this._config.title || vacState.attributes?.friendly_name || 'Valetudo Robot';
    const battery = this._profile?.controls.batteryEntity
      ? this.hass.states[this._profile.controls.batteryEntity]?.state
      : vacState.attributes?.battery_level;
    const areaStat = this._profile?.controls.areaStatEntity
      ? this.hass.states[this._profile.controls.areaStatEntity]?.state
      : null;

    const startLabel =
      this._interactionMode === 'rooms' && this._selectedSegments.length > 0
        ? `Clean (${this._selectedSegments.length})`
        : this._interactionMode === 'zone' && this._activeZone
        ? 'Clean Zone'
        : this._interactionMode === 'goto' && this._goToPin
        ? 'Go Here'
        : 'Clean All';

    return html`
      <ha-card>
        <!-- Header & Live Attachment Pills -->
        <div class="header">
          <div class="title-group">
            <span class="robot-title">${title}</span>
            <span class="robot-status">${vacState.state} ${areaStat ? `• ${areaStat} m²` : ''}</span>
          </div>
          <div class="badges">
            ${this._config.features?.show_attachments !== false
              ? this._profile?.attachments.map(
                  (att) => html`
                    <span class="badge ${att.attached ? 'active' : 'inactive'}">
                      ${att.type === 'mop' ? '💧' : att.type === 'watertank' ? '🚰' : '🗑️'}
                      ${att.label}
                    </span>
                  `
                )
              : ''}
            ${battery !== undefined ? html`<span class="badge battery">🔋 ${battery}%</span>` : ''}
          </div>
        </div>

        <!-- Interactive Vector Map Viewport -->
        <div class="map-wrapper">
          <canvas
            id="map-canvas"
            @pointerdown=${this._onCanvasPointerDown}
            @pointermove=${this._onCanvasPointerMove}
            @pointerup=${this._onCanvasPointerUp}
          ></canvas>

          ${!this._mapData
            ? html`
                <div class="map-placeholder">
                  Waiting for MQTT map stream on <code>${this._subscribedTopic}</code>...
                </div>
              `
            : ''}

          <!-- Floating Map Mode Switcher -->
          <div class="map-tools">
            <button
              class="tool-btn ${this._interactionMode === 'rooms' ? 'selected' : ''}"
              @click=${() => (this._interactionMode = 'rooms')}
              title="Room Selection"
            >
              Rooms
            </button>
            <button
              class="tool-btn ${this._interactionMode === 'zone' ? 'selected' : ''}"
              @click=${() => (this._interactionMode = 'zone')}
              title="Draw Zone"
            >
              Zone
            </button>
            <button
              class="tool-btn ${this._interactionMode === 'goto' ? 'selected' : ''}"
              @click=${() => (this._interactionMode = 'goto')}
              title="Pin Go-To"
            >
              Pin
            </button>
            ${this._selectedSegments.length > 0 || this._activeZone
              ? html`
                  <button
                    class="tool-btn"
                    @click=${this._copyAutomationYaml}
                    title="Copy HA Automation Service Call"
                  >
                    📋 YAML
                  </button>
                `
              : ''}
          </div>
        </div>

        <!-- Primary Action & Dock Bar -->
        <div class="action-bar">
          <button class="primary-btn" @click=${this._startAction}>▶ ${startLabel}</button>

          <button
            class="pill-btn"
            @click=${() => (this._iterations = (this._iterations % 3) + 1)}
            title="Cleaning Passes"
          >
            ${this._iterations}x
          </button>

          ${this._interactionMode === 'rooms' && this._selectedSegments.length > 1
            ? html`
                <button
                  class="pill-btn ${this._customOrder ? 'active-pill' : ''}"
                  @click=${() => {
                    this._customOrder = !this._customOrder;
                    this._renderCanvas();
                  }}
                  title="Toggle Room Sequence Order"
                >
                  1→2
                </button>
              `
            : ''}

          <button
            class="icon-btn"
            @click=${() => this.hass.callService('vacuum', 'pause', { entity_id: this._config.entity })}
            title="Pause"
          >
            ⏸
          </button>

          <button
            class="icon-btn"
            @click=${() =>
              this.hass.callService('vacuum', 'return_to_base', { entity_id: this._config.entity })}
            title="Return to Dock"
          >
            🏠
          </button>

          ${this._config.features?.show_dock_actions !== false && this._profile?.controls.autoEmptyButton
            ? html`
                <button
                  class="icon-btn"
                  @click=${() => this._pressButton(this._profile?.controls.autoEmptyButton)}
                  title="Auto-Empty Dustbin"
                >
                  💨
                </button>
              `
            : ''}

          ${this._config.features?.show_dock_actions !== false && this._profile?.controls.mopWashButton
            ? html`
                <button
                  class="icon-btn"
                  @click=${() => this._pressButton(this._profile?.controls.mopWashButton)}
                  title="Wash Mop Pads"
                >
                  🧼
                </button>
              `
            : ''}
        </div>

        <!-- Auto-Discovered Fan, Water & Mode Presets -->
        ${this._renderPresetSelectors()}

        <!-- Collapsible Consumables & Maintenance Drawer -->
        ${this._config.features?.show_consumables !== false &&
        (this._profile?.consumables.length || 0) > 0
          ? html`
              <div class="consumables-section">
                <button
                  class="drawer-toggle"
                  @click=${() => (this._consumablesOpen = !this._consumablesOpen)}
                >
                  <span>Consumables & Sensors (${this._profile?.consumables.length})</span>
                  <span>${this._consumablesOpen ? '▲' : '▼'}</span>
                </button>

                ${this._consumablesOpen
                  ? html`
                      <div class="consumables-list">
                        ${this._profile?.consumables.map(
                          (c) => html`
                            <div class="consumable-row">
                              <div class="consumable-info">
                                <span>${c.name}</span>
                                <span class="consumable-val">
                                  ${c.remainingPercent}%
                                  ${c.remainingMinutes !== undefined
                                    ? `(${Math.round(c.remainingMinutes / 60)}h)`
                                    : ''}
                                </span>
                              </div>
                              <div class="progress-track">
                                <div
                                  class="progress-fill ${c.remainingPercent < 20 ? 'low' : ''}"
                                  style="width: ${c.remainingPercent}%"
                                ></div>
                              </div>
                              ${c.resetTopic
                                ? html`
                                    <button
                                      class="reset-btn"
                                      @click=${() => this._resetConsumable(c.resetTopic, c.name)}
                                    >
                                      Reset
                                    </button>
                                  `
                                : ''}
                            </div>
                          `
                        )}
                      </div>
                    `
                  : ''}
              </div>
            `
          : ''}

        ${this._toastMessage ? html`<div class="toast">${this._toastMessage}</div>` : ''}
      </ha-card>
    `;
  }

  private _renderPresetSelectors() {
    if (!this._profile) return html``;
    const { fanSpeedEntity, waterUsageEntity, operationModeEntity } = this._profile.controls;
    if (!fanSpeedEntity && !waterUsageEntity && !operationModeEntity) return html``;

    return html`
      <div class="presets-bar">
        ${operationModeEntity
          ? this._renderSelectControl('Mode', operationModeEntity)
          : ''}
        ${fanSpeedEntity ? this._renderSelectControl('Suction', fanSpeedEntity) : ''}
        ${waterUsageEntity ? this._renderSelectControl('Water', waterUsageEntity) : ''}
      </div>
    `;
  }

  private _renderSelectControl(label: string, entityId: string) {
    const stateObj = this.hass.states[entityId];
    if (!stateObj) return html``;
    const options: string[] = stateObj.attributes?.options || [];

    return html`
      <div class="preset-item">
        <label>${label}</label>
        <select @change=${(e: Event) => this._selectChanged(entityId, (e.target as HTMLSelectElement).value)}>
          ${options.map(
            (opt) => html`
              <option value=${opt} ?selected=${stateObj.state === opt}>${opt}</option>
            `
          )}
        </select>
      </div>
    `;
  }

  static styles = css`
    ha-card {
      overflow: hidden;
      display: flex;
      flex-direction: column;
      position: relative;
      background: var(--ha-card-background, var(--card-background-color, #1c1c1e));
      color: var(--primary-text-color);
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 14px 16px 10px;
      gap: 8px;
      flex-wrap: wrap;
    }
    .title-group {
      display: flex;
      flex-direction: column;
    }
    .robot-title {
      font-size: 16px;
      font-weight: 700;
    }
    .robot-status {
      font-size: 12px;
      opacity: 0.75;
      text-transform: capitalize;
    }
    .badges {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }
    .badge {
      font-size: 11px;
      padding: 3px 8px;
      border-radius: 12px;
      font-weight: 600;
      background: rgba(128, 128, 128, 0.18);
    }
    .badge.active {
      background: rgba(10, 132, 255, 0.22);
      color: #4da3ff;
    }
    .badge.inactive {
      opacity: 0.45;
    }
    .map-wrapper {
      position: relative;
      width: 100%;
      height: 340px;
      background: rgba(0, 0, 0, 0.18);
      touch-action: none;
    }
    canvas {
      width: 100%;
      height: 100%;
      display: block;
      cursor: crosshair;
    }
    .map-placeholder {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      opacity: 0.7;
      pointer-events: none;
      padding: 16px;
      text-align: center;
    }
    .map-tools {
      position: absolute;
      bottom: 10px;
      right: 10px;
      display: flex;
      gap: 6px;
      background: rgba(28, 28, 30, 0.8);
      padding: 4px;
      border-radius: 10px;
      backdrop-filter: blur(6px);
    }
    .tool-btn {
      background: transparent;
      color: #fff;
      border: none;
      padding: 5px 9px;
      border-radius: 7px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .tool-btn.selected {
      background: #0a84ff;
    }
    .action-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 12px 16px;
      flex-wrap: wrap;
    }
    .primary-btn {
      flex: 1;
      min-width: 120px;
      background: #34c759;
      color: #000;
      border: none;
      border-radius: 10px;
      padding: 9px 14px;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
    }
    .pill-btn,
    .icon-btn {
      background: rgba(128, 128, 128, 0.2);
      color: var(--primary-text-color);
      border: none;
      border-radius: 10px;
      padding: 9px 12px;
      font-weight: 600;
      font-size: 13px;
      cursor: pointer;
    }
    .active-pill {
      background: rgba(10, 132, 255, 0.28);
      color: #4da3ff;
    }
    .presets-bar {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(95px, 1fr));
      gap: 8px;
      padding: 0 16px 12px;
    }
    .preset-item {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .preset-item label {
      font-size: 11px;
      opacity: 0.7;
    }
    .preset-item select {
      padding: 6px 8px;
      border-radius: 8px;
      border: 1px solid rgba(128, 128, 128, 0.25);
      background: rgba(128, 128, 128, 0.12);
      color: var(--primary-text-color);
      font-size: 12px;
    }
    .consumables-section {
      border-top: 1px solid rgba(128, 128, 128, 0.18);
      padding: 8px 16px 12px;
    }
    .drawer-toggle {
      width: 100%;
      display: flex;
      justify-content: space-between;
      background: transparent;
      border: none;
      color: var(--primary-text-color);
      font-size: 13px;
      font-weight: 600;
      padding: 4px 0;
      cursor: pointer;
    }
    .consumables-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-top: 10px;
    }
    .consumable-row {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 6px;
      align-items: center;
    }
    .consumable-info {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      grid-column: 1 / -1;
    }
    .progress-track {
      height: 6px;
      border-radius: 4px;
      background: rgba(128, 128, 128, 0.25);
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      background: #34c759;
      transition: width 0.3s ease;
    }
    .progress-fill.low {
      background: #ff3b30;
    }
    .reset-btn {
      font-size: 11px;
      padding: 3px 8px;
      border-radius: 6px;
      border: 1px solid rgba(128, 128, 128, 0.3);
      background: transparent;
      color: var(--primary-text-color);
      cursor: pointer;
    }
    .toast {
      position: absolute;
      bottom: 14px;
      left: 50%;
      transform: translateX(-50%);
      background: #1c1c1e;
      color: #fff;
      padding: 8px 14px;
      border-radius: 20px;
      font-size: 12px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
      z-index: 10;
    }
  `;
}

// Register card with Home Assistant's custom card picker
(window as any).customCards = (window as any).customCards || [];
(window as any).customCards.push({
  type: 'valetudo-pro-card',
  name: 'Valetudo Pro Card',
  description: '1:1 Valetudo vector map, mopping controls, auto-discovery, and consumables.',
  preview: true,
});