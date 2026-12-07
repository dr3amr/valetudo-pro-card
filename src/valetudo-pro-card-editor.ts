import { LitElement, html, css } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { discoverRobotFromHass, probeValetudoMqttTopic } from './mqtt-discovery';
import { DiscoveredRobotProfile, ValetudoProCardConfig } from './types';

@customElement('valetudo-pro-card-editor')
export class ValetudoProCardEditor extends LitElement {
  @property({ attribute: false }) public hass: any;
  @state() private _config!: ValetudoProCardConfig;
  @state() private _detectedProfile: DiscoveredRobotProfile | null = null;
  @state() private _probing = false;

  public setConfig(config: ValetudoProCardConfig): void {
    this._config = { ...config };
    this._runDiscovery();
  }

  private async _runDiscovery() {
    if (!this.hass || !this._config?.entity) return;
    this._detectedProfile = discoverRobotFromHass(
      this.hass,
      this._config.entity,
      this._config.mqtt_base_topic
    );

    if (!this._config.mqtt_base_topic && !this._detectedProfile.topicAutoDetected) {
      this._probing = true;
      const probedTopic = await probeValetudoMqttTopic(
        this.hass,
        this._config.entity,
        this._detectedProfile.model
      );
      this._probing = false;
      if (probedTopic) {
        this._detectedProfile = discoverRobotFromHass(
          this.hass,
          this._config.entity,
          probedTopic
        );
      }
    }
  }

  private _valueChanged(ev: Event) {
    if (!this._config || !this.hass) return;
    const target = ev.target as any;
    const key = target.dataset.key;
    const value = target.type === 'checkbox' ? target.checked : target.value;

    const updated = { ...this._config };
    if (key.includes('.')) {
      const [parent, child] = key.split('.');
      updated[parent] = { ...(updated[parent] || {}), [child]: value };
    } else {
      updated[key] = value;
    }

    this._config = updated;
    if (key === 'entity' || key === 'mqtt_base_topic') {
      this._runDiscovery();
    }
    this._dispatchConfig(updated);
  }

  private _applySuggestedConfig() {
    if (!this._detectedProfile) return;
    const p = this._detectedProfile;
    const suggested: ValetudoProCardConfig = {
      ...this._config,
      mqtt_base_topic: p.mqttBaseTopic,
      title: `${p.vendor} ${p.model}`,
      map_options: {
        show_carpet: true,
        show_no_mop_zones:
          p.attachments.some((a) => a.type === 'mop') ||
          p.capabilities.includes('WaterUsageControlCapability'),
        show_obstacles: true,
        show_path: true,
        rotate: 0,
      },
      features: {
        show_consumables: p.consumables.length > 0,
        show_attachments: p.attachments.length > 0,
        show_dock_actions: Boolean(p.controls.autoEmptyButton || p.controls.mopWashButton),
        show_statistics: true,
        enable_custom_room_order: true,
        enable_restriction_editing: true,
      },
    };
    this._config = suggested;
    this._dispatchConfig(suggested);
  }

  private _dispatchConfig(config: ValetudoProCardConfig) {
    this.dispatchEvent(
      new CustomEvent('config-changed', {
        detail: { config },
        bubbles: true,
        composed: true,
      })
    );
  }

  protected render() {
    if (!this.hass || !this._config) return html``;

    const vacuumEntities = Object.keys(this.hass.states).filter((eid) =>
      eid.startsWith('vacuum.')
    );

    return html`
      <div class="editor-container">
        <div class="field">
          <label>Valetudo Vacuum Entity</label>
          <select data-key="entity" .value=${this._config.entity || ''} @change=${this._valueChanged}>
            <option value="">-- Select Vacuum --</option>
            ${vacuumEntities.map(
              (eid) => html`
                <option value=${eid} ?selected=${this._config.entity === eid}>
                  ${this.hass.states[eid]?.attributes?.friendly_name || eid} (${eid})
                </option>
              `
            )}
          </select>
        </div>

        ${this._detectedProfile
          ? html`
              <div class="discovery-box">
                <div class="discovery-header">
                  <strong>
                    ${this._probing
                      ? 'Scanning MQTT broker...'
                      : `Detected: ${this._detectedProfile.vendor} ${this._detectedProfile.model}`}
                  </strong>
                  <button class="suggest-btn" @click=${this._applySuggestedConfig}>
                    Apply Suggested Setup
                  </button>
                </div>
                <div class="discovery-meta">
                  <span>MQTT Topic: <code>${this._detectedProfile.mqttBaseTopic}</code></span>
                  <span>Capabilities: ${this._detectedProfile.capabilities.length}</span>
                  <span>Consumables: ${this._detectedProfile.consumables.length}</span>
                </div>
              </div>
            `
          : ''}

        <div class="field">
          <label>MQTT Base Topic</label>
          <input
            type="text"
            data-key="mqtt_base_topic"
            .value=${this._config.mqtt_base_topic || this._detectedProfile?.mqttBaseTopic || ''}
            @input=${this._valueChanged}
            placeholder="valetudo/YourRobotIdentifier"
          />
        </div>

        <div class="toggles">
          <label>
            <input
              type="checkbox"
              data-key="features.show_statistics"
              ?checked=${this._config.features?.show_statistics !== false}
              @change=${this._valueChanged}
            />
            Show Cleaned Area & Time Statistics
          </label>
          <label>
            <input
              type="checkbox"
              data-key="features.show_consumables"
              ?checked=${this._config.features?.show_consumables !== false}
              @change=${this._valueChanged}
            />
            Show Consumables & Maintenance
          </label>
          <label>
            <input
              type="checkbox"
              data-key="features.show_attachments"
              ?checked=${this._config.features?.show_attachments !== false}
              @change=${this._valueChanged}
            />
            Show Mop / Water Tank Attachments
          </label>
          <label>
            <input
              type="checkbox"
              data-key="features.show_dock_actions"
              ?checked=${this._config.features?.show_dock_actions !== false}
              @change=${this._valueChanged}
            />
            Show Dock Actions (Empty / Wash / Dry)
          </label>
          <label>
            <input
              type="checkbox"
              data-key="map_options.show_no_mop_zones"
              ?checked=${this._config.map_options?.show_no_mop_zones !== false}
              @change=${this._valueChanged}
            />
            Render No-Mop Zones & Carpet Hatching
          </label>
        </div>
      </div>
    `;
  }

  static styles = css`
    .editor-container {
      display: flex;
      flex-direction: column;
      gap: 14px;
      padding: 8px 0;
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    label {
      font-size: 13px;
      font-weight: 500;
    }
    select,
    input[type='text'] {
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--divider-color, #ccc);
      background: var(--card-background-color, #fff);
      color: var(--primary-text-color);
      font-size: 14px;
    }
    .discovery-box {
      padding: 12px;
      border-radius: 10px;
      background: rgba(34, 197, 94, 0.12);
      border: 1px solid rgba(34, 197, 94, 0.4);
    }
    .discovery-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 6px;
    }
    .discovery-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      font-size: 12px;
      opacity: 0.85;
    }
    .suggest-btn {
      background: #22c55e;
      color: #052e16;
      border: none;
      border-radius: 6px;
      padding: 6px 10px;
      font-weight: 700;
      cursor: pointer;
    }
    .toggles {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .toggles label {
      display: flex;
      align-items: center;
      gap: 8px;
      cursor: pointer;
    }
  `;
}
