import {
  DiscoveredAttachment,
  DiscoveredConsumable,
  DiscoveredRobotProfile,
} from './types';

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
  const model = device?.model || states[vacuumEntityId]?.attributes?.friendly_name || 'Robot Vacuum';

  // Gather all HA entities linked to this robot device
  const siblingEntityIds = deviceId
    ? Object.keys(entities).filter((eid) => entities[eid]?.device_id === deviceId)
    : Object.keys(states).filter((eid) => eid.includes('valetudo'));

  // Infer MQTT base topic from unique_id (Valetudo HA discovery uses `<identifier>_<capability>`)
  let inferredBaseTopic = explicitBaseTopic || 'valetudo/robot';
  if (!explicitBaseTopic && vacuumReg?.unique_id) {
    // Valetudo unique_id typically starts with the MQTT identifier (e.g., "DreameL10s_vacuum")
    const parts = String(vacuumReg.unique_id).split('_');
    if (parts.length > 1) {
      inferredBaseTopic = `valetudo/${parts[0]}`;
    }
  }

  const consumables: DiscoveredConsumable[] = [];
  const attachments: DiscoveredAttachment[] = [];
  const capabilities = new Set<string>();
  const controls: DiscoveredRobotProfile['controls'] = {};

  for (const eid of siblingEntityIds) {
    const stateObj = states[eid];
    if (!stateObj) continue;

    const lowerId = eid.toLowerCase();
    const friendly = (stateObj.attributes?.friendly_name || eid).toLowerCase();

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

    // 4. Consumables & Telemetry Sensors
    if (eid.startsWith('sensor.')) {
      if (stateObj.attributes?.device_class === 'battery') {
        controls.batteryEntity = eid;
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
          const unit = stateObj.attributes?.unit_of_measurement || '';
          const isPercent = unit === '%';
          consumables.push({
            id: eid,
            name: cleanConsumableName(stateObj.attributes?.friendly_name || eid),
            entityId: eid,
            remainingPercent: isPercent ? Math.min(100, Math.max(0, val)) : Math.min(100, Math.round((val / 18000) * 100)),
            remainingMinutes: isPercent ? undefined : Math.round(val / 60),
            resetTopic: inferConsumableResetTopic(inferredBaseTopic, lowerId),
          });
        }
      }
    }
  }

  return {
    vendor,
    model,
    mqttBaseTopic: inferredBaseTopic,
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