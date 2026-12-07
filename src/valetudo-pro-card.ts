import { LitElement, html, css, PropertyValues, svg } from 'lit';
import { customElement, property, state, query } from 'lit/decorators.js';
import { decodeValetudoMapPayload } from './map-decoder';
import { ValetudoMapRenderer } from './map-renderer';
import { discoverRobotFromHass, probeValetudoMqttTopic } from './mqtt-discovery';
import {
  DiscoveredRobotProfile,
  ValetudoMapData,
  ValetudoProCardConfig,
  ZoneRect,
} from './types';
import './valetudo-pro-card-editor';

type InteractionMode = 'rooms' | 'zone' | 'goto';

const ICON_SIZE = 16;

const MonoIcons = {
  battery: svg`<svg class="mono-svg" viewBox="0 0 24 24" width="${ICON_SIZE}" height="${ICON_SIZE}" fill="currentColor"><path d="M16 6H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1h2v-6h-2V8a2 2 0 0 0-2-2zm0 10H4V8h12v8z"/></svg>`,
  pin: svg`<svg class="mono-svg" viewBox="0 0 24 24" width="${ICON_SIZE}" height="${ICON_SIZE}" fill="currentColor"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>`,
  zone: svg`<svg class="mono-svg" viewBox="0 0 24 24" width="${ICON_SIZE}" height="${ICON_SIZE}" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 2"/></svg>`,
  rooms: svg`<svg class="mono-svg" viewBox="0 0 24 24" width="${ICON_SIZE}" height="${ICON_SIZE}" fill="currentColor"><path d="M4 4h7v7H4V4zm9 0h7v7h-7V4zM4 13h7v7H4v-7zm9 0h7v7h-7v-7z"/></svg>`,
  play: svg`<svg class="mono-svg" viewBox="0 0 24 24" width="${ICON_SIZE}" height="${ICON_SIZE}" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`,
  pause: svg`<svg class="mono-svg" viewBox="0 0 24 24" width="${ICON_SIZE}" height="${ICON_SIZE}" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>`,
  home: svg`<svg class="mono-svg" viewBox="0 0 24 24" width="${ICON_SIZE}" height="${ICON_SIZE}" fill="currentColor"><path d="M12 3 3 10v11h6v-6h6v6h6V10L12 3z"/></svg>`,
  gear: svg`<svg class="mono-svg" viewBox="0 0 24 24" width="${ICON_SIZE}" height="${ICON_SIZE}" fill="currentColor"><path d="M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.5.5 0 0 0-.59-.22l-2.39.96a7.1 7.1 0 0 0-1.62-.94l-.36-2.54A.48.48 0 0 0 13.5 3h-3a.48.48 0 0 0-.48.41l-.36 2.54c-.58.23-1.12.54-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.74 8.87a.48.48 0 0 0 .12.61l2.03 1.58c-.05.3-.07.63-.07.94s.02.64.07.94l2.03 1.58a.48.48 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.4 1.04.71 1.62.94l.36 2.54c.05.24.24.41.48.41h3c.24 0 .44-.17.47-.41l.36-2.54c.58-.23 1.12-.54 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.47.47 0 0 0-.12-.61l-2.01-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"/></svg>`,
  area: svg`<svg class="mono-svg" viewBox="0 0 24 24" width="${ICON_SIZE}" height="${ICON_SIZE}" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18"/></svg>`,
  clock: svg`<svg class="mono-svg" viewBox="0 0 24 24" width="${ICON_SIZE}" height="${ICON_SIZE}" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
};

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

  @query('#map-canvas') private _canvas?: HTMLCanvasElement;

  private _renderer = new ValetudoMapRenderer();
  private _mqttUnsubscribe: (() => Promise<void>) | null = null;
  private _resizeObserver?: ResizeObserver;
  private _observedCanvas?: HTMLCanvasElement;
  private _subscribedTopic = '';
  private _activeTopic = '';
  private _isDraggingZone = false;
  private _probeStartedForEntity = '';
  private _loggedIncomingSample = false;
  private _rafId = 0;

  public static async getConfigElement() {
    return document.createElement('valetudo-pro-card-editor');
  }

  public static getStubConfig(hass: any): Partial<ValetudoProCardConfig> {
    const firstVacuum = Object.keys(hass?.states || {}).find((eid) =>
      eid.startsWith('vacuum.')
    );
    return {
      entity: firstVacuum || 'vacuum.valetudo_robot',
    };
  }

  public setConfig(config: ValetudoProCardConfig): void {
    if (!config.entity) {
      throw new Error('Please define a Valetudo vacuum entity.');
    }
    this._config = {
      ...config,
      map_options: {
        show_carpet: true,
        show_no_mop_zones: true,
        show_no_go_zones: true,
        show_virtual_walls: true,
        show_obstacles: true,
        show_path: true,
        show_room_labels: true,
        show_charger: true,
        show_robot: true,
        map_height: 310,
        rotate: 0,
        crop: { top: 0, bottom: 0, left: 0, right: 0 },
        ...(config.map_options || {}),
      },
      features: {
        show_header: true,
        show_attachments: true,
        show_battery: true,
        show_transport_bar: true,
        show_mode_header: true,
        show_tiles_grid: true,
        show_presets: true,
        show_statistics: true,
        show_consumables: true,
        show_dock_actions: true,
        enable_custom_room_order: true,
        ...(config.features || {}),
      },
    };
    this._probeStartedForEntity = '';
    this._activeTopic = '';
    this._loggedIncomingSample = false;
    this._mapData = this._readCachedMap(this._config.mqtt_base_topic);
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = undefined;
      this._observedCanvas = undefined;
    }
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    if (this._mqttUnsubscribe) {
      const unsub = this._mqttUnsubscribe;
      this._mqttUnsubscribe = null;
      this._subscribedTopic = '';
      unsub().catch(() => {});
    }
  }

  protected updated(changedProps: PropertyValues): void {
    super.updated(changedProps);

    if (this._canvas && this._canvas !== this._observedCanvas) {
      this._resizeObserver?.disconnect();
      this._observedCanvas = this._canvas;
      this._resizeObserver = new ResizeObserver(() => {
        if (this._mapData) {
          this._scheduleCanvasRender();
        }
      });
      this._resizeObserver.observe(this._canvas);
    }

    if (!this.hass || !this._config?.entity) return;

    const discovered = discoverRobotFromHass(
      this.hass,
      this._config.entity,
      this._config.mqtt_base_topic
    );

    const resolvedTopic = this._config.mqtt_base_topic || discovered.mqttBaseTopic;
    const topicChanged = resolvedTopic !== this._activeTopic;

    if (topicChanged) {
      this._activeTopic = resolvedTopic;
      this._profile = { ...discovered, mqttBaseTopic: resolvedTopic };
      const cached = this._readCachedMap(resolvedTopic);
      if (cached && cached !== this._mapData) {
        this._mapData = cached;
      }
      this._syncMqttSubscription(resolvedTopic);
    }

    if (
      !this._config.mqtt_base_topic &&
      !discovered.topicAutoDetected &&
      this._probeStartedForEntity !== this._config.entity &&
      this.hass.connection
    ) {
      this._probeStartedForEntity = this._config.entity;
      probeValetudoMqttTopic(this.hass, this._config.entity, discovered.model).then(
        (detectedTopic) => {
          if (
            detectedTopic &&
            detectedTopic !== this._activeTopic &&
            !this._config.mqtt_base_topic
          ) {
            this._activeTopic = detectedTopic;
            this._profile = discoverRobotFromHass(
              this.hass,
              this._config.entity,
              detectedTopic
            );
            const cached = this._readCachedMap(detectedTopic);
            if (cached) {
              this._mapData = cached;
            }
            this._syncMqttSubscription(detectedTopic);
            this._scheduleCanvasRender();
          }
        }
      );
    }

    if (
      this._mapData &&
      (changedProps.has('_mapData') ||
        changedProps.has('_config') ||
        changedProps.has('_selectedSegments') ||
        changedProps.has('_interactionMode') ||
        changedProps.has('_activeZone') ||
        changedProps.has('_goToPin') ||
        changedProps.has('_customOrder'))
    ) {
      this._scheduleCanvasRender();
    }
  }

  private async _syncMqttSubscription(baseTopic: string) {
    if (!this.hass?.connection || !baseTopic) return;
    const mapTopic = `${baseTopic}/MapData/map-data`;
    if (this._subscribedTopic === mapTopic && this._mqttUnsubscribe) return;

    if (this._mqttUnsubscribe) {
      const prevUnsub = this._mqttUnsubscribe;
      this._mqttUnsubscribe = null;
      this._subscribedTopic = '';
      try {
        await prevUnsub();
      } catch {
        // Ignore unsubscribe errors
      }
    }

    this._subscribedTopic = mapTopic;
    try {
      this._mqttUnsubscribe = await this.hass.connection.subscribeMessage(
        async (msg: any) => {
          const raw = msg?.payload !== undefined ? msg.payload : msg;
          if (!this._loggedIncomingSample) {
            this._loggedIncomingSample = true;
            console.info('[valetudo-pro-card] Map MQTT message received:', {
              topic: msg?.topic || mapTopic,
              payloadType: typeof raw,
              isArray: Array.isArray(raw),
              length: typeof raw === 'string' ? raw.length : raw?.byteLength ?? raw?.length,
            });
          }

          const decoded = await decodeValetudoMapPayload(raw);
          if (decoded) {
            console.info('[valetudo-pro-card] Decoded map:', {
              layers: decoded.layers?.length ?? 0,
              entities: decoded.entities?.length ?? 0,
              pixelSize: decoded.pixelSize,
            });
            this._writeCachedMap(decoded, mapTopic);
            this._mapData = decoded;
            this._scheduleCanvasRender();
          } else {
            console.warn('[valetudo-pro-card] Could not decode map payload on', mapTopic, raw);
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

  private _getCacheKey(explicitTopic?: string): string {
    const topic =
      explicitTopic ||
      this._config?.mqtt_base_topic ||
      this._activeTopic ||
      this._config?.entity;
    return `valetudo_pro_map_${topic}`;
  }

  private _readCachedMap(explicitTopic?: string): ValetudoMapData | null {
    try {
      const raw = localStorage.getItem(this._getCacheKey(explicitTopic));
      if (!raw) return null;
      return JSON.parse(raw) as ValetudoMapData;
    } catch {
      return null;
    }
  }

  private _writeCachedMap(map: ValetudoMapData, topicKey?: string) {
    try {
      localStorage.setItem(this._getCacheKey(topicKey), JSON.stringify(map));
    } catch {
      // Ignore quota exceeded errors on large maps
    }
  }

  private _scheduleCanvasRender() {
    if (this._rafId) return;
    this._rafId = requestAnimationFrame(() => {
      this._rafId = 0;
      this._renderCanvasNow();
    });
  }

  private _renderCanvasNow() {
    if (!this._canvas || !this._mapData) return;
    const mopAttached = Boolean(
      this._profile?.attachments.find((a) => a.type === 'mop')?.attached
    );
    const m = this._config.map_options || {};

    this._renderer.render(this._canvas, this._mapData, {
      selectedSegments: this._selectedSegments,
      customOrder: this._customOrder,
      showCarpet: m.show_carpet !== false,
      showNoMopZones: m.show_no_mop_zones !== false,
      showNoGoZones: m.show_no_go_zones !== false,
      showVirtualWalls: m.show_virtual_walls !== false,
      showObstacles: m.show_obstacles !== false,
      showPath: m.show_path !== false,
      showRoomLabels: m.show_room_labels !== false,
      showCharger: m.show_charger !== false,
      showRobot: m.show_robot !== false,
      mopAttached,
      crop: m.crop || {},
      roomOverrides: this._config.room_overrides || [],
      activeZone: this._activeZone,
      goToPin: this._goToPin,
    });
  }

  private _isRobotActiveAwayFromDock(state?: string): boolean {
    if (!state) return false;
    const normalized = state.toLowerCase();
    return normalized !== 'docked' && normalized !== 'idle';
  }

  private async _togglePlayPause(vacStateValue: string) {
    if (this._isRobotActiveAwayFromDock(vacStateValue)) {
      await this.hass.callService('vacuum', 'pause', {
        entity_id: this._config.entity,
      });
      this._showToast('Paused robot');
    } else {
      await this._startAction();
    }
  }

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
        this._scheduleCanvasRender();
      }
    } else if (this._interactionMode === 'zone') {
      this._isDraggingZone = true;
      this._activeZone = { x1: x, y1: y, x2: x, y2: y };
      this._scheduleCanvasRender();
    } else if (this._interactionMode === 'goto') {
      this._goToPin = { x, y };
      this._scheduleCanvasRender();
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
    this._scheduleCanvasRender();
  }

  private _onCanvasPointerUp() {
    this._isDraggingZone = false;
  }

  private async _publishMqtt(subtopic: string, payload: unknown) {
    const baseTopic = this._config.mqtt_base_topic || this._activeTopic;
    if (!this.hass || !baseTopic) return;
    const topic = `${baseTopic}/${subtopic}`;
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
      this._scheduleCanvasRender();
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
      this._scheduleCanvasRender();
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
      this._scheduleCanvasRender();
    } else {
      await this.hass.callService('vacuum', 'start', {
        entity_id: this._config.entity,
      });
    }
  }

  private async _resetConsumable(resetTopic?: string, name?: string) {
    if (!resetTopic || !this.hass) return;
    if (!confirm(`Reset ${name || 'consumable'} counter?`)) return;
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

  private _formatDuration(rawVal?: string): string {
    if (!rawVal || rawVal === 'unknown' || rawVal === 'unavailable') return '0 min';
    const seconds = parseFloat(rawVal);
    if (isNaN(seconds)) return rawVal;
    const mins = Math.round(seconds / 60);
    if (mins >= 60) {
      const hrs = Math.floor(mins / 60);
      const rem = mins % 60;
      return `${hrs} h ${rem} m`;
    }
    return `${mins} min`;
  }

  private _formatArea(rawVal?: string): string {
    if (!rawVal || rawVal === 'unknown' || rawVal === 'unavailable') return '0 m²';
    const num = parseFloat(rawVal);
    if (isNaN(num)) return '0 m²';
    const sqm = num > 5000 ? num / 10000 : num;
    return `${sqm.toFixed(1).replace(/\.0$/, '')} m²`;
  }

  protected render() {
    if (!this.hass || !this._config) return html``;
    const vacState = this.hass.states[this._config.entity];
    if (!vacState) {
      return html`<ha-card><div class="error">Entity not found: ${this._config.entity}</div></ha-card>`;
    }

    const f = this._config.features || {};
    const m = this._config.map_options || {};
    const title = this._config.title || vacState.attributes?.friendly_name || 'Valetudo Robot';
    const battery = this._profile?.controls.batteryEntity
      ? this.hass.states[this._profile.controls.batteryEntity]?.state
      : vacState.attributes?.battery_level;
    const isActive = this._isRobotActiveAwayFromDock(vacState.state);

    const modeTitle =
      this._interactionMode === 'zone'
        ? 'Zone cleanup'
        : this._interactionMode === 'goto'
        ? 'Go-to target'
        : this._selectedSegments.length > 0
        ? `Rooms (${this._selectedSegments.length})`
        : 'Room cleanup';

    return html`
      <ha-card>
        ${f.show_header !== false
          ? html`
              <div class="top-header">
                <div>
                  <div class="title">${title}</div>
                  <div class="subtitle">${vacState.state}</div>
                </div>
                <div class="pills">
                  ${f.show_attachments !== false
                    ? this._profile?.attachments.map(
                        (a) => html`
                          <span class="mini-pill ${a.attached ? 'on' : 'off'}">${a.label}</span>
                        `
                      )
                    : ''}
                  ${f.show_battery !== false && battery !== undefined
                    ? html`<span class="mini-pill">${MonoIcons.battery}<span>${battery}%</span></span>`
                    : ''}
                </div>
              </div>
            `
          : ''}

        ${f.show_mode_header !== false
          ? html`
              <div class="mode-row">
                <button
                  class="mode-badge-btn"
                  @click=${() =>
                    (this._interactionMode =
                      this._interactionMode === 'rooms'
                        ? 'zone'
                        : this._interactionMode === 'zone'
                        ? 'goto'
                        : 'rooms')}
                  title="Switch interaction mode"
                >
                  <span class="mode-circle">
                    ${this._interactionMode === 'zone'
                      ? MonoIcons.zone
                      : this._interactionMode === 'goto'
                      ? MonoIcons.pin
                      : MonoIcons.rooms}
                  </span>
                  <span>${modeTitle}</span>
                </button>

                <div class="pass-capsule">
                  <button
                    class="capsule-btn"
                    @click=${() => {
                      if (this._interactionMode === 'rooms') {
                        this._interactionMode = 'zone';
                      } else if (this._interactionMode === 'zone') {
                        this._activeZone = { x1: 60, y1: 60, x2: 180, y2: 160 };
                        this._scheduleCanvasRender();
                      }
                    }}
                    title="Add / Zone mode"
                  >
                    +
                  </button>
                  <button
                    class="capsule-text"
                    @click=${() => (this._iterations = (this._iterations % 3) + 1)}
                    title="Cleaning passes"
                  >
                    x${this._iterations}
                  </button>
                  <button
                    class="capsule-play"
                    @click=${() => this._togglePlayPause(vacState.state)}
                    title=${isActive ? 'Pause robot' : 'Start cleaning'}
                  >
                    ${isActive ? MonoIcons.pause : MonoIcons.play}
                  </button>
                </div>
              </div>
            `
          : ''}

        <div class="map-stage" style="height: ${m.map_height || 310}px;">
          <canvas
            id="map-canvas"
            @pointerdown=${this._onCanvasPointerDown}
            @pointermove=${this._onCanvasPointerMove}
            @pointerup=${this._onCanvasPointerUp}
          ></canvas>
          ${!this._mapData
            ? html`<div class="map-empty">Waiting for map on <code>${this._subscribedTopic || this._activeTopic}</code></div>`
            : ''}
        </div>

        ${f.show_transport_bar !== false
          ? html`
              <div class="transport-wrap">
                <div class="transport-pill">
                  <button
                    class="t-btn"
                    @click=${() => this._togglePlayPause(vacState.state)}
                    title=${isActive ? 'Pause robot' : 'Start cleaning'}
                  >
                    ${isActive ? MonoIcons.pause : MonoIcons.play}
                  </button>
                  <button
                    class="t-btn"
                    @click=${() =>
                      this.hass.callService('vacuum', 'return_to_base', {
                        entity_id: this._config.entity,
                      })}
                    title="Return to Dock"
                  >
                    ${MonoIcons.home}
                  </button>
                  <button
                    class="t-btn ${this._interactionMode === 'goto' ? 'active-t' : ''}"
                    @click=${() => (this._interactionMode = 'goto')}
                    title="Pin Go-To Location"
                  >
                    ${MonoIcons.pin}
                  </button>
                  <button
                    class="t-btn ${this._interactionMode === 'rooms' ? 'active-t' : ''}"
                    @click=${() => (this._interactionMode = 'rooms')}
                    title="Select Rooms"
                  >
                    ${MonoIcons.rooms}
                  </button>
                </div>
              </div>
            `
          : ''}

        ${f.show_tiles_grid !== false ? this._renderTilesGrid(battery) : ''}
        ${f.show_presets !== false ? this._renderPresetsAndDock() : ''}

        ${f.show_consumables !== false && (this._profile?.consumables.length || 0) > 0
          ? html`
              <div class="drawer">
                <button
                  class="drawer-btn"
                  @click=${() => (this._consumablesOpen = !this._consumablesOpen)}
                >
                  <span>Consumables (${this._profile?.consumables.length})</span>
                  <span>${this._consumablesOpen ? '▲' : '▼'}</span>
                </button>
                ${this._consumablesOpen
                  ? html`
                      <div class="drawer-body">
                        ${this._profile?.consumables.map(
                          (c) => html`
                            <div class="c-row">
                              <div class="c-top">
                                <span>${c.name}</span>
                                <span>
                                  ${Number.isInteger(c.remainingPercent)
                                    ? c.remainingPercent
                                    : c.remainingPercent.toFixed(1)}%
                                  ${c.remainingHours !== undefined
                                    ? `(${c.remainingHours} h)`
                                    : ''}
                                </span>
                              </div>
                              <div class="c-bar">
                                <div
                                  class="c-fill ${c.remainingPercent < 20 ? 'warn' : ''}"
                                  style="width: ${c.remainingPercent}%"
                                ></div>
                              </div>
                              ${c.resetTopic
                                ? html`
                                    <button
                                      class="c-reset"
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

  private _renderTilesGrid(battery: unknown) {
    if (!this._profile) return html``;
    const c = this._profile.controls;
    const f = this._config.features || {};

    const fanVal = c.fanSpeedEntity ? this.hass.states[c.fanSpeedEntity]?.state : null;
    const areaVal =
      f.show_statistics !== false && c.areaStatEntity
        ? this._formatArea(this.hass.states[c.areaStatEntity]?.state)
        : null;
    const timeVal =
      f.show_statistics !== false && c.timeStatEntity
        ? this._formatDuration(this.hass.states[c.timeStatEntity]?.state)
        : null;

    const tiles: Array<{ label: string; icon: unknown; value: string }> = [];

    if (fanVal) {
      tiles.push({ label: 'Fan speed', icon: MonoIcons.rooms, value: fanVal });
    }
    if (f.show_battery !== false && battery !== undefined) {
      tiles.push({ label: 'Battery', icon: MonoIcons.battery, value: `${battery}%` });
    }
    for (const item of this._profile.consumables) {
      const hrsText =
        item.remainingHours !== undefined
          ? `${item.remainingHours} h`
          : `${item.remainingPercent}%`;
      tiles.push({
        label: item.name,
        icon: MonoIcons.gear,
        value: hrsText,
      });
    }
    if (areaVal !== null) {
      tiles.push({ label: 'Cleaned area', icon: MonoIcons.area, value: areaVal });
    }
    if (timeVal !== null) {
      tiles.push({ label: 'Cleaning time', icon: MonoIcons.clock, value: timeVal });
    }

    if (tiles.length === 0) return html``;

    return html`
      <div class="tiles-grid">
        ${tiles.map(
          (t) => html`
            <div class="info-tile">
              <div class="tile-label">${t.label}</div>
              <div class="tile-main">
                <span class="tile-icon">${t.icon}</span>
                <span class="tile-val">${t.value}</span>
              </div>
            </div>
          `
        )}
      </div>
    `;
  }

  private _renderPresetsAndDock() {
    if (!this._profile) return html``;
    const c = this._profile.controls;
    const f = this._config.features || {};

    return html`
      <div class="controls-strip">
        ${c.operationModeEntity ? this._renderSelect('Mode', c.operationModeEntity) : ''}
        ${c.fanSpeedEntity ? this._renderSelect('Suction', c.fanSpeedEntity) : ''}
        ${c.waterUsageEntity ? this._renderSelect('Water', c.waterUsageEntity) : ''}
        ${f.show_dock_actions !== false && c.autoEmptyButton
          ? html`
              <button class="dock-chip" @click=${() => this._pressButton(c.autoEmptyButton)}>
                Empty Dock
              </button>
            `
          : ''}
        ${f.show_dock_actions !== false && c.mopWashButton
          ? html`
              <button class="dock-chip" @click=${() => this._pressButton(c.mopWashButton)}>
                Wash Mop
              </button>
            `
          : ''}
      </div>
    `;
  }

  private _renderSelect(label: string, entityId: string) {
    const stateObj = this.hass.states[entityId];
    if (!stateObj) return html``;
    const options: string[] = stateObj.attributes?.options || [];
    return html`
      <div class="select-box">
        <label>${label}</label>
        <select
          @change=${(e: Event) =>
            this._selectChanged(entityId, (e.target as HTMLSelectElement).value)}
        >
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
      position: relative;
      padding: 14px;
      border-radius: var(--ha-card-border-radius, 20px);
      background: var(--ha-card-background, var(--card-background-color, #1e1e1e));
      color: var(--primary-text-color);
    }
    .mono-svg {
      width: 16px;
      height: 16px;
      min-width: 16px;
      min-height: 16px;
      flex-shrink: 0;
      display: block;
    }
    .top-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10px;
      gap: 8px;
      flex-wrap: wrap;
    }
    .title {
      font-size: 16px;
      font-weight: 600;
    }
    .subtitle {
      font-size: 12px;
      opacity: 0.68;
      text-transform: capitalize;
    }
    .pills {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }
    .mini-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11px;
      font-weight: 600;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      color: var(--primary-text-color);
    }
    .mini-pill.off {
      opacity: 0.4;
    }
    .mode-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      margin-bottom: 10px;
    }
    .mode-badge-btn {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      background: transparent;
      border: none;
      color: var(--primary-text-color);
      font-size: 15px;
      font-weight: 600;
      padding: 0;
      cursor: pointer;
    }
    .mode-circle {
      width: 40px;
      height: 40px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: rgba(185, 74, 62, 0.35);
      color: #f3b5ae;
    }
    .pass-capsule {
      display: inline-flex;
      align-items: center;
      background: rgba(185, 74, 62, 0.28);
      border-radius: 999px;
      padding: 3px;
      gap: 2px;
    }
    .capsule-btn,
    .capsule-text,
    .capsule-play {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: none;
      background: transparent;
      color: #f3b5ae;
      font-weight: 600;
      font-size: 13px;
      height: 34px;
      padding: 0 11px;
      border-radius: 999px;
      cursor: pointer;
    }
    .capsule-play {
      background: rgba(185, 74, 62, 0.65);
      color: #ffffff;
    }
    .map-stage {
      position: relative;
      width: 100%;
      background: transparent;
      touch-action: none;
    }
    canvas {
      width: 100%;
      height: 100%;
      display: block;
      background: transparent;
      cursor: crosshair;
    }
    .map-empty {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      font-size: 12px;
      opacity: 0.65;
      pointer-events: none;
      text-align: center;
      padding: 0 12px;
    }
    .transport-wrap {
      display: flex;
      justify-content: center;
      margin: 10px 0 12px;
    }
    .transport-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 999px;
      background: rgba(185, 74, 62, 0.28);
    }
    .t-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 38px;
      height: 34px;
      border-radius: 999px;
      border: none;
      background: transparent;
      color: #f3b5ae;
      cursor: pointer;
    }
    .t-btn.active-t {
      background: rgba(255, 255, 255, 0.12);
      color: #ffffff;
    }
    .tiles-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(135px, 1fr));
      gap: 8px;
      margin-bottom: 12px;
    }
    .info-tile {
      padding: 10px 12px;
      border-radius: 16px;
      background: rgba(140, 125, 45, 0.28);
    }
    .tile-label {
      font-size: 12px;
      opacity: 0.85;
      margin-bottom: 6px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .tile-main {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 15px;
      font-weight: 600;
    }
    .tile-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      opacity: 0.85;
    }
    .controls-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: flex-end;
      margin-bottom: 10px;
    }
    .select-box {
      display: flex;
      flex-direction: column;
      gap: 3px;
      flex: 1;
      min-width: 90px;
    }
    .select-box label {
      font-size: 11px;
      opacity: 0.7;
    }
    .select-box select {
      padding: 6px 8px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(255, 255, 255, 0.06);
      color: var(--primary-text-color);
      font-size: 12px;
    }
    .dock-chip {
      padding: 7px 11px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(255, 255, 255, 0.06);
      color: var(--primary-text-color);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .drawer {
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      padding-top: 8px;
    }
    .drawer-btn {
      width: 100%;
      display: flex;
      justify-content: space-between;
      background: transparent;
      border: none;
      color: var(--primary-text-color);
      font-size: 12px;
      font-weight: 600;
      padding: 4px 0;
      cursor: pointer;
    }
    .drawer-body {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-top: 8px;
    }
    .c-row {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 6px;
      align-items: center;
    }
    .c-top {
      grid-column: 1 / -1;
      display: flex;
      justify-content: space-between;
      font-size: 12px;
    }
    .c-bar {
      height: 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.14);
      overflow: hidden;
    }
    .c-fill {
      height: 100%;
      background: #8c7d2d;
    }
    .c-fill.warn {
      background: #dc2626;
    }
    .c-reset {
      font-size: 11px;
      padding: 3px 8px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: transparent;
      color: var(--primary-text-color);
      cursor: pointer;
    }
    .toast {
      position: absolute;
      bottom: 12px;
      left: 50%;
      transform: translateX(-50%);
      background: #111827;
      color: #f9fafb;
      padding: 7px 14px;
      border-radius: 999px;
      font-size: 12px;
      z-index: 10;
    }
  `;
}

(window as any).customCards = (window as any).customCards || [];
(window as any).customCards.push({
  type: 'valetudo-pro-card',
  name: 'Valetudo Pro Card',
  description: 'Valetudo vector map, mopping controls, auto-discovery, and consumables.',
  preview: true,
});
