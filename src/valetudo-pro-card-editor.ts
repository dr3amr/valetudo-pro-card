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

  private _updatePath(path: string, value: unknown) {
    if (!this._config) return;
    const parts = path.split('.');
    const updated: any = { ...this._config };

    if (parts.length === 1) {
      updated[parts[0]] = value;
    } else if (parts.length === 2) {
      updated[parts[0]] = { ...(updated[parts[0]] || {}), [parts[1]]: value };
    } else if (parts.length === 3) {
      const [a, b, c] = parts;
      updated[a] = {
        ...(updated[a] || {}),
        [b]: { ...((updated[a] || {})[b] || {}), [c]: value },
      };
    }

    this._config = updated;
    if (path === 'entity' || path === 'mqtt_base_topic') {
      this._runDiscovery();
    }
    this.dispatchEvent(
      new CustomEvent('config-changed', {
        detail: { config: updated },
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
    const crop = this._config.map_options?.crop || {};

    return html`
      <div class="editor">
        <div class="field">
          <label>Vacuum Entity</label>
          <select
            .value=${this._config.entity || ''}
            @change=${(e: Event) =>
              this._updatePath('entity', (e.target as HTMLSelectElement).value)}
          >
            <option value="">-- Select Vacuum --</option>
            ${vacuumEntities.map(
              (eid) => html`
                <option value=${eid} ?selected=${this._config.entity === eid}>
                  ${this.hass.states[eid]?.attributes?.friendly_name || eid}
                </option>
              `
            )}
          </select>
        </div>

        <div class="field">
          <label>MQTT Base Topic ${this._probing ? '(scanning...)' : ''}</label>
          <input
            type="text"
            .value=${this._config.mqtt_base_topic || this._detectedProfile?.mqttBaseTopic || ''}
            @input=${(e: Event) =>
              this._updatePath('mqtt_base_topic', (e.target as HTMLInputElement).value)}
            placeholder="valetudo/YourRobot"
          />
        </div>

        <div class="section-title">Displayed Sections & Tiles</div>
        <div class="grid-2">
          ${this._renderToggle('Header & Title', 'features.show_header', true)}
          ${this._renderToggle('Attachment Pills', 'features.show_attachments', true)}
          ${this._renderToggle('Battery Pill', 'features.show_battery', true)}
          ${this._renderToggle('Mode & Passes Pill', 'features.show_mode_header', true)}
          ${this._renderToggle('Transport Bar', 'features.show_transport_bar', true)}
          ${this._renderToggle('Info & Stat Tiles', 'features.show_tiles_grid', true)}
          ${this._renderToggle('Mode / Fan / Water', 'features.show_presets', true)}
          ${this._renderToggle('Consumables Drawer', 'features.show_consumables', true)}
          ${this._renderToggle('Dock Buttons', 'features.show_dock_actions', true)}
        </div>

        <div class="section-title">Map Layers</div>
        <div class="grid-2">
          ${this._renderToggle('Room Labels', 'map_options.show_room_labels', true)}
          ${this._renderToggle('Carpet Hatch', 'map_options.show_carpet', true)}
          ${this._renderToggle('No-Mop Zones', 'map_options.show_no_mop_zones', true)}
          ${this._renderToggle('No-Go Zones', 'map_options.show_no_go_zones', true)}
          ${this._renderToggle('Virtual Walls', 'map_options.show_virtual_walls', true)}
          ${this._renderToggle('Obstacles', 'map_options.show_obstacles', true)}
          ${this._renderToggle('Cleaning Path', 'map_options.show_path', true)}
          ${this._renderToggle('Robot & Charger', 'map_options.show_robot', true)}
        </div>

        <div class="section-title">Crop Unwanted Edges (%)</div>
        <div class="grid-2">
          ${this._renderCropInput('Crop Top %', 'map_options.crop.top', (crop.top || 0) * 100)}
          ${this._renderCropInput(
            'Crop Bottom %',
            'map_options.crop.bottom',
            (crop.bottom || 0) * 100
          )}
          ${this._renderCropInput('Crop Left %', 'map_options.crop.left', (crop.left || 0) * 100)}
          ${this._renderCropInput(
            'Crop Right %',
            'map_options.crop.right',
            (crop.right || 0) * 100
          )}
        </div>
      </div>
    `;
  }

  private _renderToggle(label: string, path: string, defaultVal: boolean) {
    const val = this._getByPath(this._config, path);
    const checked = val === undefined ? defaultVal : Boolean(val);
    return html`
      <label class="toggle">
        <input
          type="checkbox"
          .checked=${checked}
          @change=${(e: Event) =>
            this._updatePath(path, (e.target as HTMLInputElement).checked)}
        />
        <span>${label}</span>
      </label>
    `;
  }

  private _renderCropInput(label: string, path: string, pctValue: number) {
    return html`
      <div class="field compact">
        <label>${label}</label>
        <input
          type="number"
          min="0"
          max="45"
          step="1"
          .value=${String(Math.round(pctValue))}
          @change=${(e: Event) => {
            const num = Math.min(45, Math.max(0, Number((e.target as HTMLInputElement).value) || 0));
            this._updatePath(path, num / 100);
          }}
        />
      </div>
    `;
  }

  private _getByPath(obj: any, path: string): any {
    return path.split('.').reduce((acc, k) => (acc ? acc[k] : undefined), obj);
  }

  static styles = css`
    .editor {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 6px 0;
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .field.compact label {
      font-size: 11px;
    }
    label {
      font-size: 13px;
      font-weight: 500;
    }
    select,
    input[type='text'],
    input[type='number'] {
      padding: 7px 9px;
      border-radius: 8px;
      border: 1px solid var(--divider-color, #444);
      background: var(--card-background-color, transparent);
      color: var(--primary-text-color);
      font-size: 13px;
    }
    .section-title {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      opacity: 0.75;
      margin-top: 6px;
    }
    .grid-2 {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .toggle {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      cursor: pointer;
    }
  `;
}
