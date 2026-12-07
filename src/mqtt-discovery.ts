import {
  DiscoveredAttachment,
  DiscoveredConsumable,
  DiscoveredRobotProfile,
} from './types';

const DISCOVERED_TOPIC_CACHE_PREFIX = 'valetudo_pro_topic_';

export function getCachedBaseTopic(vacuumEntityId: string): string | null {
  try {
    return localStorage.getItem(`${DISCOVERED_TOPIC_CACHE_PREFIX}${vacuumEntityId}`);
  } catch {
    return null;
  }
}

export function setCachedBaseTopic(vacuumEntityId: string, baseTopic: string): void {
  try {
    localStorage.setItem(`${DISCOVERED_TOPIC_CACHE_PREFIX}${vacuumEntityId}`, baseTopic);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Probes the Home Assistant MQTT broker via wildcard topics to find the exact
 * `<prefix>/<identifier>` base topic published by Valetudo's Homie & MapData nodes.
 */
export async function probeValetudoMqttTopic(
  hass: any,
  vacuumEntityId: string,
  expectedModelOrName?: string
): Promise<string | null> {
  if (!hass?.connection) return null;

  return new Promise((resolve) => {
    const candidates = new Set<string>();
    const nameMatches = new Map<string, string>();
    const unsubs: Array<() => Promise<void>> = [];
    let settled = false;

    const finish = async (topic: string | null) => {
      if (settled) return;
      settled = true;
      for (const unsub of unsubs) {
        try {
          await unsub();
        } catch {
          // Ignore unsubscribe errors
        }
      }
      if (topic) {
        setCachedBaseTopic(vacuumEntityId, topic);
      }
      resolve(topic);
    };

    const evaluateCandidates = () => {
      if (candidates.size === 0) return;
      const list = Array.from(candidates);

      // If only 1 Valetudo robot is broadcasting MapData on the broker, use it immediately
      if (list.length === 1) {
        finish(list[0]);
        return;
      }

      // If multiple robots exist, match by Homie `$name` against HA friendly_name/model
      if (expectedModelOrName) {
        const needle = expectedModelOrName.toLowerCase();
        for (const [baseTopic, homieName] of nameMatches.entries()) {
          if (
            homieName.toLowerCase().includes(needle) ||
            needle.includes(homieName.toLowerCase())
          ) {
            finish(baseTopic);
            return;
          }
        }
      }
    };

    // Timeout after 2.5s and return best candidate if found
    setTimeout(() => {
      const list = Array.from(candidates);
      finish(list.length > 0 ? list[0] : null);
    }, 2500);

    // 1. Subscribe to retained MapData topic across all prefixes/identifiers
    hass.connection
      .subscribeMessage(
        (msg: { topic: string }) => {
          // Topic format: <prefix>/<identifier>/MapData/map-data
          const match = msg.topic.match(/^([^/]+\/[^/]+)\/MapData\/map-data$/);
          if (match && match[1]) {
            candidates.add(match[1]);
            evaluateCandidates();
          }
        },
        { type: 'mqtt/subscribe', topic: '+/+/MapData/map-data' }
      )
      .then((unsub: () => Promise<void>) => {
        if (settled) unsub();
        else unsubs.push(unsub);
      })
      .catch(() => {});

    // 2. Subscribe to Homie $name attribute to disambiguate multiple robots
    hass.connection
      .subscribeMessage(
        (msg: { topic: string; payload: string }) => {
          const match = msg.topic.match(/^([^/]+\/[^/]+)\/\$name$/);
          if (match && match[1] && msg.payload) {
            candidates.add(match[1]);
            nameMatches.set(match[1], String(msg.payload));
            evaluateCandidates();
          }
        },
        { type: 'mqtt/subscribe', topic: '+/+/$name' }
      )
      .then((unsub: () => Promise<void>) => {
        if (settled) unsub();
        else unsubs.push(unsub);
      })
      .catch(() => {});
  });
}

export function discoverRobotFromHass(
  hass: any,
  vacuumEntityId: string,
  explicitBaseTopic?: string
): DiscoveredRobotProfile {
  const entities = hass?.entities || {};
  const devices = hass?.devices || {};
  const states = hass?.states || {};

  const vacuumReg = entities[vacuumEntityId];
  const deviceId = vacuumReg?.device_id;
  const device = deviceId ? devices[deviceId] : null;

  const vendor = device?.manufacturer || 'Valetudo';
  const model =
    device?.model || states[vacuumEntityId]?.attributes?.friendly_name || 'Robot Vacuum';

  const siblingEntityIds = deviceId
    ? Object.keys(entities).filter((eid) => entities[eid]?.device_id === deviceId)
    : Object.keys(states).filter((eid) => eid.includes('valetudo'));

  // Priority: Explicit YAML config -> Cached live MQTT discovery -> Fallback heuristic
  const cachedTopic = getCachedBaseTopic(vacuumEntityId);
  let inferredBaseTopic = explicitBaseTopic || cachedTopic || '';
  let topicAutoDetected = Boolean(explicitBaseTopic || cachedTopic);

  if (!inferredBaseTopic) {
    // Check device identifiers (Valetudo HA discovery registers identifier like "valetudo_DreameL10s")
    const identifiers: Array<[string, string]> = device?.identifiers || [];
    for (const [, idVal] of identifiers) {
      if (typeof idVal === 'string' && idVal.toLowerCase().startsWith('valetudo_')) {
        const rawIdent = idVal.slice('valetudo_'.length);
        if (rawIdent) {
          inferredBaseTopic = `valetudo/${rawIdent}`;
          break;
        }
      }
    }
  }

  if (!inferredBaseTopic && vacuumReg?.unique_id) {
    // Fallback parse from unique_id (e.g., "valetudo_MyRobot_vacuum" -> "valetudo/MyRobot")
    const cleaned = String(vacuumReg.unique_id).replace(/^valetudo_/i, '');
    const parts = cleaned.split('_');
    if (parts[0] && parts[0].toLowerCase() !== 'vacuum') {
      inferredBaseTopic = `valetudo/${parts[0]}`;
    }
  }

  if (!inferredBaseTopic) {
    inferredBaseTopic = 'valetudo/robot';
  }

  const consumables: DiscoveredConsumable[] = [];
  const attachments: DiscoveredAttachment[] = [];
  const capabilities = new Set<string>();
  const controls: DiscoveredRobotProfile['controls'] = {};

  for (const eid of siblingEntityIds) {
    const stateObj = states[eid];
    if (!stateObj) continue;

    const lowerId = eid.toLowerCase();

    // 1. Controls & Selectors
    if (eid.startsWith('select.')) {
      if (lowerId.includes('fan') || lowerId.includes('suction')) {
        controls.fanSpeedEntity = eid;
        capabilities.add('FanSpeedControlCapability');
      } else if (lowerId.includes('water')) {
        controls.waterUsageEntity = eid;
        capabilities.add('WaterUsageControlCapability');
      } else if (lowerId.includes('operation_mode') || lowerId.includes('cleaning_mode')) {
        controls.operationModeEntity = eid;
        capabilities.add('OperationModeControlCapability');
      } else if (lowerId.includes('carpet_sensor') || lowerId.includes('mop_lift')) {
        controls.carpetSensorModeEntity = eid;
        capabilities.add('CarpetSensorModeControlCapability');
      }
    }

    if (eid.startsWith('switch.') && lowerId.includes('carpet')) {
      controls.carpetModeEntity = eid;
      capabilities.add('CarpetModeControlCapability');
    }

    // 2. Dock Actions
    if (eid.startsWith('button.')) {
      if (lowerId.includes('empty')) {
        controls.autoEmptyButton = eid;
        capabilities.add('AutoEmptyDockManualTriggerCapability');
      } else if (lowerId.includes('wash')) {
        controls.mopWashButton = eid;
        capabilities.add('MopDockCleanManualTriggerCapability');
      } else if (lowerId.includes('dry')) {
        controls.mopDryButton = eid;
        capabilities.add('MopDockDryManualTriggerCapability');
      }
    }

    // 3. Attachments (Binary Sensors)
    if (eid.startsWith('binary_sensor.')) {
      if (lowerId.includes('mop')) {
        attachments.push({
          type: 'mop',
          label: 'Mop Pad',
          entityId: eid,
          attached: stateObj.state === 'on',
        });
      } else if (lowerId.includes('water')) {
        attachments.push({
          type: 'watertank',
          label: 'Water Tank',
          entityId: eid,
          attached: stateObj.state === 'on',
        });
      } else if (lowerId.includes('dustbin')) {
        attachments.push({
          type: 'dustbin',
          label: 'Dustbin',
          entityId: eid,
          attached: stateObj.state === 'on',
        });
      }
    }

    // 4. Consumables & Statistics Sensors
    if (eid.startsWith('sensor.')) {
      if (stateObj.attributes?.device_class === 'battery') {
        controls.batteryEntity = eid;
      } else if (lowerId.includes('total_statistics_area') || lowerId.includes('total_cleaned_area')) {
        controls.totalAreaStatEntity = eid;
      } else if (lowerId.includes('total_statistics_time') || lowerId.includes('total_cleaning_time')) {
        controls.totalTimeStatEntity = eid;
      } else if (lowerId.includes('total_statistics_count') || lowerId.includes('total_cleaning_count')) {
        controls.totalCountStatEntity = eid;
      } else if (lowerId.includes('current_statistics_area') || lowerId.includes('cleaned_area')) {
        controls.areaStatEntity = eid;
      } else if (lowerId.includes('current_statistics_time') || lowerId.includes('cleaning_time')) {
        controls.timeStatEntity = eid;
      } else if (
        lowerId.includes('brush') ||
        lowerId.includes('filter') ||
        lowerId.includes('sensor_cleaning') ||
        lowerId.includes('mop_pad') ||
        lowerId.includes('detergent')
      ) {
        const val = parseFloat(stateObj.state);
        if (!isNaN(val)) {
          capabilities.add('ConsumableMonitoringCapability');
          const unit = (stateObj.attributes?.unit_of_measurement || '').toLowerCase();
          const isPercent = unit === '%';
          const isHours = unit === 'h' || unit === 'hr' || unit === 'hrs';
          const isSeconds = unit === 's' || unit === 'sec' || unit === 'seconds' || (!isPercent && !isHours);

          const categoryKey = lowerId.includes('main_brush')
            ? 'main_brush'
            : lowerId.includes('side_brush')
            ? 'side_brush'
            : lowerId.includes('filter')
            ? 'filter'
            : lowerId.includes('sensor')
            ? 'sensor'
            : lowerId.includes('mop')
            ? 'mop'
            : lowerId;

          const existingIdx = consumables.findIndex((c) => c.id === categoryKey);
          const existing = existingIdx >= 0 ? consumables[existingIdx] : undefined;

          const computedPercent = isPercent
            ? Math.min(100, Math.max(0, Number(val.toFixed(1))))
            : existing?.remainingPercent ?? Math.min(100, Math.round((val / 18000) * 100));

          const computedMinutes = isSeconds
            ? Math.round(val / 60)
            : isHours
            ? Math.round(val * 60)
            : existing?.remainingMinutes;

          const computedHours = isHours
            ? Number(val.toFixed(1))
            : isSeconds
            ? Number((val / 3600).toFixed(1))
            : existing?.remainingHours;

          const item: DiscoveredConsumable = {
            id: categoryKey,
            name: isPercent || !existing
              ? cleanConsumableName(stateObj.attributes?.friendly_name || eid)
              : existing.name,
            entityId: isPercent || !existing ? eid : existing.entityId,
            remainingPercent: computedPercent,
            remainingMinutes: computedMinutes,
            remainingHours: computedHours,
            resetTopic: inferConsumableResetTopic(inferredBaseTopic, lowerId) || existing?.resetTopic,
          };

          if (existingIdx === -1) {
            consumables.push(item);
          } else {
            consumables[existingIdx] = item;
          }
        }
      }
    }
  }

  return {
    vendor,
    model,
    mqttBaseTopic: inferredBaseTopic,
    topicAutoDetected,
    capabilities: Array.from(capabilities),
    consumables,
    attachments,
    controls,
  };
}

function cleanConsumableName(rawName: string): string {
  return rawName
    .replace(/valetudo/gi, '')
    .replace(/remaining/gi, '')
    .replace(/consumable/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferConsumableResetTopic(baseTopic: string, lowerEntityId: string): string | undefined {
  if (lowerEntityId.includes('main_brush')) {
    return `${baseTopic}/ConsumableMonitoringCapability/brush-main/reset/set`;
  }
  if (lowerEntityId.includes('side_brush')) {
    return `${baseTopic}/ConsumableMonitoringCapability/brush-side_right/reset/set`;
  }
  if (lowerEntityId.includes('filter')) {
    return `${baseTopic}/ConsumableMonitoringCapability/filter-main/reset/set`;
  }
  if (lowerEntityId.includes('sensor')) {
    return `${baseTopic}/ConsumableMonitoringCapability/sensor-all/reset/set`;
  }
  if (lowerEntityId.includes('mop')) {
    return `${baseTopic}/ConsumableMonitoringCapability/mop-main/reset/set`;
  }
  return undefined;
}
